// Live clerk listings, read from Supabase at build time (anon key; RLS allows reading live listings only).
// Without Supabase settings the site still builds, with every area shown as available.
import { slugify } from './data';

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
  turnaround_hours: number | null;
  services: string[];
  bio: string | null;
  accreditation_body: string | null;
  logo_url: string | null;
}

export interface Clerk {
  key: string;
  url: string;
  name: string;
  listings: Listing[];
  main: Listing;
}

let cache: Promise<{ byTerritory: Map<string, Listing>; clerks: Clerk[]; clerkOf: (l: Listing) => Clerk }> | null = null;

async function fetchListings(): Promise<Listing[]> {
  const url = import.meta.env.PUBLIC_SUPABASE_URL ?? process.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY ?? process.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  const cols = 'id,territory_id,business_name,contact_name,email,phone,website,booking_url,pricing_url,price_from,turnaround_hours,services,bio,accreditation_body,logo_url';
  const res = await fetch(`${url}/rest/v1/listings?status=eq.live&select=${cols}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.warn('[listings] could not load from Supabase:', res.status, await res.text());
    return [];
  }
  return res.json();
}

export function getListings() {
  cache ??= (async () => {
    const rows = await fetchListings();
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
      const c: Clerk = { key, url: `/clerks/${key}/`, name: ls[0].business_name, listings: ls, main: ls[0] };
      clerks.push(c);
      byEmail.set(email, c);
    }
    return { byTerritory, clerks, clerkOf: (l: Listing) => byEmail.get(l.email.toLowerCase())! };
  })();
  return cache;
}

export const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;
