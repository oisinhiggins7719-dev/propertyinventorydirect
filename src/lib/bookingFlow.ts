// The booking conversation, run entirely by email. Each side has a private link (clerk_token / client_token)
// to a page where they accept, decline, suggest another date or send a message; every step emails the other side.
import { supabaseAdmin, sendEmail, esc } from './server';
import { layout } from './emails';

export type Role = 'clerk' | 'client';
export type Action = 'accept' | 'decline' | 'propose' | 'message' | 'report' | 'price' | 'price_accept' | 'price_reject' | 'cancel';

export const dateUk = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' });

/** Same subject and thread id on every email about one booking, so each side sees one conversation. */
export const subjClerk = (b: any) => `Booking request: ${b.service}, ${b.postcode || b.address} (${b.company || b.name})`;
export const subjClient = (b: any, l: any) => `Your booking request with ${l.business_name}: ${b.service}, ${b.postcode || b.address}`;
export const threadId = (b: any) => `booking-${b.id}`;

export const respondUrl = (site: string, token: string, act?: Action) => `${site}/booking/respond/?t=${token}${act ? `&do=${act}` : ''}`;

const btn = (label: string, url: string, colour = '#2d7dd2') =>
  `<a href="${url}" style="display:inline-block;background:${colour};color:#fff;padding:11px 18px;border-radius:999px;text-decoration:none;font-weight:700;margin:0 6px 8px 0">${label}</a>`;
const p = (s: string) => `<p style="margin:0 0 12px">${s}</p>`;
const quote = (s: string) => `<blockquote style="margin:0 0 14px;padding:12px 14px;background:#f3f7fb;border-radius:10px;white-space:pre-line">${esc(s)}</blockquote>`;

/** The buttons the clerk gets on a new or reopened booking. */
export const clerkButtons = (site: string, token: string) =>
  `<p style="margin:16px 0 8px">${btn('Accept', respondUrl(site, token, 'accept'), '#2e9e6b')}${btn('Suggest another date', respondUrl(site, token, 'propose'))}${btn('Propose a price change', respondUrl(site, token, 'price'), '#b7791f')}${btn('Decline', respondUrl(site, token, 'decline'), '#6b7785')}</p>
   <p style="margin:0 0 12px;font-size:14px;color:#6b7785">Or <a href="${respondUrl(site, token, 'message')}">send them a message</a>. Replying to this email reaches them directly too.</p>`;

export async function getByToken(token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const db = supabaseAdmin();
  const cols = '*, listings(id,user_id,business_name,contact_name,email,phone)';
  const { data: asClerk } = await db.from('bookings').select(cols).eq('clerk_token', token).maybeSingle();
  if (asClerk) return { booking: asClerk, role: 'clerk' as Role };
  const { data: asClient } = await db.from('bookings').select(cols).eq('client_token', token).maybeSingle();
  if (asClient) return { booking: asClient, role: 'client' as Role };
  return null;
}

