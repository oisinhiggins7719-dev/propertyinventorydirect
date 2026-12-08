import type { APIRoute } from 'astro';
import { findPlace, googleEnabled, isGoogleLink } from '../../lib/google';
import { supabaseAdmin, userFrom, isAdmin, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

const LISTING_COLS =
  'id,territory_id,slug,status,package,keep_requested_at,business_name,contact_name,email,phone,website,booking_url,pricing_url,price_from,turnaround_days,services,bio,report_software,accreditation_body,insurance_expiry,logo_url,pricing,service_area,samples,booking_mode,terms_url,photo_url,insurance_url,accreditation_url,google_url,google_place_label,starts_at,expires_at,dbs_level,dbs_date';

// Clerk dashboard data: their listings (linked by email on first login), enquiries and clicks.
export const GET: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user?.email) return json({ ok: false, error: 'Please log in.' }, 401);
  const db = supabaseAdmin();

  // Carried-over and newly approved listings are matched to the clerk's login by email.
  await db.from('listings').update({ user_id: user.id }).is('user_id', null).ilike('email', user.email);

  const { data: listings } = await db.from('listings').select(LISTING_COLS).eq('user_id', user.id).eq('status', 'live').order('territory_id');
  const ids = (listings ?? []).map((l) => l.id);
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const [{ data: enquiries }, { data: clicks }, { data: reviews }, { data: bookings }] = await Promise.all([
    ids.length
      ? db.from('enquiries').select('id,listing_id,place_url,postcode,visit_type,bedrooms,email,phone,message,created_at')
          .in('listing_id', ids).gte('created_at', since).order('created_at', { ascending: false }).limit(200)
      : Promise.resolve({ data: [] }),
    ids.length
      ? db.from('clicks').select('listing_id,kind,created_at').in('listing_id', ids).gte('created_at', since).limit(5000)
      : Promise.resolve({ data: [] }),
    ids.length
      ? db.from('reviews').select('id,listing_id,rating,body,reviewer_name,reviewer_type,town,status,clerk_reply,created_at')
          .in('listing_id', ids).eq('status', 'approved').order('created_at', { ascending: false }).limit(200)
      : Promise.resolve({ data: [] }),
    ids.length
      ? db.from('bookings').select('id,listing_id,service,key_date,name,company,email,phone,address,postcode,status,details,clerk_note,created_at,clerk_token,thread,proposed_date,report_sent_at')
          .in('listing_id', ids).order('created_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [] }),
  ]);
  const { data: applications } = await db.from('applications')
    .select('id,territory_id,status,admin_note,created_at,territories(name)')
    .or(`user_id.eq.${user.id},email.eq.${user.email.toLowerCase()}`)
    .in('status', ['pending', 'needs_fixing', 'rejected']).order('created_at', { ascending: false }).limit(10);
  return json({ ok: true, applications: applications ?? [], email: user.email, admin: await isAdmin(user.email), listings, enquiries, clicks, reviews: reviews ?? [], bookings: bookings ?? [] });
});

const EDITABLE = ['business_name', 'contact_name', 'phone', 'website', 'booking_url', 'pricing_url', 'price_from',
  'turnaround_days', 'services', 'bio', 'report_software', 'accreditation_body', 'logo_url', 'pricing', 'booking_mode', 'terms_url', 'google_url', 'dbs_level', 'dbs_date'] as const;

