import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, NOTIFY_KINDS, CLERK_EMAIL_KINDS, isEmail, ownerAdmins, extraAdmins, moderators, sendEmail, siteFrom } from '../../../lib/server';
import { ensureUser, loginLink, layout } from '../../../lib/emails';

export const prerender = false;

// Admin notification switches: which emails the admin account gets.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const { data } = await db.from('admin_settings').select('key,value');
  const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as any]));
  const on = (m.notify ?? {}) as Record<string, boolean>, ce = (m.clerk_emails ?? {}) as Record<string, boolean>;
  const { data: log } = await db.from('email_log').select('kind,sent_to,sent_at').order('sent_at', { ascending: false }).limit(400);
  return json({ ok: true, notify: Object.entries(NOTIFY_KINDS).map(([k, label]) => ({ key: k, label, on: on[k] !== false })),
    clerk: Object.entries(CLERK_EMAIL_KINDS).map(([k, label]) => ({ key: k, label, on: ce[k] !== false })),
    mail: { from_name: m.mail?.from_name ?? '', reply_to: m.mail?.reply_to ?? '' }, log: log ?? [],
    admins: { owners: ownerAdmins(), extra: await extraAdmins(true) }, moderators: await moderators() });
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
  // Add or remove an extra admin. Owners (ADMIN_EMAILS in Vercel) can't be removed here.
  if (body?.addAdmin || body?.removeAdmin) {
    const list = await extraAdmins(true);
    let next = list;
    if (body.addAdmin) {
      const e = String(body.addAdmin).trim().toLowerCase();
      if (!isEmail(e)) return json({ ok: false, error: 'That email address doesn\'t look right.' }, 400);
      if (ownerAdmins().includes(e) || list.includes(e)) return json({ ok: false, error: 'They\'re already an admin.' }, 400);
      next = [...list, e];
      await ensureUser(e);
      const site = siteFrom(request);
      const link = await loginLink(e, site).catch(() => `${site}/login/?next=admin`);
      await sendEmail({ to: e, subject: 'You\'ve been made an admin of Property Inventory Direct',
        html: layout({ site, heading: 'You\'re an admin', body: `<p style="margin:0 0 12px">You now have access to the Property Inventory Direct admin panel.</p><p style="margin:0 0 16px">Log in with the button below. The first time, you'll be asked to set up an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password) for a 6-digit code.</p><p><a href="${link.replace('/dashboard/', '/admin/')}" style="display:inline-block;background:#f2a024;color:#13294b;font-weight:700;padding:12px 22px;border-radius:999px;text-decoration:none">Open the admin panel</a></p>` }) });
    } else {
      const e = String(body.removeAdmin).trim().toLowerCase();
      next = list.filter((x) => x !== e);
    }
    rows.push({ key: 'admins', value: { emails: next }, updated_at: at });
  }
  if (body?.addMod || body?.removeMod) {
    const list = await moderators();
    let next = list;
    if (body.addMod) {
      const e = String(body.addMod).trim().toLowerCase();
      if (!isEmail(e)) return json({ ok: false, error: 'That email address doesn\'t look right.' }, 400);
      if (list.includes(e)) return json({ ok: false, error: 'They\'re already a moderator.' }, 400);
      const { data: ls } = await supabaseAdmin().from('listings').select('business_name').ilike('email', e).eq('status', 'live').limit(1);
      if (!ls?.length) return json({ ok: false, error: 'Moderators need a live listing on the site, so use the email they log in with.' }, 400);
      next = [...list, e];
      const site = siteFrom(request);
      await sendEmail({ to: e, subject: 'You\'re now a community moderator', html: layout({ site, heading: 'Thanks for helping run the community', body: `<p style="margin:0 0 12px">You can now pin and close threads, and remove posts that break the rules, in the Community tab of your dashboard.</p><p style="margin:0 0 12px">Keep it friendly and professional, and remove anything with tenants' or landlords' personal details.</p>`, cta: { label: 'Open the community', url: `${site}/dashboard/#community` } }) });
    } else next = list.filter((x) => x !== String(body.removeMod).trim().toLowerCase());
    rows.push({ key: 'moderators', value: { emails: next }, updated_at: at });
  }
  const { error } = await supabaseAdmin().from('admin_settings').upsert(rows);
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true });
});
