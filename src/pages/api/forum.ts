import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, isAdmin, moderators, json, safe, sendEmail, esc, siteFrom } from '../../lib/server';
import { layout } from '../../lib/emails';
import { FORUM_SECTIONS } from '../../lib/forum';

export const prerender = false;

// The clerk community. Anyone with a live listing (or an admin) can read and post. Names shown are business names.
async function member(request: Request) {
  const user = await userFrom(request);
  if (!user) return null;
  const owner = await isAdmin(user.email);
  // "admin" here means can moderate: real admins and community moderators.
  const admin = owner || (await moderators()).includes(String(user.email).toLowerCase());
  const { data: ls } = await supabaseAdmin().from('listings').select('business_name,email').eq('user_id', user.id).eq('status', 'live').limit(1);
  if (!ls?.length && !admin) return null;
  return { id: user.id, email: user.email!, admin, owner, name: ls?.[0]?.business_name ?? 'Property Inventory Direct' };
}
const txt = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export const GET: APIRoute = safe(async ({ request, url }) => {
  const m = await member(request);
  if (!m) return json({ ok: false, error: 'The community is for listed clerks. Log in with your listing to join in.' }, 403);
  const db = supabaseAdmin();
  const thread = url.searchParams.get('thread');
  if (thread) {
    const { data: t } = await db.from('forum_threads').select('*').eq('id', thread).maybeSingle();
    if (!t) return json({ ok: false, error: 'That thread has gone.' }, 404);
    const { data: posts } = await db.from('forum_posts').select('id,user_id,author,body,created_at').eq('thread_id', thread).order('created_at');
    return json({ ok: true, me: m.id, admin: m.admin, thread: t, posts: posts ?? [] });
  }
  const section = url.searchParams.get('section');
  const q = txt(url.searchParams.get('q'), 80);
  let query = db.from('forum_threads').select('id,section,title,author,user_id,cover,pinned,locked,replies,last_post_at,created_at').order('pinned', { ascending: false }).order('last_post_at', { ascending: false }).limit(100);
  if (section) query = query.eq('section', section);
  if (q) query = query.or(`title.ilike.%${q.replace(/[%,()]/g, ' ')}%,body.ilike.%${q.replace(/[%,()]/g, ' ')}%`);
  const { data: threads } = await query;
  // Counts per section for the overview.
  const { data: all } = await db.from('forum_threads').select('section,last_post_at').limit(5000);
  const counts = Object.fromEntries(FORUM_SECTIONS.map((s) => { const r = (all ?? []).filter((x) => x.section === s.id); return [s.id, { threads: r.length, latest: r.map((x) => x.last_post_at).sort().pop() ?? null }]; }));
  return json({ ok: true, me: m.id, admin: m.admin, owner: m.owner, threads: threads ?? [], counts });
});

export const POST: APIRoute = safe(async ({ request }) => {
  const m = await member(request);
  if (!m) return json({ ok: false, error: 'The community is for listed clerks.' }, 403);
  const b = await request.json();
  const db = supabaseAdmin();
  const now = new Date().toISOString();

  if (b.action === 'thread') {
    const sec = FORUM_SECTIONS.find((s) => s.id === b.section);
    if (!sec) return json({ ok: false, error: 'Pick a section.' }, 400);
    if ((sec as any).adminOnly && !m.owner) return json({ ok: false, error: 'Only Property Inventory Direct posts announcements.' }, 403);
    const title = txt(b.title, 140), body = txt(b.body, 6000);
    if (title.length < 4 || body.length < 4) return json({ ok: false, error: 'Add a title and a message.' }, 400);
    const cover = sec.id === 'cover' ? { date: /^\d{4}-\d{2}-\d{2}$/.test(b.cover?.date ?? '') ? b.cover.date : null, place: txt(b.cover?.place, 80), service: txt(b.cover?.service, 60), fee: txt(b.cover?.fee, 40), status: 'open' } : null;
    const { data, error } = await db.from('forum_threads').insert({ section: sec.id, title, body, user_id: m.id, author: m.name, cover, last_post_at: now }).select('id').single();
    if (error) throw error;
    return json({ ok: true, id: data.id });
  }

  const { data: t } = await db.from('forum_threads').select('*').eq('id', String(b.thread ?? '')).maybeSingle();
  if (!t) return json({ ok: false, error: 'That thread has gone.' }, 404);
  const mine = t.user_id === m.id;

  if (b.action === 'reply') {
    if (t.locked && !m.admin) return json({ ok: false, error: 'This thread is closed.' }, 400);
    const body = txt(b.body, 6000);
    if (body.length < 2) return json({ ok: false, error: 'Write a reply first.' }, 400);
    await db.from('forum_posts').insert({ thread_id: t.id, user_id: m.id, author: m.name, body });
    await db.from('forum_threads').update({ replies: (t.replies ?? 0) + 1, last_post_at: now }).eq('id', t.id);
    // Let the person who started the thread know (not when they reply to themselves).
    if (!mine) {
      const { data: owner } = await db.auth.admin.getUserById(t.user_id);
      const to = owner?.user?.email;
      const site = siteFrom(request);
      if (to) await sendEmail({ to, subject: `New reply: ${t.title}`, html: layout({ site, heading: `${esc(m.name)} replied`, body: `<p style="margin:0 0 12px">On your post <b>${esc(t.title)}</b>:</p><blockquote style="margin:0 0 14px;padding:12px 14px;background:#f3f7fb;border-radius:10px;white-space:pre-line">${esc(body.slice(0, 800))}</blockquote>`, cta: { label: 'Open the community', url: `${site}/dashboard/#community` } }) });
    }
    return json({ ok: true });
  }
  if (b.action === 'covered' && (mine || m.admin) && t.cover) {
    await db.from('forum_threads').update({ cover: { ...t.cover, status: t.cover.status === 'covered' ? 'open' : 'covered' } }).eq('id', t.id);
    return json({ ok: true });
  }
  if (b.action === 'delete' && (mine || m.admin)) {
    await db.from('forum_threads').delete().eq('id', t.id);
    return json({ ok: true });
  }
  if (b.action === 'delete_post' && m.admin) {
    await db.from('forum_posts').delete().eq('id', String(b.post ?? '')).eq('thread_id', t.id);
    await db.from('forum_threads').update({ replies: Math.max(0, (t.replies ?? 1) - 1) }).eq('id', t.id);
    return json({ ok: true });
  }
  if ((b.action === 'pin' || b.action === 'lock') && m.admin) {
    await db.from('forum_threads').update(b.action === 'pin' ? { pinned: !t.pinned } : { locked: !t.locked }).eq('id', t.id);
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Not allowed.' }, 403);
});