// Save edits. The same details apply to every area the clerk holds.
export const PATCH: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const body = await request.json();
  const patch: Record<string, unknown> = {};
  for (const k of EDITABLE) {
    if (!(k in body)) continue;
    let v = body[k];
    if (k === 'price_from' || k === 'turnaround_days') v = v === '' || v == null ? null : Math.max(0, Math.min(k === 'turnaround_days' ? 30 : 5000, Number(v) || 0));
    else if (k === 'services') v = Array.isArray(v) ? v.map(String).slice(0, 10) : [];
    else if (k === 'pricing') v = cleanPricing(v);
    else if (k === 'booking_mode') v = ['site', 'own', 'both'].includes(v) ? v : 'site';
    else if (k === 'website') { v = String(v ?? '').trim().slice(0, 200) || null; if (v && !/^https?:\/\//i.test(v as string)) v = `https://${v}`; }
    else if (k === 'accreditation_body') v = ['AIIC', 'TDS Academy', 'Propertymark (ARLA)', 'Other'].includes(v) ? v : null;
    else if (k === 'dbs_level') v = ['Basic', 'Standard', 'Enhanced'].includes(v) ? v : null;
    else if (k === 'dbs_date') v = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? v : null;
    else v = typeof v === 'string' ? v.trim().slice(0, k === 'bio' ? 3000 : 300) || null : null;
    if (k === 'google_url' && v && !isGoogleLink(String(v))) return json({ ok: false, error: 'That doesn\'t look like a Google Business Profile link. In Google Maps, open your business, tap Share and copy the link.' }, 400);
    if ((k === 'website' || k === 'booking_url' || k === 'pricing_url' || k === 'logo_url' || k === 'terms_url') && v && !/^https:\/\//.test(String(v))) {
      return json({ ok: false, error: 'Links must start with https://' }, 400);
    }
    patch[k] = v;
  }
  // The headline "from" price follows the cheapest service price, when any are given.
  const froms = Object.values((patch.pricing as { services?: Record<string, { from?: number | null }> } | undefined)?.services ?? {})
    .map((s) => s.from).filter((n): n is number => typeof n === 'number' && n > 0);
  if (froms.length) patch.price_from = Math.min(...froms);
  if (!patch.business_name && 'business_name' in patch) return json({ ok: false, error: 'Business name is required.' }, 400);
  if (!patch.phone && 'phone' in patch) return json({ ok: false, error: 'Phone is required.' }, 400);
  if ('service_area' in body) {
    const sa = await geocodeArea(body.service_area);
    if (sa && 'error' in sa) return json({ ok: false, error: sa.error }, 400);
    patch.service_area = sa;
  }
  // Match the Google link to a Google place, so the profile can show their Google rating and reviews.
  if ('google_url' in patch) {
    patch.google_place_id = null; patch.google_place_label = null;
    if (patch.google_url && googleEnabled()) {
      const { data: cur } = await supabaseAdmin().from('listings').select('business_name,service_area').eq('user_id', user.id).limit(1).maybeSingle();
      const sa = (patch.service_area ?? cur?.service_area) as { postcode?: string } | null;
      const place = await findPlace({ url: String(patch.google_url), name: String(patch.business_name ?? cur?.business_name ?? ''), near: sa?.postcode });
      if (place) { patch.google_place_id = place.id; patch.google_place_label = place.label; }
    }
  }
  const { error } = await supabaseAdmin().from('listings').update(patch).eq('user_id', user.id);
  if (error) throw error;
  await rebuildSite(`listing edited by ${user.email}`);
  return json({ ok: true });
});

