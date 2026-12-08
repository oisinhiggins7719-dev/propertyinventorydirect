import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminNotify, esc, json, clean, isEmail, safe, siteFrom, looksLikeBot, BOT_ERROR } from '../../lib/server';
import { layout } from '../../lib/emails';

export const prerender = false;

// A clerk asks to be told if a taken area reopens.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (looksLikeBot(f)) return json({ ok: false, error: BOT_ERROR }, 400);
  const territory = clean(f.get('territory'), 120);
  const email = clean(f.get('email'), 200).toLowerCase();
  const name = clean(f.get('name'), 120);
  const business = clean(f.get('business'), 160);
  if (!isEmail(email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  if (!name) return json({ ok: false, error: 'Please add your name.' }, 400);
  const db = supabaseAdmin();
  const { data: t } = await db.from('territories').select('id,name,status').eq('id', territory).maybeSingle();
  if (!t) return json({ ok: false, error: 'Area not found.' }, 404);
  if (t.status === 'available') return json({ ok: false, error: 'Good news: this area is free right now, so you can claim it.', claim: `/claim/${t.id}/` }, 409);
  const { error } = await db.from('waitlist').upsert({ territory_id: t.id, email, name, business: business || null, source: 'site' }, { onConflict: 'territory_id,email' });
  if (error) return json({ ok: false, error: 'Could not save that. Please try again.' }, 500);
  const site = siteFrom(request);
  await sendEmail({ to: email, subject: `You're on the waiting list for ${t.name}`,
    html: layout({ site, heading: `You're on the list for ${esc(t.name)}`,
      body: `<p style="margin:0 0 12px">Hi ${esc(name)},</p><p style="margin:0 0 12px">${esc(t.name)} has a clerk at the moment. If it comes free, we'll email you straight away, along with everyone else on the list, and the first to claim it gets it.</p><p style="margin:0 0 12px">Want an area now? Plenty are still open.</p>`,
      cta: { label: 'See areas you can claim today', url: `${site}/for-clerks/#areas` } }) });
  const to = await adminNotify('claim');
  if (to.length) await sendEmail({ to, subject: `Waiting list: ${business || name} for ${t.name}`,
    html: `<p><b>${esc(business || name)}</b> (${esc(name)}, ${esc(email)}) joined the waiting list for <b>${esc(t.name)}</b>.</p>` });
  return json({ ok: true });
});
