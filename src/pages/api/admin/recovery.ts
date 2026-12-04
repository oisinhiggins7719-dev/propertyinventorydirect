import type { APIRoute } from 'astro';
import { createHash, randomBytes } from 'node:crypto';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe } from '../../../lib/server';

export const prerender = false;

// Recovery codes for the admin authenticator. Ten one-time codes, stored only as hashes.
// "generate" needs a full two-step session; "use" works with just the emailed link, and removes the
// admin's authenticator so they can set up a new one on their next page load.
const key = (uid: string) => `recovery:${uid}`;
const hash = (uid: string, code: string) => createHash('sha256').update(`${uid}:${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}`).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => { const b = randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += ALPHABET[b[i] % ALPHABET.length]; return `${s.slice(0, 4)}-${s.slice(4)}`; };

export const GET: APIRoute = safe(async ({ request }) => {
  const user = await adminUserFrom(request);
  if (!user) return json({ ok: false, error: 'Admins only.' }, 403);
  const { data } = await supabaseAdmin().from('admin_settings').select('value,updated_at').eq('key', key(user.id)).maybeSingle();
  const v = (data?.value ?? {}) as { hashes?: string[] };
  return json({ ok: true, left: (v.hashes ?? []).length, created: data?.updated_at ?? null });
});

export const POST: APIRoute = safe(async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  const db = supabaseAdmin();
  if (body.action === 'generate') {
    const user = await adminUserFrom(request);
    if (!user) return json({ ok: false, error: 'Admins only.' }, 403);
    const codes = Array.from({ length: 10 }, makeCode);
    const { error } = await db.from('admin_settings').upsert({ key: key(user.id), value: { hashes: codes.map((c) => hash(user.id, c)) }, updated_at: new Date().toISOString() });
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, codes });
  }
  if (body.action === 'use') {
    const user = await userFrom(request);
    if (!user || !(await isAdmin(user.email))) return json({ ok: false, error: 'Admins only.' }, 403);
    const { data } = await db.from('admin_settings').select('value').eq('key', key(user.id)).maybeSingle();
    const hashes = ((data?.value ?? {}) as { hashes?: string[] }).hashes ?? [];
    const h = hash(user.id, String(body.code ?? ''));
    if (!hashes.includes(h)) {
      await new Promise((r) => setTimeout(r, 800)); // slow down guessing
      return json({ ok: false, error: 'That recovery code isn\'t right, or it has already been used.' }, 400);
    }
    await db.from('admin_settings').update({ value: { hashes: hashes.filter((x) => x !== h) }, updated_at: new Date().toISOString() }).eq('key', key(user.id));
    const { data: f } = await db.auth.admin.mfa.listFactors({ userId: user.id });
    for (const factor of f?.factors ?? []) await db.auth.admin.mfa.deleteFactor({ id: factor.id, userId: user.id });
    return json({ ok: true, left: hashes.length - 1 });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
