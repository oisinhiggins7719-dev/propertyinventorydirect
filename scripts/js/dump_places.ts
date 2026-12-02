// Dumps every page the site builds, so the Python content pipeline uses the exact same slugs.
import fs from 'node:fs';
import { loadData } from '../../src/lib/data';
const { places, territories } = loadData();
const tById = new Map(territories.map((t) => [t.id, t]));
const out = places.map((p) => {
  const t = tById.get(p.territoryId)!;
  return { key: `${p.countySlug}/${p.slug}`, kind: p.kind, code: p.code, name: p.name, county: p.county, region: p.region,
    territory: t.id, territoryName: t.name, ttype: t.type, council: t.council, tDistricts: t.districts,
    siblings: t.places.filter((x) => x !== p).map((x) => x.name), districts: p.districts, lat: p.lat, long: p.long,
    households: p.households, privateRented: p.privateRented, prsPct: p.prsPct, studentPct: p.studentPct, flatsPct: p.flatsPct, terracedPct: p.terracedPct };
});
fs.writeFileSync('data/build/pages.json', JSON.stringify(out));
console.log(out.length, 'pages');
