import type { APIRoute } from 'astro';
import { supabaseAdmin, json } from '../../lib/server';
import { details } from '../../lib/google';

export const prerender = false;

// Live Google rating and latest reviews for a clerk's profile. Not stored: fetched from Google and
// cached at the edge for a week, which keeps Places API costs to pennies.
export const GET: APIRoute = async ({ url }) => {
  const id = url.searchParams.get('l') ?? '';
  const none = () => new Response(JSON.stringify({ ok: false }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, s-maxage=86400' } });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return none();
  try {
    const { data: l } = await supabaseAdmin().from('listings').select('google_place_id').eq('id', id).maybeSingle();
    if (!l?.google_place_id) return none();
    const d = await details(l.google_place_id);
    if (!d) return none();
    const body = {
      ok: true, rating: d.rating ?? null, count: d.userRatingCount ?? 0, url: d.googleMapsUri ?? null,
      reviews: (d.reviews ?? []).filter((r: any) => r.text?.text).slice(0, 3).map((r: any) => ({
        author: r.authorAttribution?.displayName ?? 'Google user', authorUrl: r.authorAttribution?.uri ?? null,
        photo: r.authorAttribution?.photoUri ?? null, rating: r.rating, text: r.text.text.slice(0, 600), when: r.relativePublishTimeDescription ?? '',
      })),
    };
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, s-maxage=604800, stale-while-revalidate=86400' } });
  } catch (e) {
    console.error('[google-reviews]', e);
    return json({ ok: false });
  }
};
