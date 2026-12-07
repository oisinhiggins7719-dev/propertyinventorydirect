import { assignWaiting } from '../../lib/openRequests';
import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, adminNotify, esc, json, clean, isEmail, safe, siteFrom, rebuildSite, slugifyServer } from '../../lib/server';
import { emails, ensureUser, loginLink, dateLong } from '../../lib/emails';

export const prerender = false;

// A clerk claims an area. There's no vetting: the listing goes live straight away, and the clerk adds their own
// evidence (sample reports, insurance, accreditation) for landlords and agents to judge for themselves.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  // Bot trap. Never fake success here: a clerk told 'it's yours' with nothing saved can't tell anything went wrong.
  if (clean(f.get('hp_zx'))) return json({ ok: false, error: 'Something went wrong. Please refresh the page and try again.' }, 400);

  const territoryId = clean(f.get('territory'), 120);
  const c = {
    contact_name: clean(f.get('contact_name'), 120),
    business_name: clean(f.get('business_name'), 160),
    email: clean(f.get('email'), 200).toLowerCase(),
    phone: clean(f.get('phone'), 40),
    website: clean(f.get('website'), 200) || null,
    accreditation_body: clean(f.get('accreditation_body'), 80) || null,
    accreditation_number: clean(f.get('accreditation_number'), 80) || null,
    price_from: Number(clean(f.get('price_from'), 6)) || null,
    services: f.getAll('services').map((s) => clean(s, 60)).filter(Boolean),
    bio: clean(f.get('bio'), 3000) || null,
  };
  const missing = Object.entries({ area: territoryId, 'your name': c.contact_name, 'business name': c.business_name, phone: c.phone })
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return json({ ok: false, error: `Please fill in: ${missing.join(', ')}.` }, 400);
  if (!isEmail(c.email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  if (c.website && !/^https?:\/\//.test(c.website)) c.website = `https://${c.website}`;
  if (f.get('terms') !== 'on') return json({ ok: false, error: 'Please accept the clerk terms.' }, 400);

  const db = supabaseAdmin();
  const { data: terr } = await db.from('territories').select('id, name, status, held_until').eq('id', territoryId).maybeSingle();
  if (!terr) return json({ ok: false, error: 'That area was not found.' }, 400);
  const holdLapsed = terr.status === 'pending' && terr.held_until && new Date(terr.held_until) < new Date();
  if (terr.status !== 'available' && !holdLapsed) {
    return json({ ok: false, taken: true, error: `${terr.name} has already been claimed. Email hello@propertyinventorydirect.co.uk to join the waiting list.` }, 409);
  }
  // Take the area first, guarding against two claims at once.
  const now = new Date().toISOString();
  const { data: took } = await db.from('territories').update({ status: 'taken', held_until: null, updated_at: now })
    .eq('id', territoryId).eq('status', terr.status).select('id');
  if (!took?.length) return json({ ok: false, taken: true, error: `${terr.name} was just claimed by someone else.` }, 409);

  const userId = await ensureUser(c.email).catch((e) => { console.error('[ensureUser]', e); return null; });
  // A clerk who already holds an area keeps the same details on the new one.
  const { data: existing } = await db.from('listings').select('logo_url,photo_url,pricing,service_area,samples,booking_mode,booking_url,terms_url,bio')
    .eq('status', 'live').ilike('email', c.email).limit(1).maybeSingle();
  const expires = new Date(Date.now() + 365 * 864e5);
  const { data: newListing, error } = await db.from('listings').insert({
    ...c, ...(existing ?? {}), bio: c.bio ?? existing?.bio ?? null,
    user_id: userId, territory_id: territoryId, slug: `${slugifyServer(c.business_name)}-${territoryId}`,
    status: 'live', package: 'founding', starts_at: now, expires_at: expires.toISOString(),
  }).select('id').single();
  if (error) {
    console.error('[listing insert]', error);
    await db.from('territories').update({ status: terr.status, held_until: terr.held_until }).eq('id', territoryId);
    return json({ ok: false, error: 'Something went wrong. Please try again.' }, 500);
  }

  // Record the welcome, so the daily job never mistakes a fresh claim for a listing moved over from InventoryClerkDirect.
  if (newListing) await db.from('email_log').upsert({ listing_id: newListing.id, kind: 'welcome', sent_to: c.email }, { onConflict: 'listing_id,kind', ignoreDuplicates: true });
  const site = siteFrom(request);
  const link = await loginLink(c.email, site).catch(() => `${site}/login/`);
  await sendEmail({ to: c.email, ...emails.welcome({
    site, name: c.contact_name, area: terr.name, email: c.email, link,
    profile: `${site}/clerks/${slugifyServer(c.business_name)}/`, expires: dateLong(expires),
  }) });
  const admin = await adminNotify('claim');
  if (admin.length) await sendEmail({
    to: admin, replyTo: c.email,
    subject: `New clerk live: ${terr.name} (${c.business_name})`,
    html: `<p><b>${esc(c.business_name)}</b> (${esc(c.contact_name)}, ${esc(c.email)}, ${esc(c.phone)}) has claimed <b>${esc(terr.name)}</b> and is now live.</p>
      <p><a href="${site}/admin/">Admin</a> (you can take a listing down there if needed)</p>`,
  });
  // Open booking requests waiting in this area go straight to the clerk who claimed it.
  const matched = newListing ? await assignWaiting(site, territoryId, newListing.id).catch((e) => { console.error('[claim assign]', e); return []; }) : [];
  if (matched.length && admin.length) await sendEmail({ to: admin, subject: `${matched.length} open request${matched.length > 1 ? 's' : ''} in ${terr.name} passed to ${c.business_name}`, html: `<p>${esc(c.business_name)} claimed ${esc(terr.name)}, so the waiting request${matched.length > 1 ? 's were' : ' was'} passed to them automatically.</p>` });
  await rebuildSite(`new clerk ${c.business_name} in ${territoryId}`);
  return json({ ok: true, territory: terr.name, live: true });
});
