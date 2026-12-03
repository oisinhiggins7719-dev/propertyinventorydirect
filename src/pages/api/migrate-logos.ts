import type { APIRoute } from 'astro';
import { supabaseAdmin, json, safe, rebuildSite } from '../../lib/server';

export const prerender = false;

// One-off: copy logos still hosted on the old inventoryclerkdirect.co.uk site into our own "logos" bucket,
// so listings don't break when the old site closes. Only touches listings whose logo is on the old domain,
// so running it twice does nothing. Delete this file once it has run.
const OLD = 'https://inventoryclerkdirect.co.uk/';
export const POST: APIRoute = safe(async () => {
  const db = supabaseAdmin();
  const { data: rows, error } = await db.from('listings').select('id, logo_url').like('logo_url', `${OLD}%`);
  if (error) throw error;
  const copied: Record<string, string> = {};
  const done: string[] = [];
  for (const r of rows ?? []) {
    const src = r.logo_url as string;
    if (!copied[src]) {
      const res = await fetch(src);
      if (!res.ok) return json({ ok: false, error: `fetch ${res.status} ${src}` }, 502);
      const type = res.headers.get('content-type') ?? 'image/jpeg';
      const ext = src.split('.').pop()!.toLowerCase().replace('jpeg', 'jpg');
      const path = `migrated/${src.split('/').pop()!.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.[^.]+$/, '')}.${ext}`;
      const up = await db.storage.from('logos').upload(path, await res.arrayBuffer(), { contentType: type, upsert: true });
      if (up.error) throw up.error;
      copied[src] = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
    }
    await db.from('listings').update({ logo_url: copied[src] }).eq('id', r.id);
    done.push(r.id);
  }
  if (done.length) await rebuildSite('migrated logos off the old site');
  return json({ ok: true, listings: done.length, files: Object.values(copied) });
});