/** Apply one step of the conversation and email the other side. Returns the new status. */
export async function respond(b: any, role: Role, action: Action, opts: { date?: string; time?: string; message?: string; price?: string; site: string; reportUrl?: string; reportPath?: string }) {
  const db = supabaseAdmin();
  const l = b.listings;
  const msg = (opts.message ?? '').trim().slice(0, 1500);
  const date = opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : '';
  const when = (d?: string | null) => (d ? dateUk(d) : 'the date requested');
  const what = `${b.service.toLowerCase()} at ${b.postcode || b.address}`;
  const thread = [...(b.thread ?? []), { from: role, action, date: date || null, message: msg || null, at: new Date().toISOString() }];
  const site = opts.site;
  const patch: Record<string, unknown> = { thread };

  if (role === 'clerk') {
    if (action === 'accept') {
      // The clerk confirms the visit date (defaults to the requested one) and, optionally, a time.
      const final = date || (b.status === 'proposed' && b.proposed_date ? b.proposed_date : b.key_date);
      const time = /^\d{2}:\d{2}$/.test(opts.time ?? '') ? opts.time! : '';
      Object.assign(patch, { status: 'confirmed', key_date: final, decided_at: new Date().toISOString(), clerk_note: msg || b.clerk_note,
        details: { ...(b.details ?? {}), visit_date: final, ...(time ? { visit_time: time } : {}) } });
      thread[thread.length - 1] = { ...thread[thread.length - 1], date: final || null, time: time || null };
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: "You're booked in",
          body: p(`Hi ${esc(b.name)},`) + p(`<b>${esc(l.business_name)}</b> has confirmed your ${esc(what)}${final ? ` for <b>${dateUk(final)}${time ? `, ${time}` : ''}</b>` : ''}.`) + (msg ? quote(msg) : '') +
            p(`Need to change anything? Reply to this email or call ${esc(l.phone)}.`) }) });
    } else if (action === 'price') {
      // A new price with a reason; the customer accepts or rejects it by email.
      const amount = Math.round(Number(String(opts.price ?? '').replace(/[£,\s]/g, '')) * 100) / 100;
      if (!(amount > 0 && amount < 100000)) throw new Error('Enter the new total price.');
      if (!msg) throw new Error('Say why the price is changing, so the customer understands.');
      const old = String(b.details?.estimate ?? '').match(/£\s*(\d+(?:\.\d+)?)/)?.[1];
      const was = old ? Number(old) : null;
      const diff = was != null ? amount - was : null;
      patch.details = { ...(b.details ?? {}), price_change: { amount, was, reason: msg, state: 'pending', at: new Date().toISOString() } };
      thread[thread.length - 1] = { ...thread[thread.length - 1], price: amount };
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: 'A change to your quote',
          body: p(`Hi ${esc(b.name)},`) + p(`<b>${esc(l.business_name)}</b> has proposed a new price for your ${esc(what)}: <b>£${amount.toFixed(2).replace(/\.00$/, '')}</b>${was != null ? ` (was £${String(was)}, ${diff! >= 0 ? 'up' : 'down'} £${Math.abs(diff!).toFixed(2).replace(/\.00$/, '')})` : ''}.`) +
            p('Their reason:') + quote(msg) +
            `<p style="margin:16px 0 8px">${btn('Accept the new price', respondUrl(site, b.client_token, 'price_accept'), '#2e9e6b')}${btn('Reject it', respondUrl(site, b.client_token, 'price_reject'), '#6b7785')}</p>` +
            p('If you reject it, your request stays open and you can message the clerk or cancel.') }) });
    } else if (action === 'cancel') {
      // The clerk calls off a booking that was already confirmed.
      Object.assign(patch, { status: 'cancelled', decided_at: new Date().toISOString(), clerk_note: msg || b.clerk_note });
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: 'Your booking has been cancelled',
          body: p(`Hi ${esc(b.name)},`) + p(`<b>${esc(l.business_name)}</b> has had to cancel your ${esc(what)}${b.key_date ? `, booked for <b>${dateUk(b.key_date)}</b>` : ''}.`) + (msg ? p('Their reason:') + quote(msg) : '') +
            p(`Reply to this email to talk it through with them, or find another clerk nearby on <a href="${site}/property-inventory/">Property Inventory Direct</a>.`) }) });
    } else if (action === 'decline') {
      Object.assign(patch, { status: 'declined', decided_at: new Date().toISOString(), clerk_note: msg || b.clerk_note });
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: "They can't take this one",
          body: p(`Hi ${esc(b.name)},`) + p(`Sorry, <b>${esc(l.business_name)}</b> isn't able to take your ${esc(what)}.`) + (msg ? quote(msg) : '') +
            p(`You can find another clerk nearby on <a href="${site}/property-inventory/">Property Inventory Direct</a>.`) }) });
    } else if (action === 'propose') {
      if (!date) throw new Error('Pick the date you can do.');
      Object.assign(patch, { status: 'proposed', proposed_date: date });
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: `Can you do ${dateUk(date)}?`,
          body: p(`Hi ${esc(b.name)},`) + p(`<b>${esc(l.business_name)}</b> can't make ${when(b.key_date)} for your ${esc(what)}, but can do <b>${dateUk(date)}</b>.`) + (msg ? quote(msg) : '') +
            `<p style="margin:16px 0 8px">${btn(`Yes, ${dateUk(date)} works`, respondUrl(site, b.client_token, 'accept'), '#2e9e6b')}${btn('Suggest another date', respondUrl(site, b.client_token, 'propose'))}</p>` +
            p(`<span style="font-size:14px;color:#6b7785">Or <a href="${respondUrl(site, b.client_token, 'message')}">send a message</a>, or reply to this email.</span>`) }) });
    } else if (action === 'report') {
      if (!opts.reportUrl && !opts.reportPath) throw new Error('Add the report link or upload the PDF first.');
      Object.assign(patch, { report_url: opts.reportUrl || b.report_url || null, report_path: opts.reportPath || b.report_path || null, report_sent_at: new Date().toISOString() });
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: 'Your report is ready',
          body: p(`Hi ${esc(b.name)},`) + p(`<b>${esc(l.business_name)}</b> has sent your ${esc(b.service.toLowerCase())} report for ${esc(b.postcode || b.address)}.`) + (msg ? quote(msg) : ''),
          cta: { label: 'View your report', url: respondUrl(site, b.client_token) } }) });
    } else {
      if (!msg) throw new Error('Write a message first.');
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
        html: layout({ site, heading: `${esc(l.business_name)} sent you a message`,
          body: p(`About your ${esc(what)}:`) + quote(msg) + `<p style="margin:16px 0 8px">${btn('Reply', respondUrl(site, b.client_token, 'message'))}</p>` }) });
    }
  } else {
    if (action === 'price_accept' || action === 'price_reject') {
      const pc = b.details?.price_change;
      if (!pc || pc.state !== 'pending') throw new Error('There is no price change waiting for your answer.');
      const ok = action === 'price_accept';
      const nice = (n: number) => `£${n.toFixed(2).replace(/\.00$/, '')}`;
      const details: any = { ...(b.details ?? {}), price_change: { ...pc, state: ok ? 'accepted' : 'rejected', answered: new Date().toISOString() } };
      if (ok) details.estimate = `${nice(pc.amount)} (agreed price change${pc.was != null ? ` from ${nice(pc.was)}, ${pc.amount - pc.was >= 0 ? '+' : '-'}${nice(Math.abs(pc.amount - pc.was))}` : ''}: ${pc.reason})`;
      patch.details = details;
      await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
        html: layout({ site, heading: ok ? `${esc(b.name)} accepted the new price` : `${esc(b.name)} rejected the new price`,
          body: p(ok ? `The new price of <b>${nice(pc.amount)}</b>${pc.was != null ? ` (${pc.amount - pc.was >= 0 ? '+' : '-'}${nice(Math.abs(pc.amount - pc.was))})` : ''} is agreed for the ${esc(what)}. The request is back with you to accept and set the date.`
            : `They'd rather not pay <b>${nice(pc.amount)}</b> for the ${esc(what)}. The request is still open: you can accept at the original price, message them, or decline.`) + (msg ? quote(msg) : '') + clerkButtons(site, b.clerk_token) }) });
    } else if (action === 'report') {
      throw new Error('Only the clerk can send the report.');
    } else if (action === 'accept') {
      if (b.status !== 'proposed' || !b.proposed_date) throw new Error('There is no new date to accept yet.');
      Object.assign(patch, { status: 'confirmed', key_date: b.proposed_date, decided_at: new Date().toISOString() });
      const html = (to: 'clerk' | 'client') => layout({ site, heading: to === 'clerk' ? `${esc(b.name)} accepted ${dateUk(b.proposed_date)}` : "You're booked in",
        body: p(to === 'clerk' ? `Your ${esc(what)} is confirmed for <b>${dateUk(b.proposed_date)}</b>.` : `Your ${esc(what)} with <b>${esc(l.business_name)}</b> is confirmed for <b>${dateUk(b.proposed_date)}</b>.`) + (msg ? quote(msg) : '') });
      await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b), html: html('clerk') });
      await sendEmail({ to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b), html: html('client') });
    } else if (action === 'propose') {
      if (!date) throw new Error('Pick a date that suits you.');
      Object.assign(patch, { status: 'requested', key_date: date, proposed_date: null });
      await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
        html: layout({ site, heading: `How about ${dateUk(date)}?`,
          body: p(`${esc(b.name)} would like your ${esc(what)} on <b>${dateUk(date)}</b> instead.`) + (msg ? quote(msg) : '') + clerkButtons(site, b.clerk_token) }) });
    } else if (action === 'decline') {
      Object.assign(patch, { status: 'cancelled', decided_at: new Date().toISOString() });
      await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
        html: layout({ site, heading: `${esc(b.name)} cancelled their request`, body: p(`Your ${esc(what)} request has been cancelled.`) + (msg ? quote(msg) : '') }) });
    } else {
      if (!msg) throw new Error('Write a message first.');
      await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
        html: layout({ site, heading: `${esc(b.name)} sent you a message`, body: p(`About the ${esc(what)}:`) + quote(msg) + clerkButtons(site, b.clerk_token) }) });
    }
  }
  await db.from('bookings').update(patch).eq('id', b.id);
  return (patch.status as string) ?? b.status;
}

