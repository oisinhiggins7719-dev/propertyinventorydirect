// Build-time data loader. Reads the CSVs in data/build once and shapes them for pages.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { renewalPrice } from './pricing';

/** Official names people don't use. Display only: slugs and URLs are built from the official name. */
const SHOWN_NAMES: [RegExp, string][] = [[/^Kingston upon Hull\b/, 'Hull']];
export const shownName = (n: string) => SHOWN_NAMES.reduce((s, [re, to]) => s.replace(re, to), n);

const DIR = path.resolve(process.cwd(), 'data/build');

function read<T = Record<string, string>>(file: string): T[] {
  return parse(fs.readFileSync(path.join(DIR, file)), { columns: true, skip_empty_lines: true }) as T[];
}

export const slugify = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export type TerritoryType = 'city or town' | 'metro district' | 'rural zone';

export interface Territory {
  id: string;
  name: string;
  type: TerritoryType;
  county: string;
  countySlug: string;
  region: string;
  council: string;
  districts: string[];
  households: number;
  privateRented: number;
  prsPct: number;
  lat: number;
  long: number;
  places: Place[];
  /** Yearly price after the free 12 months, in pounds. */
  price: number;
}

export interface Place {
  kind: 'town' | 'neighbourhood';
  code: string; // BUA code for towns, IPN place code for neighbourhoods, territory id for fallback pages
  name: string;
  slug: string;
  county: string;
  region: string;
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
  /** False for small neighbourhood pages kept out of Google (noindex, no sitemap); visitors still see them. */
  indexed: boolean;
}

export interface County {
  name: string;
  slug: string;
  region: string;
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
      name: shownName(r.territory),
      type: r.ttype as TerritoryType,
      county: r.county,
      countySlug: slugify(r.county),
      region: r.region,
      council: r.council,
      districts: r.districts.split(' ').filter(Boolean),
      households: num(r.households),
      privateRented: num(r.private_rented),
      prsPct: num(r.prs_pct),
      lat: num(r.lat),
      long: num(r.long),
      places: [],
      price: renewalPrice(num(r.private_rented)),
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
  function add(p: Omit<Place, 'slug' | 'url' | 'countySlug' | 'indexed'> & { indexed?: boolean }, fallback: string) {
    const countySlug = slugify(p.county);
    // A neighbourhood sharing a town's name in the same county (Harrow) would just duplicate it.
    if (p.kind === 'neighbourhood' && townNames.has(`${countySlug}/${slugify(p.name)}`)) return;
    if (p.kind === 'town') townNames.add(`${countySlug}/${slugify(p.name)}`);
    let slug = slugify(p.name);
    if (used.has(`${countySlug}/${slug}`)) slug = `${slug}-${slugify(fallback)}`;
    used.add(`${countySlug}/${slug}`);
    // Shown under the name people use (Hull, not Kingston upon Hull); the URL keeps the official name so indexed pages don't move.
    const place: Place = { ...p, name: shownName(p.name), indexed: p.indexed ?? true, slug, countySlug, url: `/property-inventory/${countySlug}/${slug}/` };
    places.push(place);
    territories.get(p.territoryId)?.places.push(place);
  }

  for (const r of townRows) {
    if (!territories.has(r.territory_id)) continue;
    const t = territories.get(r.territory_id)!;
    add({
      kind: 'town',
      code: r.bua,
      name: r.town,
      county: r.county || t.county,
      region: r.region || t.region,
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
      indexed: true,
    }, t.name);
  }
  for (const r of nbRows) {
    if (!territories.has(r.territory_id)) continue;
    const t = territories.get(r.territory_id)!;
    add({
      kind: 'neighbourhood',
      code: r.place23cd,
      name: r.neighbourhood,
      county: t.county,
      region: t.region,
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
      indexed: r.indexed !== 'False',
    }, r.district_main);
  }

