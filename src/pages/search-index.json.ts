import { loadData } from '../lib/data';

// Compact index for the homepage search: places by name, plus postcode districts by territory.
export function GET() {
  const { places, territories } = loadData();
  const p = places.map((x) => [x.name, x.county, x.url]);
  const d: Record<string, string> = {};
  for (const t of territories) {
    const main = t.places[0];
    if (!main) continue;
    for (const pc of t.districts) d[pc] = main.url;
  }
  return new Response(JSON.stringify({ p, d }), { headers: { 'Content-Type': 'application/json' } });
}
