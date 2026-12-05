import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

const MAX = 4;
const MAX_BYTES = 20 * 1024 * 1024;
type Sample = { path: string; url: string; title: string; bytes: number };

// Sample reports on a clerk's profile. PDFs go straight from the browser to storage with a signed upload link
// (they're often bigger than a server function accepts), then get added to the listing here.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const body = await request.json();
  const db = supabaseAdmin();
  const { data: ls } = await db.from('listings').select('id,samples').eq('user_id', user.id).eq('status', 'live');
  if (!ls?.length) return json({ ok: false, error: 'No live listing found.' }, 404);
  const current: Sample[] = (ls[0].samples as Sample[]) ?? [];

  if (body.action === 'start') {
    if (current.length >= MAX) return json({ ok: false, error: `You can show up to ${MAX} sample reports. Remove one first.` }, 400);
    if (Number(body.size) > MAX_BYTES) return json({ ok: false, error: 'Sample reports must be under 20 MB.' }, 400);
    const slug = String(body.name ?? 'report').toLowerCase().replace(/\.pdf$/, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'report';
    const path = `${user.id}/${Date.now()}-${slug}.pdf`;
    const { data, error } = await db.storage.from('samples').createSignedUploadUrl(path);
    if (error) throw error;
    return json({ ok: true, path, token: data.token });
  }

  if (body.action === 'add') {
    const path = String(body.path ?? '');
    if (!path.startsWith(`${user.id}/`)) return json({ ok: false, error: 'Not your file.' }, 403);
    const folder = path.split('/')[0], name = path.split('/')[1];
    const { data: found } = await db.storage.from('samples').list(folder, { search: name });
    const obj = found?.find((o) => o.name === name);
    if (!obj) return json({ ok: false, error: 'Upload not found. Please try again.' }, 400);
    const title = String(body.title ?? '').trim().slice(0, 80) || 'Sample report';
    const url = db.storage.from('samples').getPublicUrl(path).data.publicUrl;
    const samples = [...current, { path, url, title, bytes: Number((obj.metadata as any)?.size ?? 0) }].slice(0, MAX);
    await db.from('listings').update({ samples }).eq('user_id', user.id);
    await rebuildSite(`sample added by ${user.email}`);
    return json({ ok: true, samples });
  }

  if (body.action === 'remove') {
    const samples = current.filter((s) => s.path !== body.path);
    await db.from('listings').update({ samples }).eq('user_id', user.id);
    if (String(body.path).startsWith(`${user.id}/`)) await db.storage.from('samples').remove([String(body.path)]);
    await rebuildSite(`sample removed by ${user.email}`);
    return json({ ok: true, samples });
  }

  // Evidence files clerks publish themselves: insurance certificate and accreditation certificate.
  if (body.action === 'evidence_start') {
    const kind = ['accreditation', 'terms'].includes(body.kind) ? body.kind : 'insurance';
    if (kind === 'terms' && !String(body.type ?? '').includes('pdf')) return json({ ok: false, error: 'Your terms need to be a PDF.' }, 400);
    if (Number(body.size) > MAX_BYTES) return json({ ok: false, error: 'Files must be under 20 MB.' }, 400);
    const ext = String(body.type ?? '').includes('pdf') ? 'pdf' : String(body.type ?? '').split('/')[1]?.replace('jpeg', 'jpg') || 'pdf';
    const path = `${user.id}/${kind}-${Date.now()}.${ext}`;
    const { data, error } = await db.storage.from('samples').createSignedUploadUrl(path);
    if (error) throw error;
    return json({ ok: true, path, token: data.token });
  }
  if (body.action === 'evidence_set') {
    const kind = ['accreditation', 'terms'].includes(body.kind) ? body.kind : 'insurance';
    const path = String(body.path ?? '');
    if (path && !path.startsWith(`${user.id}/${kind}-`)) return json({ ok: false, error: 'Not your file.' }, 403);
    const url = path ? db.storage.from('samples').getPublicUrl(path).data.publicUrl : null;
    const col = kind === 'insurance' ? 'insurance_url' : kind === 'terms' ? 'terms_url' : 'accreditation_url';
    const patch: Record<string, unknown> = path ? { [col]: url } : body.clear ? { [col]: null } : {};
    if (kind === 'insurance' && body.expiry !== undefined) {
      const e = String(body.expiry ?? '');
      if (e && !/^\d{4}-\d{2}-\d{2}$/.test(e)) return json({ ok: false, error: 'Use a full date, e.g. 31/03/2027.' }, 400);
      // A typo like 0202 or 20277 would send a "your insurance has lapsed" email: only accept sensible years.
      const y = Number(e.slice(0, 4)), now = new Date().getFullYear();
      if (e && (y < now - 2 || y > now + 5)) return json({ ok: false, error: `Check the year: ${y} doesn't look right for an insurance expiry date.` }, 400);
      patch.insurance_expiry = e || null;
    }
    await db.from('listings').update(patch).eq('user_id', user.id).eq('status', 'live');
    await rebuildSite(`${kind} evidence updated by ${user.email}`);
    return json({ ok: true, url: url ?? undefined });
  }

  if (body.action === 'rename') {
    const samples = current.map((s) => (s.path === body.path ? { ...s, title: String(body.title ?? '').trim().slice(0, 80) || s.title } : s));
    await db.from('listings').update({ samples }).eq('user_id', user.id);
    await rebuildSite(`sample renamed by ${user.email}`);
    return json({ ok: true, samples });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
