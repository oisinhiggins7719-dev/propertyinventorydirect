import type { APIRoute } from 'astro';
import { supabaseAdmin, json, safe } from '../../lib/server';

export const prerender = false;
const KINDS = new Set(['phone', 'email', 'website', 'booking']);

// Logged with navigator.sendBeacon when a visitor taps a clerk's phone, email, website or booking link.
export const POST: APIRoute = safe(async ({ request }) => {
  try {
    const { listing, kind, place } = await request.json();
    if (typeof listing !== 'string' || !KINDS.has(kind)) return json({ ok: false }, 400);
    await supabaseAdmin().from('clicks').insert({ listing_id: listing, kind, place_url: String(place ?? '').slice(0, 200) });
  } catch (e) {
    console.error('[click]', e);
  }
  return json({ ok: true });
});
