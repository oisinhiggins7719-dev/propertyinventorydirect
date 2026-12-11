// Live clerk listings, read from Supabase at build time (anon key; RLS allows reading live listings only).
// Without Supabase settings the site still builds, with every area shown as available.
import fs from 'node:fs';
import { slugify } from './data';

export interface Pricing {
  services?: Record<string, { type?: 'fixed' | 'bedrooms' | 'sqft' | 'request'; from?: number | null; rate?: number | null; beds?: Record<string, number>; note?: string }>;
  addons?: { name: string; price: string }[];
  travel?: string;
  compliance?: string;
  next_day?: number | null;
}

export interface Listing {
  id: string;
  territory_id: string;
  business_name: string;
  contact_name: string;
  email: string;
  phone: string;
  website: string | null;
  booking_url: string | null;
  pricing_url: string | null;
  price_from: number | null;
  turnaround_days: number | null;
  services: string[];
  bio: string | null;
  accreditation_body: string | null;
  logo_url: string | null;
  pricing: Pricing | null;
  starts_at: string;
  insurance_expiry: string | null;
  photo_url: string | null;
  insurance_url: string | null;
  accreditation_url: string | null;
  booking_mode: 'site' | 'own' | 'both' | null;
  terms_url: string | null;
  google_url?: string | null;
  google_place_id?: string | null;
  samples: { path: string; url: string; title: string; bytes: number }[] | null;
  dbs_level?: string | null;
  dbs_date?: string | null;
  service_area: { postcode: string; place: string; lat: number; lng: number; miles: number } | null;
}

export interface Review {
  id: string;
  listing_id: string;
  rating: number;
  body: string;
  reviewer_name: string;
  reviewer_type: string;
  town: string | null;
  clerk_reply: string | null;
  created_at: string;
}

export interface Clerk {
  key: string;
  url: string;
  name: string;
  listings: Listing[];
  main: Listing;
  reviews: Review[];
  rating: { avg: number; count: number };
}

let cache: Promise<{ byTerritory: Map<string, Listing>; clerks: Clerk[]; clerkOf: (l: Listing) => Clerk }> | null = null;

async function fetchRest<T>(path: string): Promise<T[]> {
  const url = import.meta.env.PUBLIC_SUPABASE_URL ?? process.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY ?? process.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) {
    console.warn(`[listings] could not load ${path.split('?')[0]} from Supabase:`, res.status, await res.text());
    return [];
  }
  return res.json();
}

const fetchListings = () => fetchRest<Listing>(
  'listings?status=eq.live&select=id,territory_id,business_name,contact_name,email,phone,website,booking_url,pricing_url,price_from,turnaround_days,services,bio,accreditation_body,logo_url,pricing,service_area,samples,booking_mode,terms_url,photo_url,insurance_url,accreditation_url,google_url,google_place_id,starts_at,insurance_expiry,dbs_level,dbs_date');
// Approved reviews only; returns nothing until the reviews migration has been run.
const fetchReviews = () => fetchRest<Review>('public_reviews?select=*&order=created_at.desc');

// Local testing only: LISTINGS_FIXTURE=path/to/file.json ({ listings, reviews }) stands in for Supabase.
function fixture(): { listings: Listing[]; reviews: Review[] } | null {
  const f = process.env.LISTINGS_FIXTURE;
  if (!f) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

export function getListings() {
  cache ??= (async () => {
    const fx = fixture();
    const [rows, reviews] = fx ? [fx.listings, fx.reviews] : await Promise.all([fetchListings(), fetchReviews()]);
    const byTerritory = new Map(rows.map((l) => [l.territory_id, l]));
    // One clerk profile per business (grouped by email), covering every area they hold.
    const groups = new Map<string, Listing[]>();
    for (const l of rows) {
      const k = l.email.toLowerCase();
      groups.set(k, [...(groups.get(k) ?? []), l]);
    }
    const clerks: Clerk[] = [];
    const used = new Set<string>();
    const byEmail = new Map<string, Clerk>();
    for (const [email, ls] of groups) {
      let key = slugify(ls[0].business_name);
      if (used.has(key)) key = `${key}-${clerks.length + 1}`;
      used.add(key);
      const ids = new Set(ls.map((l) => l.id));
      const rs = reviews.filter((r) => ids.has(r.listing_id));
      const avg = rs.length ? Math.round((rs.reduce((a, r) => a + r.rating, 0) / rs.length) * 10) / 10 : 0;
      const c: Clerk = { key, url: `/clerks/${key}/`, name: ls[0].business_name, listings: ls, main: ls[0], reviews: rs, rating: { avg, count: rs.length } };
      clerks.push(c);
      byEmail.set(email, c);
    }
    return { byTerritory, clerks, clerkOf: (l: Listing) => byEmail.get(l.email.toLowerCase())! };
  })();
  return cache;
}

export const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;
