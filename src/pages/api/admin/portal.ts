import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe } from '../../../lib/server';

export const prerender = false;
const admin = async (r: Request) => { const u = await adminUserFrom(r); return u && (await isAdmin(u.email)) ? u : null; };
const txt = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const url = (v: unknown) => { const s = txt(v, 500); return /^https?:\/\//i.test(s) ? s : null; };

export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await admin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const [p, f, b] = await Promise.all([
    db.from('portal_posts').select('*').order('created_at', { ascending: false }).limit(100),
    db.from('feature_requests').select('*').order('created_at', { ascending: false }).limit(100),
    db.from('broadcasts').select('*').order('sent_at', { ascending: false }).limit(30),
  ]);
  if (p.error) return json({ ok: true, posts: [], requests: [], broadcasts: [], note: 'Run supabase/migrations/0008_portal.sql to turn the portal on.' });
  return json({ ok: true, posts: p.data, requests: f.data ?? [], broadcasts: b.data ?? [] });
});

// { action: 'create', kind, title, body, media_url, link_url } | { action: 'move', id, kind } | { action: 'delete', id }
export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await admin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const b = await request.json();
  const db = supabaseAdmin();
  const kinds = ['media', 'added', 'coming'];
  if (b.action === 'create') {
    if (!kinds.includes(b.kind)) return json({ ok: false, error: 'Choose where it goes.' }, 400);
    const title = txt(b.title, 140);
    if (!title) return json({ ok: false, error: 'Add a title.' }, 400);
    const { error } = await db.from('portal_posts').insert({ kind: b.kind, title, body: txt(b.body, 3000) || null, media_url: url(b.media_url), link_url: url(b.link_url) });
    if (error) throw error;
  } else if (b.action === 'move' && kinds.includes(b.kind)) {
    await db.from('portal_posts').update({ kind: b.kind, ...(b.kind === 'added' ? { created_at: new Date().toISOString() } : {}) }).eq('id', b.id);
  } else if (b.action === 'delete') {
    await db.from('portal_posts').delete().eq('id', b.id);
  } else return json({ ok: false, error: 'Unknown action.' }, 400);
  return json({ ok: true });
});
