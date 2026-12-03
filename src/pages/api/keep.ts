import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, sendEmail, adminEmail, esc, siteFrom } from '../../lib/server';
import { emails } from '../../lib/emails';

export const prerender = false;

// "Keep my area": the clerk wants to carry on after the free 12 months. Nothing is charged here;
// it flags the listing so it isn't ended automatically, and tells us to get in touch.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const db = supabaseAdmin();
  const { data: ls } = await db.from('listings').select('id, business_name, contact_name, email, territories(name)')
    .eq('user_id', user.id).eq('status', 'live');
  if (!ls?.length) return json({ ok: false, error: 'No live listing found.' }, 404);
  await db.from('listings').update({ keep_requested_at: new Date().toISOString() }).in('id', ls.map((l) => l.id));
  const areas = ls.map((l) => (l.territories as unknown as { name: string } | null)?.name ?? '');
  const site = siteFrom(request);
  await sendEmail({ to: ls[0].email, ...emails.keepConfirmed({ site, name: ls[0].contact_name, areas }) });
  const to = (adminEmail() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (to.length) await sendEmail({ to, replyTo: ls[0].email, subject: `Keep request: ${ls[0].business_name}`,
    html: `<p><b>${esc(ls[0].business_name)}</b> wants to keep ${esc(areas.join(', '))} after their free year. Get in touch to set up payment. Their listings won't end automatically while this is flagged.</p>` });
  return json({ ok: true });
});
