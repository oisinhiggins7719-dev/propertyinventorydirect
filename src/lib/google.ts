// Google Business Profile reviews via the Places API (New). Only used when GOOGLE_PLACES_API_KEY is set
// in Vercel; without it, profiles just link to the clerk's Google profile.
import { env } from './server';

const KEY = () => env('GOOGLE_PLACES_API_KEY');
export const googleEnabled = () => !!KEY();

/** Links we accept as a Google Business Profile. */
export const isGoogleLink = (u: string) =>
  /^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|share\.google|g\.co\/kgs|business\.google\.com|www\.google\.[a-z.]+\/search)/i.test(u);

/** Find the clerk's place: by the place id in the link if there is one, otherwise by name near their base. */
export async function findPlace(o: { url: string; name: string; near?: string }) {
  const key = KEY();
  if (!key) return null;
  const direct = o.url.match(/place_id[:=]([A-Za-z0-9_-]{20,})/)?.[1] ?? o.url.match(/!1s(ChIJ[A-Za-z0-9_-]+)/)?.[1];
  if (direct) {
    const d = await details(direct, 'id,displayName,formattedAddress');
    if (d?.id) return { id: d.id as string, label: `${d.displayName?.text ?? o.name}, ${d.formattedAddress ?? ''}` };
  }
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress' },
    body: JSON.stringify({ textQuery: [o.name, o.near].filter(Boolean).join(' '), regionCode: 'GB', pageSize: 1 }),
  });
  if (!res.ok) { console.error('[google search]', res.status, (await res.text()).slice(0, 200)); return null; }
  const p = (await res.json()).places?.[0];
  return p ? { id: p.id as string, label: `${p.displayName?.text ?? ''}, ${p.formattedAddress ?? ''}` } : null;
}

export async function details(id: string, fields = 'rating,userRatingCount,reviews,googleMapsUri,displayName') {
  const key = KEY();
  if (!key) return null;
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=en-GB`, {
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fields },
  });
  if (!res.ok) { console.error('[google details]', res.status, (await res.text()).slice(0, 200)); return null; }
  return res.json();
}
