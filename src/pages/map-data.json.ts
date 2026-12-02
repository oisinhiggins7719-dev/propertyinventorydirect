import { loadData } from '../lib/data';
import { getListings } from '../lib/listings';

// One marker per clerk area. "clerk" is filled in once listings are live.
export async function GET() {
  const { territories } = loadData();
  const { byTerritory, clerkOf } = await getListings();
  const out = territories.map((t) => ({
    n: t.name,
    c: t.county,
    la: +t.lat.toFixed(4),
    lo: +t.long.toFixed(4),
    r: t.privateRented,
    u: t.places[0]?.url ?? '',
    k: `/claim/${t.id}/`,
    p: t.places.slice(0, 6).map((p) => [p.name, p.url]),
    m: Math.max(0, t.places.length - 6),
    clerk: (() => { const l = byTerritory.get(t.id); return l ? { name: l.business_name, phone: l.phone, url: clerkOf(l).url } : null; })(),
  }));
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
}
