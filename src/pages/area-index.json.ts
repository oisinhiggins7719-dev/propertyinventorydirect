import { loadData } from '../lib/data';
import { getListings } from '../lib/listings';

// Postcode district -> [area id, area name, county, main town page, clerk business name or null].
// Used by the "Book an inventory clerk" form to route people to a clerk who already covers their area.
export async function GET() {
  const { territories } = loadData();
  const { byTerritory } = await getListings();
  const d: Record<string, [string, string, string, string, string | null]> = {};
  for (const t of territories) {
    const main = t.places[0];
    if (!main) continue;
    const clerk = byTerritory.get(t.id)?.business_name ?? null;
    for (const pc of t.districts) d[pc] = [t.id, t.name, t.county, main.url, clerk];
  }
  return new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } });
}
