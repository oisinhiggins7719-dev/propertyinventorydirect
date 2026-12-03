import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, sendEmail, adminEmail, esc, SITE } from '../../lib/server';

export const prerender = false;

// The clerk portal on the dashboard: the latest media post and the "What's new" list.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await userFrom(request))) return json({ ok: false, error: 'Please log in.' }, 401);
  const { data, error } = await supabaseAdmin().from('portal_posts')
    .select('id,kind,title,body,media_url,link_url,created_at').eq('published', true)
    .order('created_at', { ascending: false }).limit(40);
  if (error) return json({ ok: true, posts: [] });
  return json({ ok: true, posts: data });
});

// "Request a feature": saved, and emailed to admin.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user?.email) return json({ ok: false, error: 'Please log in.' }, 401);
  const { body } = await request.json();
  const text = typeof body === 'string' ? body.trim().slice(0, 2000) : '';
  if (text.length < 5) return json({ ok: false, error: 'Tell us a bit more about what you need.' }, 400);
  const db = supabaseAdmin();
  const { data: l } = await db.from('listings').select('business_name').ilike('email', user.email).limit(1).maybeSingle();
  await db.from('feature_requests').insert({ email: user.email, business_name: l?.business_name ?? null, body: text });
  const to = (adminEmail() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (to.length) await sendEmail({ to, replyTo: user.email, subject: `Feature request from ${l?.business_name ?? user.email}`,
    html: `<p><b>${esc(l?.business_name ?? '')}</b> (${esc(user.email)}) asked for:</p><blockquote>${esc(text).replace(/\n/g, '<br>')}</blockquote><p><a href="${SITE}/admin/#portal">Portal admin</a></p>` });
  return json({ ok: true });
});
