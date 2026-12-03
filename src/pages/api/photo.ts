import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

// Clerk headshot upload: stored in the public "logos" bucket, URL saved on all their listings.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const f = await request.formData();
  const file = f.get("photo");
  if (!(file instanceof File) || file.size === 0) return json({ ok: false, error: 'Choose a photo.' }, 400);
  if (file.size > 4 * 1024 * 1024) return json({ ok: false, error: 'Photos must be under 4 MB.' }, 400);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    return json({ ok: false, error: 'Photos must be PNG, JPG or WebP.' }, 400);
  }
  const ext = file.type.split('/')[1].replace('svg+xml', 'svg').replace('jpeg', 'jpg');
  const path = `${user.id}/photo-${Date.now()}.${ext}`;
  const db = supabaseAdmin();
  const up = await db.storage.from('logos').upload(path, file, { contentType: file.type, upsert: true });
  if (up.error) throw up.error;
  const url = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
  await db.from('listings').update({ photo_url: url }).eq('user_id', user.id);
  await rebuildSite(`photo changed by ${user.email}`);
  return json({ ok: true, url });
});
