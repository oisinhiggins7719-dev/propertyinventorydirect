import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, NOTIFY_KINDS } from '../../../lib/server';

export const prerender = false;

// Admin notification switches: which emails the admin account gets.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { data } = await supabaseAdmin().from('admin_settings').select('value').eq('key', 'notify').maybeSingle();
  const on = (data?.value ?? {}) as Record<string, boolean>;
  return json({ ok: true, notify: Object.entries(NOTIFY_KINDS).map(([k, label]) => ({ key: k, label, on: on[k] !== false })) });
});

export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const body = await request.json();
  const value = Object.fromEntries(Object.keys(NOTIFY_KINDS).map((k) => [k, body?.notify?.[k] !== false]));
  const { error } = await supabaseAdmin().from('admin_settings').upsert({ key: 'notify', value, updated_at: new Date().toISOString() });
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true });
});
