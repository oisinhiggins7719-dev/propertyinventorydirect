import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

// Clerk logo upload: stored in the public "logos" bucket, URL saved on all their listings.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const f = await request.formData();
  const file = f.get('logo');
  if (!(file instanceof File) || file.size === 0) return json({ ok: false, error: 'Choose an image.' }, 400);
  if (file.size > 2 * 1024 * 1024) return json({ ok: false, error: 'Logos must be under 2 MB.' }, 400);
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
    return json({ ok: false, error: 'Logos must be PNG, JPG, WebP or SVG.' }, 400);
  }
  const ext = file.type.split('/')[1].replace('svg+xml', 'svg').replace('jpeg', 'jpg');
  const path = `${user.id}/logo-${Date.now()}.${ext}`;
  const db = supabaseAdmin();
  const up = await db.storage.from('logos').upload(path, file, { contentType: file.type, upsert: true });
  if (up.error) throw up.error;
  const url = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
  await db.from('listings').update({ logo_url: url }).eq('user_id', user.id);
  await rebuildSite(`logo changed by ${user.email}`);
  return json({ ok: true, url });
});
