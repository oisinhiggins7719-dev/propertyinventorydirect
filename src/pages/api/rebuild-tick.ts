import type { APIRoute } from 'astro';
import { json, safe, rebuildTick } from '../../lib/server';

export const prerender = false;

// Called every 10 minutes by a Supabase scheduled job (pg_cron). Fires a batched site rebuild if one is
// waiting and the gap has passed; otherwise does nothing, so it's harmless for anyone else to call.
const tick: APIRoute = safe(async () => json({ ok: true, ...(await rebuildTick()) }));
export const GET = tick;
export const POST = tick;
