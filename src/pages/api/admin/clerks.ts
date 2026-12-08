import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe, clean, isEmail, siteFrom } from '../../../lib/server';
import { claimArea } from '../../../lib/claimArea';
import { notifyWaitlist } from '../../../lib/waitlist';
import { emails } from '../../../lib/emails';
import { rebuildSite } from '../../../lib/server';
import { sendEmail, esc } from '../../../lib/server';
import { layout, dateLong } from '../../../lib/emails';

export const prerender = false;

// Account tracker: every live clerk, how long they've been on, and what their listing is doing.
export const GET: APIRoute = safe(async ({ request }) => {
  const user = await adminUserFrom(request);
  if (!user || !(await isAdmin(user.email))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();

  const { data: listings, error } = await db.from('listings')
    .select('id,user_id,email,contact_name,business_name,phone,territory_id,starts_at,expires_at,keep_requested_at,insurance_expiry,logo_url,photo_url,samples,insurance_url,bio,booking_url,pricing,service_area,status,territories(name,county,renewal_price)')
    .eq('status', 'live');
  if (error) throw error;
  const ids = (listings ?? []).map((l) => l.id);

  const since30 = Date.now() - 30 * 864e5;
  const [{ data: enq }, { data: clk }, { data: revs }, { data: bks }] = await Promise.all([
    db.from('enquiries').select('listing_id,created_at').in('listing_id', ids).limit(100000),
    db.from('clicks').select('listing_id,kind,created_at').in('listing_id', ids).limit(200000),
    db.from('reviews').select('listing_id,rating,status').in('listing_id', ids),
    db.from('bookings').select('listing_id,status,created_at').in('listing_id', ids).limit(100000),
  ]);

  // Last login per account, and every account (for people who signed up but hold no area).
  const lastLogin = new Map<string, string | null>();
  const users: { id: string; email: string; created_at: string; last_sign_in_at: string | null }[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    for (const u of data?.users ?? []) { lastLogin.set(u.id, u.last_sign_in_at ?? null); if (u.email) users.push({ id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at ?? null }); }
    if (!data || data.users.length < 200) break;
  }
  // Anyone without a live area shows here, including clerks whose area ended or was taken down.
  const { data: anyListing } = await db.from('listings').select('email').eq('status', 'live').limit(20000);
  const withListing = new Set((anyListing ?? []).map((l) => String(l.email).toLowerCase()));
  const noArea = [];
  for (const u of users) {
    if (withListing.has(u.email.toLowerCase()) || (await isAdmin(u.email))) continue;
    noArea.push({ email: u.email, signedUp: u.created_at, lastLogin: u.last_sign_in_at });
  }
  noArea.sort((a, b) => b.signedUp.localeCompare(a.signedUp));

  // One row per clerk business (grouped by email), covering all their areas.
  const groups = new Map<string, typeof listings>();
  for (const l of listings ?? []) groups.set(l.email.toLowerCase(), [...(groups.get(l.email.toLowerCase()) ?? []), l]);

  const clerks = [...groups.values()].map((ls) => {
    const mine = new Set(ls!.map((l) => l.id));
    const e = (enq ?? []).filter((x) => mine.has(x.listing_id));
    const c = (clk ?? []).filter((x) => mine.has(x.listing_id));
    const r = (revs ?? []).filter((x) => mine.has(x.listing_id));
    const bk = (bks ?? []).filter((x) => mine.has(x.listing_id));
    const ok = r.filter((x) => x.status === 'approved');
    const kinds = (rows: typeof c) => Object.fromEntries(['phone', 'email', 'website', 'booking'].map((k) => [k, rows.filter((x) => x.kind === k).length]));
    const first = ls![0];
    const start = Math.min(...ls!.map((l) => Date.parse(l.starts_at)));
    const end = Math.min(...ls!.map((l) => Date.parse(l.expires_at)));
    const login = ls!.map((l) => l.user_id && lastLogin.get(l.user_id)).filter(Boolean).sort().pop() ?? null;
    return {
      business: first.business_name, contact: first.contact_name, email: first.email, phone: first.phone,
      areas: ls!.map((l) => ({ listing: l.id, id: l.territory_id, name: (l.territories as any)?.name ?? l.territory_id, county: (l.territories as any)?.county ?? '', price: (l.territories as any)?.renewal_price ?? null })),
      startedAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
      months: Math.max(0, Math.floor((Date.now() - start) / (30.44 * 864e5))),
      days: Math.max(0, Math.floor((Date.now() - start) / 864e5)),
      daysLeft: Math.ceil((end - Date.now()) / 864e5),
      keepRequested: ls!.some((l) => l.keep_requested_at),
      bookings: { total: bk.length, waiting: bk.filter((x) => !['confirmed', 'declined', 'cancelled', 'completed'].includes(x.status)).length, confirmed: bk.filter((x) => x.status === 'confirmed').length },
      enquiries: { total: e.length, last30: e.filter((x) => Date.parse(x.created_at) > since30).length },
      clicks: { total: kinds(c), last30: kinds(c.filter((x) => Date.parse(x.created_at) > since30)) },
      reviews: { approved: ok.length, pending: r.filter((x) => x.status === 'pending').length,
        avg: ok.length ? Math.round((ok.reduce((a, x) => a + x.rating, 0) / ok.length) * 10) / 10 : null },
      lastLogin: login, everLoggedIn: !!login,
      profile: { logo: !!first.logo_url, photo: !!(first as any).photo_url, samples: Array.isArray((first as any).samples) && (first as any).samples.length > 0, insurance: !!(first as any).insurance_url, bio: !!first.bio, booking: !!first.booking_url,
        prices: !!(first.pricing as any)?.services && Object.keys((first.pricing as any).services).length > 0, area: !!first.service_area },
      insuranceExpiry: first.insurance_expiry,
    };
  }).sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const { data: hs } = await db.from('admin_settings').select('value').eq('key', 'holds').maybeSingle();
  const now = Date.now();
  const holds = Object.entries((hs?.value ?? {}) as Record<string, any>).filter(([, x]) => Date.parse(x.until) > now).map(([id, x]) => ({ id, ...x }));
  return json({ ok: true, clerks, noArea, holds });
});

// Give a clerk an area by hand: same as them claiming it (goes live, welcome email with a login link).
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await adminUserFrom(request);
  if (!user || !(await isAdmin(user.email))) return json({ ok: false, error: 'Admins only.' }, 403);
  const b = await request.json();
  const db = supabaseAdmin();
  const getHolds = async () => ((await db.from('admin_settings').select('value').eq('key', 'holds').maybeSingle()).data?.value ?? {}) as Record<string, any>;
  const putHolds = (v: Record<string, any>) => db.from('admin_settings').upsert({ key: 'holds', value: v, updated_at: new Date().toISOString() });

  // Hold a free area for someone who hasn't claimed before: they still claim it themselves and accept the terms.
  if (b.action === 'hold_area') {
    const email = clean(b.email, 200).toLowerCase(), territory = clean(b.territory, 120), name = clean(b.contact_name, 120);
    const days = Math.min(14, Math.max(1, Number(b.days) || 3));
    if (!isEmail(email)) return json({ ok: false, error: 'That email address doesn\'t look right.' }, 400);
    const { data: t } = await db.from('territories').select('id,name,status').eq('id', territory).maybeSingle();
    if (!t || t.status !== 'available') return json({ ok: false, error: 'That area isn\'t free.' }, 400);
    const holds = await getHolds();
    if (holds[territory] && Date.parse(holds[territory].until) > Date.now() && holds[territory].email !== email) return json({ ok: false, error: `${t.name} is already held for ${holds[territory].email}.` }, 409);
    const until = new Date(Date.now() + days * 864e5).toISOString();
    holds[territory] = { email, name, area: t.name, until, at: new Date().toISOString() };
    await putHolds(holds);
    const site = siteFrom(request);
    const link = `${site}/for-clerks/claim/?area=${encodeURIComponent(territory)}&email=${encodeURIComponent(email)}`;
    await sendEmail({ to: email, replyTo: 'hello@propertyinventorydirect.co.uk', subject: `${t.name} is held for you on Property Inventory Direct`,
      html: layout({ site, heading: `${esc(t.name)} is held for you`,
        body: `<p>Hi${name ? ` ${esc(name.split(' ')[0])}` : ''},</p><p>As promised, we're holding <b>${esc(t.name)}</b> for you until <b>${dateLong(until)}</b>. Nobody else can claim it before then.</p><p>The link below opens the claim form with the area and your email already filled in. Add your name, phone and business name, read and accept the clerk terms, and you're live straight away. It takes about two minutes.</p><p>The first year is free, with no card details and no commission.</p>`,
        cta: { label: `Claim ${t.name}`, url: link } }) });
    return json({ ok: true, area: t.name, until });
  }
  // Take one area down for a clerk: the listing ends and the area reopens. Quiet = no emails (e.g. a test listing).
  if (b.action === 'take_down') {
    const { data: l } = await db.from('listings').select('id, territory_id, business_name, contact_name, email, status, territories(name)').eq('id', clean(b.listing, 60)).maybeSingle();
    if (!l || l.status !== 'live') return json({ ok: false, error: 'Listing not found or not live.' }, 404);
    const now = new Date().toISOString();
    await db.from('listings').update({ status: 'expired', expires_at: now }).eq('id', l.id);
    await db.from('territories').update({ status: 'available', held_until: null, updated_at: now }).eq('id', l.territory_id);
    const site = siteFrom(request);
    const area = (l.territories as unknown as { name: string } | null)?.name ?? l.territory_id;
    if (!b.quiet) {
      await sendEmail({ to: l.email, ...emails.withdrawn({ site, name: l.contact_name, area }) });
      await notifyWaitlist(site, [l.territory_id]);
    }
    await rebuildSite(`admin took down ${l.business_name} in ${l.territory_id}`);
    return json({ ok: true, area });
  }
  if (b.action === 'release_hold') {
    const holds = await getHolds(); delete holds[clean(b.territory, 120)]; await putHolds(holds);
    return json({ ok: true });
  }
  if (b.action !== 'assign_area') return json({ ok: false, error: 'Unknown action.' }, 400);
  // Putting someone live directly is only for clerks who've already accepted the terms with an earlier claim.
  const { data: had } = await db.from('listings').select('id').ilike('email', clean(b.email, 200)).limit(1);
  if (!had?.length) return json({ ok: false, error: 'They haven\'t claimed before, so they need to accept the clerk terms themselves. Hold the area for them instead.' }, 400);
  const c = {
    email: clean(b.email, 200).toLowerCase(), business_name: clean(b.business_name, 160),
    contact_name: clean(b.contact_name, 120), phone: clean(b.phone, 40),
  };
  const territory = clean(b.territory, 120);
  if (!isEmail(c.email)) return json({ ok: false, error: 'That email address doesn\'t look right.' }, 400);
  const missing = Object.entries({ area: territory, 'business name': c.business_name, 'contact name': c.contact_name }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return json({ ok: false, error: `Fill in: ${missing.join(', ')}.` }, 400);
  const out = await claimArea(siteFrom(request), territory, c, 'admin');
  return out.ok ? json({ ok: true, territory: out.territory }) : json(out, out.status);
});
