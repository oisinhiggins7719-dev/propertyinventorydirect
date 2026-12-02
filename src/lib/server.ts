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
export const adminEmail = () => env('ADMIN_EMAIL');

/** Send an email through Resend. Without a key it logs and carries on, so forms still work pre-email. */
export async function sendEmail(opts: { to: string | string[]; subject: string; html: string; replyTo?: string }) {
  const key = env('RESEND_API_KEY');
  if (!key) {
    console.log('[email skipped: no RESEND_API_KEY]', opts.subject, opts.to);
    return { skipped: true };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'Property Inventory Direct <hello@propertyinventorydirect.co.uk>',
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      reply_to: opts.replyTo,
    }),
  });
  if (!res.ok) console.error('[email failed]', res.status, await res.text());
  return { ok: res.ok };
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