const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Keep only the shape the site displays: per-service prices, up to 12 add-ons and a travel note. */
function cleanPricing(v: any) {
  const out: { services: Record<string, { from: number | null; note: string }>; addons: { name: string; price: string }[]; travel: string; compliance: string; next_day: number | null } =
    { services: {}, addons: [], travel: txt(v?.travel, 300), compliance: txt(v?.compliance, 40), next_day: Number(v?.next_day) > 0 ? Math.min(500, Math.round(Number(v.next_day))) : null };
  (out as any).compliance_off = v?.compliance_off === true;
  (out as any).next_day_off = v?.next_day_off === true;
  (out as any).compliance_info = txt(v?.compliance_info, 1200);
  // Invoice settings: the clerk's own details printed on their invoices.
  const iv = v?.invoice_settings ?? {};
  const link = txt(iv.pay_link, 300);
  (out as any).invoice_settings = {
    address: txt(iv.address, 300), vat: txt(iv.vat, 30), terms: Math.max(0, Math.min(90, Math.round(Number(iv.terms) || 14))),
    prefix: txt(iv.prefix, 12), next: Math.max(1, Math.round(Number(iv.next) || 1)),
    bank_name: txt(iv.bank_name, 80), sort_code: txt(iv.sort_code, 12).replace(/[^0-9-]/g, ''), account_no: txt(iv.account_no, 12).replace(/\D/g, ''),
    pay_link: /^https:\/\//.test(link) ? link : '', pay_note: txt(iv.pay_note, 300),
  };
  const money = (x: unknown) => { const n = Number(x); return n > 0 && n < 5000 ? Math.round(n) : null; };
  for (const [name, s] of Object.entries(v?.services ?? {}).slice(0, 10)) {
    const type = ['fixed', 'bedrooms', 'sqft', 'request'].includes((s as any)?.type) ? (s as any).type : 'fixed';
    const beds: Record<string, number> = {};
    if (type === 'bedrooms') for (const b of ['Studio', '1', '2', '3', '4', '5', '6+']) { const m = money((s as any)?.beds?.[b]); if (m) beds[b] = m; }
    const r = Number((s as any)?.rate);
    const rate = type === 'sqft' && r > 0 && r <= 50 ? Math.round(r * 100) / 100 : null;
    const from = type === 'fixed' || type === 'sqft' ? money((s as any)?.from) : type === 'bedrooms' && Object.keys(beds).length ? Math.min(...Object.values(beds)) : null;
    const addons_excluded = (Array.isArray((s as any)?.addons_excluded) ? (s as any).addons_excluded : []).map((x: unknown) => txt(x, 80)).filter(Boolean).slice(0, 20);
    out.services[txt(name, 60)] = { type, from, beds, rate, note: txt((s as any)?.note, 120), addons_excluded } as any;
  }
  // Paid travel rings beyond the standard area: up to N miles costs £fee.
  (out as any).zones = (Array.isArray(v?.zones) ? v.zones : []).slice(0, 4)
    .map((z: any) => ({ miles: Math.round(Number(z?.miles)), fee: Math.round(Number(z?.fee)) }))
    .filter((z: any) => z.miles > 0 && z.miles <= 150 && z.fee >= 0 && z.fee < 1000).sort((a: any, b: any) => a.miles - b.miles);
  for (const a of (Array.isArray(v?.addons) ? v.addons : []).slice(0, 12)) {
    const name = txt(a?.name, 80);
    if (name) out.addons.push({ name, price: txt(a?.price, 40) });
  }
  return out;
}

/** Base postcode (full or district) and travel distance, placed on the map with postcodes.io. */
async function geocodeArea(v: any): Promise<null | { error: string } | Record<string, unknown>> {
  const pc = txt(v?.postcode, 10).toUpperCase().replace(/\s+/g, ' ');
  if (!pc) return null;
  const miles = Math.max(1, Math.min(100, Math.round(Number(v?.miles) || 15)));
  const full = /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(pc);
  const res = await fetch(`https://api.postcodes.io/${full ? 'postcodes' : 'outcodes'}/${encodeURIComponent(pc.replace(' ', ''))}`);
  if (!res.ok) return { error: `We couldn't find the postcode ${pc}. Try your full postcode or just the first half (e.g. YO32).` };
  const r = (await res.json()).result;
  const place = full
    ? (r.parish && !/unparished/i.test(r.parish) ? r.parish : r.admin_ward || r.admin_district)
    : (Array.isArray(r.admin_district) ? r.admin_district[0] : r.admin_district);
  return { postcode: full ? r.postcode : r.outcode, place: String(place ?? '').replace(/,.*$/, ''), lat: r.latitude, lng: r.longitude, miles };
}

// A clerk deletes one of their own enquiries.
export const DELETE: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const { enquiry } = await request.json();
  const db = supabaseAdmin();
  const { data: e } = await db.from('enquiries').select('id,listing_id,listings!inner(user_id)').eq('id', String(enquiry ?? '')).maybeSingle();
  if (!e || (e.listings as any)?.user_id !== user.id) return json({ ok: false, error: 'Enquiry not found.' }, 404);
  const { error } = await db.from('enquiries').delete().eq('id', e.id);
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true });
});
