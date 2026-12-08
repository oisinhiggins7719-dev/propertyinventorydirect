import { supabaseAdmin, sendEmail, adminNotify, esc, rebuildSite, slugifyServer } from './server';
import { emails, ensureUser, loginLink, dateLong } from './emails';
import { assignWaiting } from './openRequests';
import { SERVICES, COMMERCIAL } from './services';

export type ClaimDetails = {
  contact_name: string; business_name: string; email: string; phone: string;
  website?: string | null; accreditation_body?: string | null; accreditation_number?: string | null;
  price_from?: number | null; services?: string[]; bio?: string | null;
};

// Puts a clerk live in an area: used by the claim form, and by admin giving a clerk an area by hand.
// Returns the area name, or an error a person can act on.
export async function claimArea(site: string, territoryId: string, c: ClaimDetails, how: 'form' | 'admin' = 'form'): Promise<{ ok: true; territory: string } | { ok: false; status: number; taken?: boolean; error: string }> {
  const db = supabaseAdmin();
  const { data: terr } = await db.from('territories').select('id, name, status, held_until').eq('id', territoryId).maybeSingle();
  if (!terr) return { ok: false, status: 400, error: 'That area was not found.' };
  const holdLapsed = terr.status === 'pending' && terr.held_until && new Date(terr.held_until) < new Date();
  if (terr.status !== 'available' && !holdLapsed) {
    return { ok: false, status: 409, taken: true, error: `${terr.name} has already been claimed. Email hello@propertyinventorydirect.co.uk to join the waiting list.` };
  }
  // Held for a named clerk (set in admin after a call): only they can claim it until the hold ends.
  const { data: hs } = await db.from('admin_settings').select('value').eq('key', 'holds').maybeSingle();
  const holds = (hs?.value ?? {}) as Record<string, { email: string; until: string }>;
  const hold = holds[territoryId];
  if (hold && new Date(hold.until) > new Date() && hold.email.toLowerCase() !== c.email.toLowerCase()) {
    return { ok: false, status: 409, taken: true, error: `${terr.name} is being held for another clerk until ${dateLong(hold.until)}. Email hello@propertyinventorydirect.co.uk if you'd like to hear if it comes free.` };
  }
  // Take the area first, guarding against two claims at once.
  const now = new Date().toISOString();
  const { data: took } = await db.from('territories').update({ status: 'taken', held_until: null, updated_at: now })
    .eq('id', territoryId).eq('status', terr.status).select('id');
  if (!took?.length) return { ok: false, status: 409, taken: true, error: `${terr.name} was just claimed by someone else.` };

  const userId = await ensureUser(c.email).catch((e) => { console.error('[ensureUser]', e); return null; });
  // A clerk who already holds an area keeps the same details on the new one.
  const { data: existing } = await db.from('listings').select('logo_url,photo_url,pricing,service_area,samples,booking_mode,booking_url,terms_url,bio')
    .eq('status', 'live').ilike('email', c.email).limit(1).maybeSingle();
  const expires = new Date(Date.now() + 365 * 864e5);
  const { data: newListing, error } = await db.from('listings').insert({
    ...c, ...(existing ?? {}), bio: c.bio ?? existing?.bio ?? null,
    // The short claim form doesn't ask for services: start with the usual residential ones, editable in the dashboard.
    services: c.services?.length ? c.services : SERVICES.filter((s) => !COMMERCIAL.includes(s)),
    user_id: userId, territory_id: territoryId, slug: `${slugifyServer(c.business_name)}-${territoryId}`,
    status: 'live', package: 'founding', starts_at: now, expires_at: expires.toISOString(),
  }).select('id').single();
  if (error) {
    console.error('[listing insert]', error);
    await db.from('territories').update({ status: terr.status, held_until: terr.held_until }).eq('id', territoryId);
    return { ok: false, status: 500, error: 'Something went wrong. Please try again.' };
  }

  // Record the welcome, so the daily job never mistakes a fresh claim for a listing moved over from InventoryClerkDirect.
  if (newListing) await db.from('email_log').upsert({ listing_id: newListing.id, kind: 'welcome', sent_to: c.email }, { onConflict: 'listing_id,kind', ignoreDuplicates: true });
  const link = await loginLink(c.email, site).catch(() => `${site}/login/`);
  await sendEmail({ to: c.email, ...emails.welcome({
    site, name: c.contact_name, area: terr.name, email: c.email, link,
    profile: `${site}/clerks/${slugifyServer(c.business_name)}/`, expires: dateLong(expires),
  }) });
  const admin = await adminNotify('claim');
  if (admin.length) await sendEmail({
    to: admin, replyTo: c.email,
    subject: `New clerk live: ${terr.name} (${c.business_name})`,
    html: `<p><b>${esc(c.business_name)}</b> (${esc(c.contact_name)}, ${esc(c.email)}, ${esc(c.phone)}) ${how === 'admin' ? 'was given' : 'has claimed'} <b>${esc(terr.name)}</b>${how === 'admin' ? ' by you in admin' : ''} and is now live.</p>
      <p><a href="${site}/admin/">Admin</a> (you can take a listing down there if needed)</p>`,
  });
  // Open booking requests waiting in this area go straight to the clerk who claimed it.
  const matched = newListing ? await assignWaiting(site, territoryId, newListing.id).catch((e) => { console.error('[claim assign]', e); return []; }) : [];
  if (matched.length && admin.length) await sendEmail({ to: admin, subject: `${matched.length} open request${matched.length > 1 ? 's' : ''} in ${terr.name} passed to ${c.business_name}`, html: `<p>${esc(c.business_name)} claimed ${esc(terr.name)}, so the waiting request${matched.length > 1 ? 's were' : ' was'} passed to them automatically.</p>` });
  await rebuildSite(`new clerk ${c.business_name} in ${territoryId}`);
  if (hold) { delete holds[territoryId]; await db.from('admin_settings').upsert({ key: 'holds', value: holds, updated_at: new Date().toISOString() }); }
  return { ok: true, territory: terr.name };
}
