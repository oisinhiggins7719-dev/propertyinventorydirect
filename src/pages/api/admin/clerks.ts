import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe } from '../../../lib/server';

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
  if (!ids.length) return json({ ok: true, clerks: [] });

  const since30 = Date.now() - 30 * 864e5;
  const [{ data: enq }, { data: clk }, { data: revs }] = await Promise.all([
    db.from('enquiries').select('listing_id,created_at').in('listing_id', ids).limit(100000),
    db.from('clicks').select('listing_id,kind,created_at').in('listing_id', ids).limit(200000),
    db.from('reviews').select('listing_id,rating,status').in('listing_id', ids),
  ]);

  // Last login per account.
  const lastLogin = new Map<string, string | null>();
  for (let page = 1; page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    for (const u of data?.users ?? []) lastLogin.set(u.id, u.last_sign_in_at ?? null);
    if (!data || data.users.length < 200) break;
  }

  // One row per clerk business (grouped by email), covering all their areas.
  const groups = new Map<string, typeof listings>();
  for (const l of listings ?? []) groups.set(l.email.toLowerCase(), [...(groups.get(l.email.toLowerCase()) ?? []), l]);

  const clerks = [...groups.values()].map((ls) => {
    const mine = new Set(ls!.map((l) => l.id));
    const e = (enq ?? []).filter((x) => mine.has(x.listing_id));
    const c = (clk ?? []).filter((x) => mine.has(x.listing_id));
    const r = (revs ?? []).filter((x) => mine.has(x.listing_id));
    const ok = r.filter((x) => x.status === 'approved');
    const kinds = (rows: typeof c) => Object.fromEntries(['phone', 'email', 'website', 'booking'].map((k) => [k, rows.filter((x) => x.kind === k).length]));
    const first = ls![0];
    const start = Math.min(...ls!.map((l) => Date.parse(l.starts_at)));
    const end = Math.min(...ls!.map((l) => Date.parse(l.expires_at)));
    const login = ls!.map((l) => l.user_id && lastLogin.get(l.user_id)).filter(Boolean).sort().pop() ?? null;
    return {
      business: first.business_name, contact: first.contact_name, email: first.email, phone: first.phone,
      areas: ls!.map((l) => ({ id: l.territory_id, name: (l.territories as any)?.name ?? l.territory_id, county: (l.territories as any)?.county ?? '', price: (l.territories as any)?.renewal_price ?? null })),
      startedAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
      months: Math.max(0, Math.floor((Date.now() - start) / (30.44 * 864e5))),
      days: Math.max(0, Math.floor((Date.now() - start) / 864e5)),
      daysLeft: Math.ceil((end - Date.now()) / 864e5),
      keepRequested: ls!.some((l) => l.keep_requested_at),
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

  return json({ ok: true, clerks });
});
