import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

// A clerk posts (or clears) a public reply to a review of their own listing.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const { id, reply } = await request.json();
  const db = supabaseAdmin();
  const { data: r } = await db.from('reviews').select('id, listing_id, listings(user_id)').eq('id', id).maybeSingle();
  const owner = (r?.listings as unknown as { user_id: string } | null)?.user_id;
  if (!r || owner !== user.id) return json({ ok: false, error: 'Review not found.' }, 404);
  const text = typeof reply === 'string' ? reply.trim().slice(0, 1000) : '';
  await db.from('reviews').update({ clerk_reply: text || null }).eq('id', id);
  await rebuildSite(`review reply by ${user.email}`);
  return json({ ok: true });
});
