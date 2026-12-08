// Server-only helpers for API routes. Never import from client code.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let admin: SupabaseClient | null = null;

// Read at runtime first (Vercel function env), falling back to build-time values.
export const env = (k: string): string | undefined =>
  (typeof process !== 'undefined' ? process.env[k] : undefined) ?? (import.meta.env as Record<string, string | undefined>)[k];

export function supabaseAdmin() {
  const url = env('PUBLIC_SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase is not configured (PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

export const SITE = 'https://propertyinventorydirect.co.uk';
// ADMIN_EMAILS (comma-separated) takes over from the older ADMIN_EMAIL when it's set.
export const adminEmail = () => env('ADMIN_EMAILS') || env('ADMIN_EMAIL');

/** Which emails the admin account gets. Every kind is on until switched off in Admin → Settings. */
export const NOTIFY_KINDS = {
  booking: 'Booking requests',
  open_request: 'Open booking requests (no clerk in the area yet)',
  enquiry: 'Enquiries routed to clerks',
  enquiry_unclaimed: 'Enquiries on unclaimed pages (no clerk to send them to)',
  claim: 'New clerk sign-ups and area claims',
  review: 'New reviews',
  request: 'Feature requests from clerks',
  keep: '"Keep my listing" and withdrawal requests',
  digest: 'Daily summary from the scheduled job',
} as const;
export type NotifyKind = keyof typeof NOTIFY_KINDS;
export async function adminNotify(kind: NotifyKind): Promise<string[]> {
  const to = (adminEmail() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return [];
  try {
    const { data } = await supabaseAdmin().from('admin_settings').select('value').eq('key', 'notify').maybeSingle();
    if ((data?.value as Record<string, boolean> | undefined)?.[kind] === false) return [];
  } catch { /* table missing: default on */ }
  return to;
}

/** Send an email through Brevo (or Resend if that key is set instead). Without a key it logs and carries on. */
/** Automated emails to clerks that admin can switch off (Admin → Settings). */
export const CLERK_EMAIL_KINDS = {
  request_reminder: 'Reminder when a booking request has had no answer for a day',
  nudge: 'Reminder to finish their profile (photo, prices, samples, insurance)',
  year_review: 'Year review 30 days before the free year ends',
  final_reminder: 'Final reminder 7 days before the free year ends',
  ended: 'Free year ended, listing taken down',
  insurance: 'Insurance due and lapsed reminders',
  keep_overdue: 'Admin alert: asked to keep but free year over',
} as const;

let mailCache: { at: number; v: { from_name?: string; reply_to?: string; clerk?: Record<string, boolean> } } | null = null;
/** Sender name, default reply-to address and clerk email switches, set in Admin → Settings. */
export async function mailSettings() {
  if (mailCache && Date.now() - mailCache.at < 60_000) return mailCache.v;
  let v: any = {};
  try {
    const { data } = await supabaseAdmin().from('admin_settings').select('key,value').in('key', ['mail', 'clerk_emails']);
    const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
    v = { ...(m.mail ?? {}), clerk: m.clerk_emails ?? {} };
  } catch { /* defaults */ }
  mailCache = { at: Date.now(), v };
  return v;
}
export async function clerkEmailOn(kind: string) {
  const k = kind.startsWith('insurance') ? 'insurance' : kind;
  return (await mailSettings()).clerk?.[k] !== false;
}

/** A plain-text copy of an HTML email: spam filters trust emails that have both. */
export function toText(html: string) {
  return html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<(br|\/p|\/h\d|\/tr|\/li|\/div|\/blockquote)[^>]*>/gi, '\n').replace(/<\/td>/gi, '  ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function sendEmail(opts: { to: string | string[]; subject: string; html: string; replyTo?: string; thread?: string }) {
  const to = Array.isArray(opts.to) ? opts.to : [opts.to];
  const ms = await mailSettings();
  const from = { name: ms.from_name || 'Property Inventory Direct', email: env('MAIL_FROM') ?? 'hello@propertyinventorydirect.co.uk' };
  if (!opts.replyTo && ms.reply_to) opts = { ...opts, replyTo: ms.reply_to };
  const brevo = env('BREVO_API_KEY');
  const resend = env('RESEND_API_KEY');
  let res: Response;
  if (brevo) {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevo, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: from, to: to.map((email) => ({ email })), subject: opts.subject, htmlContent: opts.html, textContent: toText(opts.html),
        ...(opts.replyTo ? { replyTo: { email: opts.replyTo } } : {}),
        // One booking, one thread: every email about it references the same id.
        ...(opts.thread ? { headers: { 'In-Reply-To': `<${opts.thread}@propertyinventorydirect.co.uk>`, References: `<${opts.thread}@propertyinventorydirect.co.uk>` } } : {}),
      }),
    });
  } else if (resend) {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resend}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${from.name} <${from.email}>`, to, subject: opts.subject, html: opts.html, reply_to: opts.replyTo }),
    });
  } else {
    console.log('[email skipped: no BREVO_API_KEY or RESEND_API_KEY]', opts.subject, to);
    return { skipped: true };
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('[email failed]', res.status, detail);
    return { ok: false, status: res.status, detail };
  }
  return { ok: true };
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const clean = (v: FormDataEntryValue | null, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
export const isUkPostcode = (s: string) => /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(s.trim());

/** Wrap a route so any crash returns a readable JSON error instead of a blank 500. */
export function safe(handler: (ctx: any) => Promise<Response>) {
  return async (ctx: any) => {
    try {
      return await handler(ctx);
    } catch (e) {
      console.error('[api error]', e);
      return json({ ok: false, error: 'Something went wrong. Please try again.', detail: String((e as Error)?.message ?? e) }, 500);
    }
  };
}

/** The signed-in user from the request's "Authorization: Bearer <token>" header, or null. */
export async function userFrom(request: Request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await supabaseAdmin().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

/** The signed-in admin, only if they've passed two-factor (authenticator code) this session; null otherwise. */
export async function adminUserFrom(request: Request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const user = await userFrom(request);
  if (!user || !token || !(await isAdmin(user.email))) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    return claims.aal === 'aal2' ? user : null;
  } catch { return null; }
}

/** Owner admins come from ADMIN_EMAILS in Vercel; extra admins are added in Admin → Settings (stored in admin_settings). */
export const ownerAdmins = () => (adminEmail() ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
let adminCache: { at: number; list: string[] } | null = null;
export async function extraAdmins(fresh = false): Promise<string[]> {
  if (!fresh && adminCache && Date.now() - adminCache.at < 30_000) return adminCache.list;
  let list: string[] = [];
  try {
    const { data } = await supabaseAdmin().from('admin_settings').select('value').eq('key', 'admins').maybeSingle();
    list = ((data?.value as { emails?: string[] } | null)?.emails ?? []).map((e) => e.toLowerCase());
  } catch { /* none */ }
  adminCache = { at: Date.now(), list };
  return list;
}
/** Community moderators (Admin → Settings): can pin, close and delete posts, but have no admin access. */
export async function moderators(): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin().from('admin_settings').select('value').eq('key', 'moderators').maybeSingle();
    return ((data?.value as { emails?: string[] } | null)?.emails ?? []).map((e) => e.toLowerCase());
  } catch { return []; }
}
export const isAdmin = async (email?: string | null) =>
  !!email && (ownerAdmins().includes(email.toLowerCase()) || (await extraAdmins()).includes(email.toLowerCase()));

/** Rebuild the static site so listing changes show on town pages (Vercel deploy hook). */
// The site's pages are static, so listing changes need a rebuild (about 5 to 8 minutes for ~3,800 pages).
// Rebuilds are batched: the first change triggers one straight away; changes in the next 40 minutes wait and
// share a single rebuild, fired by /api/rebuild-tick (called every 10 minutes by a Supabase scheduled job).
// So any change is live within the hour, and a busy launch day can't queue dozens of rebuilds.
const REBUILD_GAP = 40 * 60 * 1000;
async function fireRebuild(reason: string) {
  const hook = env('VERCEL_DEPLOY_HOOK');
  if (!hook) return console.log('[rebuild skipped: no VERCEL_DEPLOY_HOOK]', reason);
  const res = await fetch(hook, { method: 'POST' });
  console.log('[rebuild]', reason, res.status);
}
async function rebuildState() {
  const { data } = await supabaseAdmin().from('admin_settings').select('value').eq('key', 'rebuild').maybeSingle();
  return (data?.value ?? {}) as { last_at?: string; pending?: boolean; reasons?: string[] };
}
const saveRebuild = (value: object) => supabaseAdmin().from('admin_settings').upsert({ key: 'rebuild', value, updated_at: new Date().toISOString() });

export async function rebuildSite(reason: string) {
  try {
    const v = await rebuildState();
    if (Date.now() - (Date.parse(v.last_at ?? '') || 0) < REBUILD_GAP) {
      await saveRebuild({ ...v, pending: true, reasons: [...(v.reasons ?? []), reason].slice(-30) });
      return console.log('[rebuild queued]', reason);
    }
    await saveRebuild({ last_at: new Date().toISOString(), pending: false, reasons: [] });
    await fireRebuild(reason);
  } catch (e) {
    console.error('[rebuild state]', e);
    await fireRebuild(reason); // if the batching can't be read, rebuild anyway rather than lose the change
  }
}

/** Fire the waiting rebuild once the gap has passed. Safe to call any time: does nothing if nothing is waiting. */
export async function rebuildTick() {
  const v = await rebuildState();
  if (!v.pending || Date.now() - (Date.parse(v.last_at ?? '') || 0) < REBUILD_GAP) return { fired: false, pending: !!v.pending };
  await saveRebuild({ last_at: new Date().toISOString(), pending: false, reasons: [] });
  await fireRebuild(`batched: ${(v.reasons ?? []).join('; ').slice(0, 300)}`);
  return { fired: true, pending: false };
}

export const slugifyServer = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The site address to put in emails: the real domain once launched, otherwise wherever the request came in (vercel.app). */
export function siteFrom(request: Request) {
  if (env('PUBLIC_LAUNCHED') === 'true') return SITE;
  try {
    const o = new URL(request.url).origin;
    return /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(o) || o === SITE ? o : SITE;
  } catch {
    return SITE;
  }
}


/** Bot check for public forms. Browsers and password managers sometimes fill the hidden field, so it only counts
 *  when the form also went off within 4 seconds of the page loading (people with autofill still take longer). */
export function looksLikeBot(f: FormData): boolean {
  if (!String(f.get('hp_zx') ?? '').trim()) return false;
  const t0 = Number(f.get('t0'));
  return !t0 || Date.now() - t0 < 4000;
}
export const BOT_ERROR = 'Sorry, that didn\'t go through. Please wait a few seconds and press send again.';