/** Nudge clerks about booking requests left unanswered. One reminder per booking (details.reminded_at). */
export async function remindUnanswered(site: string, minHours = 24, dry = false) {
  const { clerkEmailOn } = await import('./server');
  if (!(await clerkEmailOn('request_reminder'))) return [] as string[];
  const db = supabaseAdmin();
  const cutoff = new Date(Date.now() - minHours * 36e5).toISOString();
  const { data } = await db.from('bookings').select('*, listings(id,business_name,contact_name,email)')
    .eq('status', 'requested').lt('created_at', cutoff).gt('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).limit(100);
  const done: string[] = [];
  for (const b of data ?? []) {
    if (b.details?.reminded_at || !b.listings?.email) continue;
    const l = b.listings;
    // Only remind while the job date is still ahead (or there isn't one).
    if (b.key_date && b.key_date < new Date().toISOString().slice(0, 10)) continue;
    done.push(`${l.business_name}: ${b.service}, ${b.postcode || b.address}`);
    if (dry) continue;
    const { data: claimed } = await db.from('bookings').update({ details: { ...(b.details ?? {}), reminded_at: new Date().toISOString() } })
      .eq('id', b.id).eq('status', 'requested').is('details->>reminded_at', null).select('id');
    if (!claimed?.length) continue;
    const rows = [['Job', b.service], ['Address', b.address || b.postcode], ['Customer', b.company ? `${b.company} (${b.name})` : b.name], ['Date asked for', b.key_date ? dateUk(b.key_date) : ''], ['Quote', b.details?.estimate ?? '']]
      .filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#5b6b7f;font-size:14px;vertical-align:top">${k}</td><td style="padding:4px 0;font-weight:700;color:#13294b">${esc(String(v))}</td></tr>`).join('');
    await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
      html: layout({ site, heading: 'This booking request is still waiting',
        body: p(`Hi ${esc(l.contact_name || l.business_name)},`) + p(`${esc(b.name)} asked to book you over a day ago and hasn't had an answer yet. A quick yes, no or another date keeps them with you rather than looking elsewhere.`) +
          `<table role="presentation" style="width:100%;margin:0 0 16px;padding:12px 14px;background:#eef5fc;border-radius:12px">${rows}</table>` + clerkButtons(site, b.clerk_token) }) });
  }
  return done;
}