  // Territories with no town or neighbourhood page still need one landing page: use the territory itself.
  for (const t of territories.values()) {
    if (t.places.length === 0) {
      add({
        kind: 'town',
        code: t.id,
        name: t.name.replace(/^Rural /, ''),
        county: t.county,
        region: t.region,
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
  const getCounty = (name: string, region: string) => {
    const slug = slugify(name);
    let c = counties.get(slug);
    if (!c) {
      c = { name, slug, region, territories: [], places: [], privateRented: 0, households: 0 };
      counties.set(slug, c);
    }
    return c;
  };
  for (const p of places) {
    const t = territories.get(p.territoryId)!;
    const c = getCounty(p.county, p.region);
    c.places.push(p);
    if (!c.territories.includes(t)) c.territories.push(t);
    if (p.kind === 'town' || t.places.every((x) => x.kind === 'neighbourhood')) {
      c.privateRented += p.privateRented;
      c.households += p.households;
    }
  }
  // A ceremonial county can straddle regions (North Yorkshire takes in Middlesbrough), so use the region
  // where most of its homes are.
  for (const c of counties.values()) {
    const w = new Map<string, number>();
    for (const p of c.places) w.set(p.region, (w.get(p.region) ?? 0) + p.households);
    c.region = [...w.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? c.region;
  }
  for (const c of counties.values()) {
    c.places.sort((a, b) => a.name.localeCompare(b.name));
    c.territories.sort((a, b) => a.name.localeCompare(b.name));
  }
  for (const [k, c] of counties) if (c.places.length === 0) counties.delete(k);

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

export const REGION_ORDER = ['North East', 'North West', 'Yorkshire and The Humber', 'East Midlands', 'West Midlands',
  'East of England', 'London', 'South East', 'South West', 'Wales', 'Scotland', 'Northern Ireland'];

export function countiesByRegion() {
  const groups = new Map<string, County[]>();
  for (const c of loadData().counties) groups.set(c.region, [...(groups.get(c.region) ?? []), c]);
  return REGION_ORDER.filter((r) => groups.has(r)).map((r) => ({ region: r === 'Yorkshire and The Humber' ? 'Yorkshire' : r, counties: groups.get(r)! }));
}

/**
 * How landlords see a clerk area: by the places in it, never by its internal name
 * ("Putney, Roehampton and West Hill", not "Wandsworth West 1"). `first` leads if given;
 * the rest are the biggest rental markets. Postcode tags like "(SW15)" are dropped for prose.
 */
let KNOWN: Set<string> | null = null;
const normName = (n: string) => n.replace(/\s*\(.*?\)/g, '').toLowerCase().replace(/['\u2019]/g, '').replace(/\bst\.?\s/g, 'st ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
/** Names people actually use for places (from the postcode district list), written by scripts/03_neighbourhoods.py. */
function known() {
  if (!KNOWN) {
    const f = path.join(DIR, 'known_names.json');
    KNOWN = new Set(fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as string[]) : []);
  }
  return KNOWN;
}

/** Postcode districts as people say them: W1B, W1D, W1F... -> W1; SW1A, SW1Y -> SW1. */
export function compactDistricts(ds: string[]): string[] {
  const out: string[] = [];
  for (const d of ds) { const c = d.replace(/^([A-Z]{1,2}\d+)[A-Z]$/, '$1'); if (!out.includes(c)) out.push(c); }
  return out.sort((a, b) => a.replace(/\d+/, '').localeCompare(b.replace(/\d+/, '')) || parseInt(a.replace(/^\D+/, '')) - parseInt(b.replace(/^\D+/, '')));
}

/**
 * How landlords see a clerk area: by the places in it, never by its internal name
 * ("Putney, Roehampton and West Hill", not "Wandsworth West 1"). `first` leads if given; then names
 * people use (Mayfair before Bryanston), biggest rental markets first. Bracketed tags are dropped for prose.
 */
export function placesLabel(t: Territory, first?: Place, max = 3): string {
  const clean = (n: string) => n.replace(/\s*\([^)]*\)$/, '');
  const k = known();
  const rest = t.places.filter((p) => p.code !== first?.code)
    .sort((a, b) => Number(!k.has(normName(a.name))) - Number(!k.has(normName(b.name))) || b.privateRented - a.privateRented);
  const names = [...new Set([...(first ? [first] : []), ...rest].map((p) => clean(p.name)))];
  if (!names.length) return t.name;
  const shown = names.slice(0, max);
  const more = names.length > max;
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')}${more ? ', ' : ' and '}${shown.at(-1)}${more ? ' and nearby' : ''}`;
}
