import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, sendEmail, adminEmail, adminNotify, esc, rebuildSite, siteFrom } from '../../lib/server';
import { emails } from '../../lib/emails';
import { notifyWaitlist } from '../../lib/waitlist';

export const prerender = false;

// A clerk takes one of their areas down. The listing ends and the area reopens to other clerks.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const { listing_id } = await request.json();
  const db = supabaseAdmin();
  const { data: l } = await db.from('listings').select('id, territory_id, business_name, contact_name, email, user_id, status, territories(name)')
    .eq('id', listing_id).maybeSingle();
  if (!l || l.user_id !== user.id || l.status !== 'live') return json({ ok: false, error: 'Listing not found.' }, 404);
  const now = new Date().toISOString();
  await db.from('listings').update({ status: 'expired', expires_at: now }).eq('id', l.id);
  await db.from('territories').update({ status: 'available', held_until: null, updated_at: now }).eq('id', l.territory_id);
  const to = await adminNotify('keep');
  if (to.length) await sendEmail({ to, subject: `${l.business_name} took down ${l.territory_id}`,
    html: `<p><b>${esc(l.business_name)}</b> took their listing for <b>${esc(l.territory_id)}</b> down from their dashboard. The area is open again.</p>` });
  const area = (l.territories as unknown as { name: string } | null)?.name ?? l.territory_id;
  await sendEmail({ to: l.email, ...emails.withdrawn({ site: siteFrom(request), name: l.contact_name, area }) });
  await notifyWaitlist(siteFrom(request), [l.territory_id]);
  await rebuildSite(`${l.business_name} withdrew ${l.territory_id}`);
  return json({ ok: true });
});
