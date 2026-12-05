// Browser-side Supabase client for clerk and admin logins (magic links).
import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(import.meta.env.PUBLIC_SUPABASE_URL, import.meta.env.PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

export async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** fetch() with the signed-in user's token attached. */
export async function api(path: string, init: RequestInit = {}) {
  const t = await token();
  const headers = new Headers(init.headers);
  if (t) headers.set('Authorization', `Bearer ${t}`);
  const res = await fetch(path, { ...init, headers });
  const body = await res.json().catch(() => ({ ok: false, error: 'Unexpected response.' }));
  return { status: res.status, ...body };
}

export const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A "Log out" button next to the "Logged in as" line on the dashboard and admin pages. */
export function addLogout(after: Element) {
  if (document.querySelector('[data-logout-top]')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.logoutTop = ''; b.textContent = 'Log out';
  b.className = 'logout-btn';
  b.addEventListener('click', async () => { try { localStorage.removeItem('pid-admin'); } catch {} await supabase.auth.signOut(); location.href = '/'; });
  after.insertAdjacentElement('afterend', b);
}
