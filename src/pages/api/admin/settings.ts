import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, NOTIFY_KINDS, CLERK_EMAIL_KINDS, isEmail } from '../../../lib/server';

export const prerender = false;

// Admin notification switches: which emails the admin account gets.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const { data } = await db.from('admin_settings').select('key,value');
  const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as any]));
  const on = (m.notify ?? {}) as Record<string, boolean>, ce = (m.clerk_emails ?? {}) as Record<string, boolean>;
  const { data: log } = await db.from('email_log').select('kind,sent_to,sent_at').order('sent_at', { ascending: false }).limit(40);
  return json({ ok: true, notify: Object.entries(NOTIFY_KINDS).map(([k, label]) => ({ key: k, label, on: on[k] !== false })),
    clerk: Object.entries(CLERK_EMAIL_KINDS).map(([k, label]) => ({ key: k, label, on: ce[k] !== false })),
    mail: { from_name: m.mail?.from_name ?? '', reply_to: m.mail?.reply_to ?? '' }, log: log ?? [] });
});

export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const body = await request.json();
  const at = new Date().toISOString();
  const rows: { key: string; value: unknown; updated_at: string }[] = [];
  if (body?.notify) rows.push({ key: 'notify', value: Object.fromEntries(Object.keys(NOTIFY_KINDS).map((k) => [k, body.notify[k] !== false])), updated_at: at });
  if (body?.clerk) rows.push({ key: 'clerk_emails', value: Object.fromEntries(Object.keys(CLERK_EMAIL_KINDS).map((k) => [k, body.clerk[k] !== false])), updated_at: at });
  if (body?.mail) {
    const reply = String(body.mail.reply_to ?? '').trim();
    if (reply && !isEmail(reply)) return json({ ok: false, error: 'Reply-to address doesn\'t look right.' }, 400);
    rows.push({ key: 'mail', value: { from_name: String(body.mail.from_name ?? '').trim().slice(0, 60), reply_to: reply }, updated_at: at });
  }
  const { error } = await supabaseAdmin().from('admin_settings').upsert(rows);
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true });
});
