// Build-time data loader. Reads the CSVs in data/build once and shapes them for pages.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

const DIR = path.resolve(process.cwd(), 'data/build');

function read<T = Record<string, string>>(file: string): T[] {
  return parse(fs.readFileSync(path.join(DIR, file)), { columns: true, skip_empty_lines: true }) as T[];
}

export const slugify = (s: string) =>
  s.toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export type TerritoryType = 'city or town' | 'metro district' | 'rural zone';

export interface Territory {
  id: string;
  name: string;
  type: TerritoryType;
  county: string;
  countySlug: string;
  council: string;
  districts: string[];
  households: number;
  privateRented: number;
  prsPct: number;
  lat: number;
  long: number;
  places: Place[];
}

export interface Place {
  kind: 'town' | 'neighbourhood';
  name: string;
  slug: string;
  county: string;
  countySlug: string;
  territoryId: string;
  households: number;
  privateRented: number;
  prsPct: number;
  studentPct: number;
  flatsPct: number;
  terracedPct: number;
  lat: number;
  long: number;
  districts: string[];
  url: string;
}

export interface County {
  name: string;
  slug: string;
  territories: Territory[];
  places: Place[];
  privateRented: number;
  households: number;
}

const num = (v: string | undefined) => (v === undefined || v === '' ? 0 : Number(v));

let cache: { territories: Territory[]; places: Place[]; counties: County[] } | null = null;

export function loadData() {
  if (cache) return cache;

  const terrRows = read('territories.csv');
  const tdRows = read('territory_districts.csv');
  const townRows = read('towns.csv');
  const nbRows = read('neighbourhoods.csv');

  const territories = new Map<string, Territory>();
  for (const r of terrRows) {
    territories.set(r.territory_id, {
      id: r.territory_id,
      name: r.territory,
      type: r.ttype as TerritoryType,
      county: r.county,
      countySlug: slugify(r.county),
      council: r.council,
      districts: r.districts.split(' ').filter(Boolean),
      households: num(r.households),
      privateRented: num(r.private_rented),
      prsPct: num(r.prs_pct),
      lat: num(r.lat),
      long: num(r.long),
      places: [],
    });
  }

  const districtsByTerritory = new Map<string, string[]>();
  for (const r of tdRows) {
    const list = districtsByTerritory.get(r.territory_id) ?? [];
    list.push(r.district);
    districtsByTerritory.set(r.territory_id, list);
  }

  const places: Place[] = [];
  const used = new Set<string>();
  const townNames = new Set<string>();
  function add(p: Omit<Place, 'slug' | 'url' | 'countySlug'>, fallback: string) {
    const countySlug = slugify(p.county);
    // A neighbourhood sharing a town's name in the same county (Harrow) would just duplicate it.
    if (p.kind === 'neighbourhood' && townNames.has(`${countySlug}/${slugify(p.name)}`)) return;
    if (p.kind === 'town') townNames.add(`${countySlug}/${slugify(p.name)}`);
    let slug = slugify(p.name);
    if (used.has(`${countySlug}/${slug}`)) slug = `${slug}-${slugify(fallback)}`;
    used.add(`${countySlug}/${slug}`);
    const place: Place = { ...p, slug, countySlug, url: `/property-inventory/${countySlug}/${slug}/` };
    places.push(place);
    territories.get(p.territoryId)?.places.push(place);
  }

  for (const r of townRows) {
    if (!territories.has(r.territory_id)) continue;
    const t = territories.get(r.territory_id)!;
    add({
      kind: 'town',
      name: r.town,
      county: t.county,
      territoryId: r.territory_id,
      households: num(r.households),
      privateRented: num(r.private_rented),
      prsPct: num(r.prs_pct),
      studentPct: num(r.student_pct),
      flatsPct: num(r.flats_pct),
      terracedPct: num(r.terraced_pct),
      lat: num(r.lat),
      long: num(r.long),
      districts: [],
    }, t.name);
  }
  for (const r of nbRows) {
    if (!territories.has(r.territory_id)) continue;
    const t = territories.get(r.territory_id)!;
    add({
      kind: 'neighbourhood',
      name: r.neighbourhood,
      county: t.county,
      territoryId: r.territory_id,
      households: num(r.households),
      privateRented: num(r.private_rented),
      prsPct: num(r.prs_pct),
      studentPct: num(r.student_pct),
      flatsPct: num(r.flats_pct),
      terracedPct: num(r.terraced_pct),
      lat: num(r.lat),
      long: num(r.long),
      districts: r.districts.split(' ').filter(Boolean),
    }, r.district_main);
  }

  // Territories with no town or neighbourhood page still need one landing page: use the territory itself.
  for (const t of territories.values()) {
    if (t.places.length === 0) {
      add({
        kind: 'town',
        name: t.name.replace(/^Rural /, ''),
        county: t.county,
        territoryId: t.id,
        households: t.households,
        privateRented: t.privateRented,
        prsPct: t.prsPct,
        studentPct: 0,
        flatsPct: 0,
        terracedPct: 0,
        lat: t.lat,
        long: t.long,
        districts: t.districts,
      }, t.id);
    }
    t.places.sort((a, b) => b.privateRented - a.privateRented);
  }

  const counties = new Map<string, County>();
  for (const t of territories.values()) {
    const c = counties.get(t.countySlug) ?? {
      name: t.county, slug: t.countySlug, territories: [], places: [], privateRented: 0, households: 0,
    };
    c.territories.push(t);
    c.places.push(...t.places);
    c.privateRented += t.privateRented;
    c.households += t.households;
    counties.set(t.countySlug, c);
  }
  for (const c of counties.values()) {
    c.places.sort((a, b) => a.name.localeCompare(b.name));
    c.territories.sort((a, b) => a.name.localeCompare(b.name));
  }

  cache = {
    territories: [...territories.values()],
    places,
    counties: [...counties.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
  return cache;
}

export function territoryOf(place: Place) {
  return loadData().territories.find((t) => t.id === place.territoryId)!;
}

export function distanceKm(a: { lat: number; long: number }, b: { lat: number; long: number }) {
  const rad = Math.PI / 180;
  const x = (b.long - a.long) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return 6371 * Math.sqrt(x * x + y * y);
}

export function nearbyPlaces(place: Place, n = 6) {
  return loadData().places
    .filter((p) => p !== place && p.territoryId !== place.territoryId)
    .map((p) => ({ p, d: distanceKm(place, p) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n);
}

export const fmt = (n: number) => n.toLocaleString('en-GB');
