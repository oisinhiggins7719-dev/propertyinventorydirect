import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, isEmail, sendEmail, siteFrom, esc } from '../../../lib/server';
import { loginLink, layout } from '../../../lib/emails';

export const prerender = false;

// Account tools for a clerk's login. There are no passwords (logins are emailed links), so "reset" means
// sending a fresh login link. Changing an email moves the login and every listing to the new address.
export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { action, email, newEmail } = await request.json();
  const db = supabaseAdmin();
  const old = String(email ?? '').trim().toLowerCase();
  if (!isEmail(old)) return json({ ok: false, error: 'No account email given.' }, 400);
  const { data: ls } = await db.from('listings').select('id,user_id,business_name,contact_name').ilike('email', old);
  // Logins with no listing (never finished claiming, or their area ended) are found on the login list instead.
  let userId = ls?.find((l) => l.user_id)?.user_id ?? null;
  if (!userId) {
    for (let page = 1; page <= 20 && !userId; page++) {
      const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
      userId = data?.users.find((u) => u.email?.toLowerCase() === old)?.id ?? null;
      if (!data || data.users.length < 200) break;
    }
  }
  const site = siteFrom(request);

  if (action === 'login_link') {
    const link = await loginLink(old, site);
    await sendEmail({ to: old, subject: 'Your login link for Property Inventory Direct',
      html: layout({ site, heading: 'Log in to your listing', body: `<p style="margin:0 0 12px">Hi ${esc(ls?.[0]?.contact_name ?? '')},</p><p style="margin:0 0 16px">Here's a fresh link to log in. It works once and expires after an hour.</p><p><a href="${link}" style="display:inline-block;background:#f2a024;color:#13294b;font-weight:700;padding:12px 22px;border-radius:999px;text-decoration:none">Log in to my listing</a></p>` }) });
    return json({ ok: true, message: `Login link sent to ${old}.` });
  }

  if (action === 'change_email') {
    const to = String(newEmail ?? '').trim().toLowerCase();
    if (!isEmail(to)) return json({ ok: false, error: 'That new email address doesn\'t look right.' }, 400);
    if (userId) {
      const { error } = await db.auth.admin.updateUserById(userId, { email: to, email_confirm: true });
      if (error) return json({ ok: false, error: `Login not changed: ${error.message}` }, 400);
    }
    await db.from('listings').update({ email: to }).ilike('email', old);
    await sendEmail({ to: [to, old], subject: 'Your login email has changed',
      html: layout({ site, heading: 'Login email changed', body: `<p style="margin:0 0 12px">The login and listing email for <b>${esc(ls?.[0]?.business_name ?? 'your listing')}</b> is now <b>${esc(to)}</b>. If you didn't ask for this, reply to this email.</p>` }) });
    return json({ ok: true, message: `Changed to ${to}. Both addresses have been told.` });
  }

  if (action === 'suspend' || action === 'restore') {
    if (!userId) return json({ ok: false, error: 'No login found for that email.' }, 400);
    const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: action === 'suspend' ? '876000h' : 'none' } as any);
    if (error) return json({ ok: false, error: error.message }, 400);
    return json({ ok: true, message: action === 'suspend' ? 'Login suspended. Their listing stays as it is.' : 'Login restored.' });
  }
  // Delete a login. Only for people with no live area: take their areas down first. Old listings and bookings stay on record.
  if (action === 'delete') {
    if (!userId) return json({ ok: false, error: 'No login found for that email.' }, 404);
    const { data: live } = await db.from('listings').select('id').ilike('email', old).eq('status', 'live').limit(1);
    if (live?.length) return json({ ok: false, error: 'They still have a live area. Take it down first, then delete the login.' }, 400);
    const { error } = await db.auth.admin.deleteUser(userId);
    if (error) return json({ ok: false, error: error.message }, 400);
    return json({ ok: true, message: `Login for ${old} deleted. They'd need to claim an area to get a new one.` });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
