import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, isEmail, siteFrom } from '../../../lib/server';
import { reopenedMail } from '../../../lib/waitlist';

export const prerender = false;

// Waiting lists for taken areas: see who's waiting, add contacts, remove them.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const [{ data: rows }, { data: terrs }] = await Promise.all([
    db.from('waitlist').select('*').order('created_at', { ascending: false }).limit(2000),
    db.from('territories').select('id,name,status').order('name'),
  ]);
  return json({ ok: true, rows: rows ?? [], areas: terrs ?? [] });
});

export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const body = await request.json().catch(() => ({}));
  const db = supabaseAdmin();
  if (body.action === 'remove') {
    await db.from('waitlist').delete().eq('id', String(body.id ?? ''));
    return json({ ok: true });
  }
  if (body.action === 'preview') {
    const { data: t } = await db.from('territories').select('id,name').eq('id', String(body.territory ?? '')).maybeSingle();
    if (!t) return json({ ok: false, error: 'Pick an area.' }, 400);
    return json({ ok: true, ...reopenedMail(siteFrom(request), { name: 'Sam', area: t.name, id: t.id }) });
  }
  if (body.action === 'add') {
    // One or more contacts for one or more areas. Lines: "email, name, business, phone" (only email needed).
    const areas: string[] = Array.isArray(body.territories) ? body.territories.map(String) : [];
    if (!areas.length) return json({ ok: false, error: 'Pick at least one area.' }, 400);
    const people = String(body.people ?? '').split('\n').map((l) => l.split(/[,\t]/).map((s) => s.trim())).filter((p) => p[0]);
    const bad = people.filter((p) => !isEmail(p[0])).map((p) => p[0]);
    if (bad.length) return json({ ok: false, error: `Not an email address: ${bad.slice(0, 3).join(', ')}` }, 400);
    if (!people.length) return json({ ok: false, error: 'Add at least one email address.' }, 400);
    const rows = areas.flatMap((territory_id) => people.map((p) => ({ territory_id, email: p[0].toLowerCase(), name: p[1] || null, business: p[2] || null, phone: p[3] || null, source: 'admin', notes: String(body.notes ?? '').slice(0, 500) || null })));
    const { error } = await db.from('waitlist').upsert(rows, { onConflict: 'territory_id,email' });
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, added: rows.length });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
