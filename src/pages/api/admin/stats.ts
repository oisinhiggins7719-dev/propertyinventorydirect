import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe } from '../../../lib/server';
import { loadData } from '../../../lib/data';

export const prerender = false;

// The admin overview: how the directory is doing, with week-by-week activity for the last 12 weeks.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const since = new Date(Date.now() - 84 * 864e5).toISOString();
  const [listings, enq, bk, clk, rev, users] = await Promise.all([
    db.from('listings').select('id,territory_id,status,created_at,user_id,price_from,photo_url,service_area,samples,email,application_id').limit(5000),
    db.from('enquiries').select('created_at,listing_id').gte('created_at', since).limit(20000),
    db.from('bookings').select('created_at,status').limit(20000),
    db.from('clicks').select('created_at,kind').gte('created_at', since).limit(50000),
    db.from('reviews').select('created_at,status').limit(20000),
    db.auth.admin.listUsers({ perPage: 1000 }),
  ]);
  const L = (listings.data ?? []).filter((l) => l.status === 'live');
  const terr = loadData().territories;
  const claimed = new Set(L.map((l) => l.territory_id));
  const rented = terr.filter((t) => claimed.has(t.id)).reduce((a, t) => a + t.privateRented, 0);
  const yearTwo = terr.filter((t) => claimed.has(t.id)).reduce((a, t) => a + t.price, 0);
  const loginIds = new Set((users.data?.users ?? []).filter((u) => u.last_sign_in_at).map((u) => u.id));
  const ago = (d: string) => (Date.now() - Date.parse(d)) / 864e5;
  const count = (rows: { created_at: string }[] | null | undefined, days: number) => (rows ?? []).filter((r) => ago(r.created_at) <= days).length;
  const week = (d: string) => Math.floor(ago(d) / 7);
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const start = new Date(Date.now() - (i + 1) * 7 * 864e5);
    return { label: start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), claims: 0, enquiries: 0, bookings: 0, clicks: 0 };
  });
  const tally = (rows: any[] | null | undefined, k: 'claims' | 'enquiries' | 'bookings' | 'clicks') => { for (const r of rows ?? []) { const w = week(r.created_at); if (w < 12) weeks[w][k]++; } };
  tally(listings.data, 'claims'); tally(enq.data, 'enquiries'); tally(bk.data, 'bookings'); tally(clk.data, 'clicks');
  const bkBy = (s: string) => (bk.data ?? []).filter((b) => b.status === s).length;
  const complete = L.filter((l) => l.price_from && l.photo_url && l.service_area && (l.samples ?? []).length).length;
  return json({
    ok: true,
    areas: { claimed: claimed.size, total: terr.length, rented, yearTwo },
    // Clerks are businesses (one email), however many areas they hold.
    clerks: (() => {
      const by = new Map<string, any[]>();
      for (const l of L) by.set(String(l.email).toLowerCase(), [...(by.get(String(l.email).toLowerCase()) ?? []), l]);
      const g = [...by.values()];
      return {
        live: g.length, areas: L.length,
        loggedIn: g.filter((ls) => ls.some((l) => l.user_id && loginIds.has(l.user_id))).length,
        complete: g.filter((ls) => ls.some((l) => l.price_from && l.photo_url && l.service_area && (l.samples ?? []).length)).length,
        moved: g.filter((ls) => ls.every((l) => !l.application_id)).length,
        new30: g.filter((ls) => ls.some((l) => l.application_id) && ls.some((l) => ago(l.created_at) <= 30)).length,
      };
    })(),
    enquiries: { d7: count(enq.data, 7), d30: count(enq.data, 30), d84: (enq.data ?? []).length, unclaimed30: (enq.data ?? []).filter((e) => !e.listing_id && ago(e.created_at) <= 30).length },
    bookings: { d7: count(bk.data, 7), d30: count(bk.data, 30), all: (bk.data ?? []).length, requested: bkBy('requested') + bkBy('proposed'), confirmed: bkBy('confirmed'), declined: bkBy('declined') + bkBy('cancelled') },
    clicks: { d30: count(clk.data, 30), byKind: ['phone', 'email', 'website', 'booking'].map((k) => [k, (clk.data ?? []).filter((c) => c.kind === k && ago(c.created_at) <= 30).length]) },
    reviews: { d30: count(rev.data, 30), all: (rev.data ?? []).filter((r) => r.status === 'approved').length },
    weeks: weeks.reverse(),
  });
});
