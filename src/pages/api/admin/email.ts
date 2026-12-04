import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe, sendEmail, esc, siteFrom } from '../../../lib/server';
import { layout } from '../../../lib/emails';

export const prerender = false;

// Email clerks from admin. The admin page does the filtering and sends the chosen addresses;
// we only send to addresses that belong to a listing. {first_name} and {business} are filled in per person.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await adminUserFrom(request);
  if (!user || !(await isAdmin(user.email))) return json({ ok: false, error: 'Admins only.' }, 403);
  const b = await request.json();
  const subject = typeof b.subject === 'string' ? b.subject.trim().slice(0, 150) : '';
  const body = typeof b.body === 'string' ? b.body.trim().slice(0, 8000) : '';
  if (!subject || !body) return json({ ok: false, error: 'Add a subject and a message.' }, 400);
  const cta = b.cta_url && /^https?:\/\//.test(b.cta_url) ? { label: String(b.cta_label || 'Open your dashboard').slice(0, 60), url: String(b.cta_url).slice(0, 500) } : undefined;
  const site = siteFrom(request);
  const db = supabaseAdmin();

  let people: { email: string; contact_name: string | null; business_name: string | null; id?: string }[];
  if (b.test) people = [{ email: user.email!, contact_name: 'Test', business_name: 'Your Business' }];
  else {
    const wanted = new Set((Array.isArray(b.to) ? b.to : []).map((e: unknown) => String(e).toLowerCase()));
    if (!wanted.size) return json({ ok: false, error: 'Nobody selected.' }, 400);
    const { data } = await db.from('listings').select('id,email,contact_name,business_name').in('status', ['live', 'expired', 'withdrawn']);
    const seen = new Set<string>();
    people = (data ?? []).filter((l) => { const e = l.email.toLowerCase(); if (!wanted.has(e) || seen.has(e)) return false; seen.add(e); return true; });
  }

  const fill = (s: string, p: (typeof people)[number]) =>
    s.replaceAll('{first_name}', (p.contact_name ?? '').split(' ')[0] || 'there').replaceAll('{business}', p.business_name ?? 'your business');
  const html = (p: (typeof people)[number]) => layout({
    site, heading: esc(fill(subject, p)), cta,
    body: esc(fill(body, p)).split(/\n{2,}/).map((para) => `<p style="margin:0 0 12px">${para.replace(/\n/g, '<br>')}</p>`).join(''),
  });

  let sent = 0, failed = 0;
  for (let i = 0; i < people.length; i += 15) {
    const res = await Promise.all(people.slice(i, i + 15).map((p) => sendEmail({ to: p.email, subject: fill(subject, p), html: html(p) })));
    for (const r of res) (r as any).ok === false ? failed++ : sent++;
  }
  if (!b.test) await db.from('broadcasts').insert({ subject, body, filter: String(b.filter ?? '').slice(0, 300), recipients: sent });
  return json({ ok: true, sent, failed });
});
