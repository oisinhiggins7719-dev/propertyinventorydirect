import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, isEmail } from '../../../lib/server';

export const prerender = false;

// Clerk prospects to email from your own mailbox when an area is free. Nothing here sends email.
export const GET: APIRoute = safe(async ({ request, url }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const area = url.searchParams.get('area') ?? '';
  const [{ data: terrs }, { data: pros }, { data: log }, { data: meta }] = await Promise.all([
    db.from('territories').select('id,name,status,released_at').eq('status', 'available').order('name'),
    db.from('prospects').select('id,email,name,business,phone,source,territory_ids,status,notes,created_at').limit(5000),
    db.from('prospect_log').select('prospect_id,territory_id,sent_at').limit(20000),
    db.from('admin_settings').select('value,updated_at').eq('key', 'prospects_import').maybeSingle(),
  ]);
  const count = new Map<string, number>();
  for (const p of pros ?? []) if (p.status === 'active') for (const t of p.territory_ids as string[]) count.set(t, (count.get(t) ?? 0) + 1);
  const areas = (terrs ?? []).map((t) => ({ ...t, prospects: count.get(t.id) ?? 0 }));
  const statuses = { active: 0, do_not_contact: 0, joined: 0 } as Record<string, number>;
  for (const p of pros ?? []) statuses[p.status] = (statuses[p.status] ?? 0) + 1;
  // What list is loaded: recorded on each upload; before that was recorded, fall back to when the rows were first added.
  const newest = (pros ?? []).reduce((m, p) => (p.created_at > m ? p.created_at : m), '');
  const loaded = meta?.value ?? (newest ? { at: newest, file: null } : null);
  const out: Record<string, unknown> = { ok: true, areas, total: pros?.length ?? 0, statuses, loaded };
  if (area) {
    const sentFor = new Map((log ?? []).filter((l) => l.territory_id === area).map((l) => [l.prospect_id, l.sent_at]));
    const lastAny = new Map<string, string>();
    for (const l of log ?? []) if (!lastAny.has(l.prospect_id) || l.sent_at > lastAny.get(l.prospect_id)!) lastAny.set(l.prospect_id, l.sent_at);
    const { data: t } = await db.from('territories').select('id,name,status,released_at').eq('id', area).maybeSingle();
    out.area = t;
    out.people = (pros ?? []).filter((p) => (p.territory_ids as string[]).includes(area))
      .map((p) => ({ ...p, rank: (p.territory_ids as string[]).indexOf(area), sent_at: sentFor.get(p.id) ?? null, last_any: lastAny.get(p.id) ?? null }))
      .sort((a, b) => a.rank - b.rank || String(a.business ?? '').localeCompare(String(b.business ?? '')));
  }
  return json(out);
});

export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const body = await request.json().catch(() => ({}));
  const db = supabaseAdmin();
  const id = String(body.id ?? ''), territory = String(body.territory ?? '');
  if (body.action === 'sent') {
    await db.from('prospect_log').delete().eq('prospect_id', id).eq('territory_id', territory);
    const { error } = await db.from('prospect_log').insert({ prospect_id: id, territory_id: territory });
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
  }
  if (body.action === 'unsent') {
    await db.from('prospect_log').delete().eq('prospect_id', id).eq('territory_id', territory);
    return json({ ok: true });
  }
  if (body.action === 'status') {
    const status = String(body.status);
    if (!['active', 'do_not_contact', 'joined'].includes(status)) return json({ ok: false, error: 'Unknown status.' }, 400);
    await db.from('prospects').update({ status }).eq('id', id);
    return json({ ok: true });
  }
  if (body.action === 'import') {
    // [{ email, name, business, phone, source, territory_ids }] — upserts by email, keeps any status already set.
    const rows = (Array.isArray(body.rows) ? body.rows : []).filter((r: any) => isEmail(String(r.email ?? ''))).map((r: any) => ({
      email: String(r.email).toLowerCase().trim(), name: r.name || null, business: r.business || null, phone: r.phone || null,
      source: r.source || null, territory_ids: Array.isArray(r.territory_ids) ? r.territory_ids.map(String) : [],
    }));
    if (!rows.length) return json({ ok: false, error: 'No rows with an email address.' }, 400);
    const { error } = await db.from('prospects').upsert(rows, { onConflict: 'email' });
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, imported: rows.length });
  }
  if (body.action === 'imported') {
    // Called once after every batch of an upload has gone in, so the page can show which file is loaded and when.
    const value = {
      file: String(body.file ?? '').slice(0, 200) || null,
      rows: Number(body.rows) || 0,
      added: Number(body.added) || 0,
      file_modified: body.file_modified ? new Date(Number(body.file_modified)).toISOString() : null,
      at: new Date().toISOString(),
    };
    const { error } = await db.from('admin_settings').upsert({ key: 'prospects_import', value, updated_at: value.at });
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
