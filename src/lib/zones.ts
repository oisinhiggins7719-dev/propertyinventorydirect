// Travel zones around a clerk's base: the standard area (no travel charge, the radius on their profile map)
// plus any paid rings further out. Shared by the dashboard, profile map and booking form.
export interface Zone { name: string; miles: number; fee: number }
type Area = { lat: number; lng: number; miles: number } | null | undefined;
type Pricing = { zones?: { miles: number; fee: number }[]; travel?: string } | null | undefined;

/** Pull rings out of a free-text travel note, e.g. "£25 is charged from 15-25 miles, and £50 from 25-40 miles". */
export function zonesFromText(text = ''): { miles: number; fee: number }[] {
  const out: { miles: number; fee: number }[] = [];
  const re = /£\s?(\d+(?:\.\d+)?)[^£]*?(\d+)\s*(?:-|–|to)\s*(\d+)\s*miles?/gi;
  for (const m of text.matchAll(re)) out.push({ fee: Number(m[1]), miles: Number(m[3]) });
  return out.sort((a, b) => a.miles - b.miles);
}

export function zonesFor(area: Area, pricing: Pricing): Zone[] {
  if (!area?.miles) return [];
  const extra = (pricing?.zones?.length ? pricing.zones : zonesFromText(pricing?.travel))
    .filter((z) => z.miles > area.miles).sort((a, b) => a.miles - b.miles);
  return [{ name: 'Standard area', miles: area.miles, fee: 0 }, ...extra.map((z, i) => ({ name: `Zone ${i + 1}`, miles: z.miles, fee: z.fee }))];
}

/** Straight-line distance in miles. */
export function milesBetween(a: [number, number], b: [number, number]) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

export const zoneAt = (zones: Zone[], miles: number) => zones.find((z) => miles <= z.miles) ?? null;

/** Ring colours, inner to outer. */
export const ZONE_COLOURS = ['#2d7dd2', '#f2a024', '#e2553b', '#8e44ad', '#6b7785'];
