import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, isAdmin, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

const LISTING_COLS =
  'id,territory_id,slug,status,package,keep_requested_at,business_name,contact_name,email,phone,website,booking_url,pricing_url,price_from,turnaround_hours,services,bio,report_software,accreditation_body,insurance_expiry,logo_url,starts_at,expires_at';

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
  const [{ data: enquiries }, { data: clicks }, { data: reviews }] = await Promise.all([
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
  ]);
  const { data: applications } = await db.from('applications')
    .select('id,territory_id,status,admin_note,created_at,territories(name)')
    .or(`user_id.eq.${user.id},email.eq.${user.email.toLowerCase()}`)
    .in('status', ['pending', 'needs_fixing', 'rejected']).order('created_at', { ascending: false }).limit(10);
  return json({ ok: true, applications: applications ?? [], email: user.email, admin: isAdmin(user.email), listings, enquiries, clicks, reviews: reviews ?? [] });
});

const EDITABLE = ['business_name', 'contact_name', 'phone', 'website', 'booking_url', 'pricing_url', 'price_from',
  'turnaround_hours', 'services', 'bio', 'report_software', 'logo_url'] as const;

// Save edits. The same details apply to every area the clerk holds.
export const PATCH: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const body = await request.json();
  const patch: Record<string, unknown> = {};
  for (const k of EDITABLE) {
    if (!(k in body)) continue;
    let v = body[k];
    if (k === 'price_from' || k === 'turnaround_hours') v = v === '' || v == null ? null : Math.max(0, Math.min(5000, Number(v) || 0));
    else if (k === 'services') v = Array.isArray(v) ? v.map(String).slice(0, 10) : [];
    else v = typeof v === 'string' ? v.trim().slice(0, k === 'bio' ? 3000 : 300) || null : null;
    if ((k === 'website' || k === 'booking_url' || k === 'pricing_url' || k === 'logo_url') && v && !/^https:\/\//.test(String(v))) {
      return json({ ok: false, error: 'Links must start with https://' }, 400);
    }
    patch[k] = v;
  }
  if (!patch.business_name && 'business_name' in patch) return json({ ok: false, error: 'Business name is required.' }, 400);
  if (!patch.phone && 'phone' in patch) return json({ ok: false, error: 'Phone is required.' }, 400);
  const { error } = await supabaseAdmin().from('listings').update(patch).eq('user_id', user.id);
  if (error) throw error;
  await rebuildSite(`listing edited by ${user.email}`);
  return json({ ok: true });
});
