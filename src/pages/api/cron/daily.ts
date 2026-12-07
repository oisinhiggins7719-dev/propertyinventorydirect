import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, adminNotify, clerkEmailOn, esc, json, safe, env, userFrom, adminUserFrom, isAdmin, rebuildSite, rebuildTick, siteFrom, slugifyServer } from '../../../lib/server';
import { emails, dateLong } from '../../../lib/emails';
import { remindUnanswered } from '../../../lib/bookingFlow';
import { notifyWaitlist } from '../../../lib/waitlist';

export const prerender = false;

const DAY = 864e5;

type L = {
  id: string; user_id: string | null; email: string; contact_name: string; business_name: string; territory_id: string;
  starts_at: string; expires_at: string; keep_requested_at: string | null; insurance_expiry: string | null;
  application_id: string | null; logo_url: string | null; bio: string | null; booking_url: string | null; territories: { name: string; renewal_price: number | null } | null;
};

// Runs once a day (Vercel cron). Sends the clerk lifecycle emails and ends listings whose free year is over.
// Every email is logged per listing, so nothing is sent twice. ?dry=1 (admins only) reports without sending.
export const GET: APIRoute = safe(async ({ request, url }) => {
  const secret = env('CRON_SECRET');
  const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  // With CRON_SECRET set, Vercel sends it and we require it. Without one, accept Vercel's cron caller:
  // the job only ever does what's already due, and logs every email, so an extra run changes nothing.
  const viaCron = secret ? bearer === secret : /^vercel-cron\//.test(request.headers.get('user-agent') ?? '');
  const viaAdmin = !viaCron && !!(await adminUserFrom(request));
  if (!viaCron && !viaAdmin) return json({ ok: false, error: 'Not allowed.' }, 403);
  const dry = viaAdmin && url.searchParams.get('dry') !== '0';
  // Nothing goes to clerks until the site is launched (launch day also resets everyone's free year).
  if (env('PUBLIC_LAUNCHED') !== 'true' && !dry) return json({ ok: true, skipped: 'not launched yet' });

  const db = supabaseAdmin();
  const site = siteFrom(request);
  const now = Date.now();
  const report: Record<string, string[]> = {};
  const note = (k: string, s: string) => (report[k] ??= []).push(s);

  // Areas held for a claim that was never approved reopen once the hold lapses.
  const reopened: string[] = [];
  if (!dry) {
    const { data: lapsed } = await db.from('territories').update({ status: 'available', held_until: null, updated_at: new Date().toISOString() })
      .eq('status', 'pending').lt('held_until', new Date().toISOString()).select('id');
    reopened.push(...(lapsed ?? []).map((t) => t.id));
  }

  const { data } = await db.from('listings')
    .select('id,application_id,user_id,email,contact_name,business_name,territory_id,starts_at,expires_at,keep_requested_at,insurance_expiry,logo_url,bio,booking_url,photo_url,pricing,service_area,samples,territories(name,renewal_price)')
    .eq('status', 'live');
  const live = (data ?? []) as unknown as L[];
  const { data: logRows } = await db.from('email_log').select('listing_id,kind').in('listing_id', live.map((l) => l.id).concat(['00000000-0000-0000-0000-000000000000']));
  const sent = new Set((logRows ?? []).map((r) => `${r.listing_id}|${r.kind}`));
  const areaName = (l: L) => l.territories?.name ?? l.territory_id;

  // One clerk can hold several areas: group by email so they get one email, not one per area.
  const clerks = new Map<string, L[]>();
  for (const l of live) clerks.set(l.email.toLowerCase(), [...(clerks.get(l.email.toLowerCase()) ?? []), l]);

  async function send(kind: string, ls: L[], mail: { subject: string; html: string }, to?: string[]) {
    const todo = ls.filter((l) => !sent.has(`${l.id}|${kind}`));
    if (!todo.length) return false;
    if (!(await clerkEmailOn(kind))) { note(`${kind} (switched off)`, todo[0].business_name); return false; }
    note(kind, `${todo[0].business_name}: ${todo.map(areaName).join(', ')}`);
    if (dry) return true;
    const { data: logged, error } = await db.from('email_log')
      .upsert(todo.map((l) => ({ listing_id: l.id, kind, sent_to: l.email })), { onConflict: 'listing_id,kind', ignoreDuplicates: true })
      .select('id');
    if (error) { console.error('[cron log]', error); return false; }
    if (!logged?.length) return false;
    todo.forEach((l) => sent.add(`${l.id}|${kind}`));
    await sendEmail({ to: to ?? todo[0].email, ...mail });
    return true;
  }

  // Counts for the 11-month email.
  const since = live.length ? new Date(Math.min(...live.map((l) => Date.parse(l.starts_at)))).toISOString() : new Date().toISOString();
  const ids = live.map((l) => l.id);
  const count = async (table: string) => {
    const m = new Map<string, number>();
    if (!ids.length) return m;
    const { data: rows } = await db.from(table).select('listing_id,created_at').in('listing_id', ids).gte('created_at', since).limit(100000);
    for (const r of rows ?? []) m.set(r.listing_id, (m.get(r.listing_id) ?? 0) + 1);
    return m;
  };
  const [enq, clk] = await Promise.all([count('enquiries'), count('clicks')]);
  const { data: revRows } = ids.length ? await db.from('reviews').select('listing_id').in('listing_id', ids).eq('status', 'approved') : { data: [] };
  let changed = false;

  for (const ls of clerks.values()) {
    const first = ls[0];

    // Clerks carried over from InventoryClerkDirect: a welcome to the new site, once.
    // Instant claims also have no application, so anything already sent the claim welcome is not a moved-over listing.
    const migrated = ls.filter((l) => !l.application_id && !sent.has(`${l.id}|welcome`));
    if (migrated.length) await send('welcome_migrated', migrated, emails.welcomeMigrated({
      site, name: first.contact_name, email: first.email, areas: migrated.map(areaName),
      expires: dateLong(Math.min(...migrated.map((l) => Date.parse(l.expires_at)))), profile: `${site}/clerks/${slugifyServer(first.business_name)}/`,
    }));

    // Day 3 onwards (first month only): nudge to finish the listing.
    const fresh = ls.filter((l) => now - Date.parse(l.starts_at) > 3 * DAY && now - Date.parse(l.starts_at) < 30 * DAY);
    const f = first as any;
    const missing = [!f.photo_url && 'A headshot', !Object.keys(f.pricing?.services ?? {}).length && 'Your prices', !f.service_area && 'Where you work (base postcode and travel zones)',
      !(f.samples ?? []).length && 'A sample report', !f.logo_url && 'Your logo', !f.bio && 'A few lines about you'].filter(Boolean) as string[];
    if (fresh.length && missing.length >= 2) {
      await send('nudge', fresh, emails.nudge({ site, name: first.contact_name, missing, profile: `${site}/clerks/${slugifyServer(first.business_name)}/` }));
    }

    const open = ls.filter((l) => !l.keep_requested_at);
    // 11 months in (30 days before the end): how it's done, and the choice to keep it.
    const due30 = open.filter((l) => Date.parse(l.expires_at) - now <= 30 * DAY && Date.parse(l.expires_at) > now);
    if (due30.length) {
      const myIds = new Set(ls.map((l) => l.id));
      await send('year_review', due30, emails.yearReview({
        site, name: first.contact_name, expires: dateLong(Math.min(...due30.map((l) => Date.parse(l.expires_at)))),
        areas: due30.map((l) => ({ name: areaName(l), enquiries: enq.get(l.id) ?? 0, clicks: clk.get(l.id) ?? 0, price: l.territories?.renewal_price ?? null })),
        reviews: (revRows ?? []).filter((r) => myIds.has(r.listing_id)).length,
      }));
    }
    // A week before the end.
    const due7 = open.filter((l) => Date.parse(l.expires_at) - now <= 7 * DAY && Date.parse(l.expires_at) > now);
    if (due7.length) await send('final_reminder', due7, emails.finalReminder({ site, name: first.contact_name, areas: due7.map(areaName), expires: dateLong(Math.min(...due7.map((l) => Date.parse(l.expires_at)))) }));

    // Free year over, and they didn't ask to keep it: the listing ends and the area reopens.
    const over = open.filter((l) => Date.parse(l.expires_at) <= now);
    if (over.length) {
      if (await send('ended', over, emails.ended({ site, name: first.contact_name, areas: over.map(areaName) })) && !dry) {
        for (const l of over) {
          await db.from('listings').update({ status: 'expired' }).eq('id', l.id);
          await db.from('territories').update({ status: 'available', held_until: null, updated_at: new Date().toISOString() }).eq('id', l.territory_id);
          reopened.push(l.territory_id);
        }
        changed = true;
      }
    }
    // They asked to keep it but nothing's been set up yet: remind us, once.
    const kept = ls.filter((l) => l.keep_requested_at && Date.parse(l.expires_at) <= now);
    const to = await adminNotify('digest');
    if (kept.length && to.length) {
      await send('keep_overdue', kept, { subject: `Action needed: ${first.business_name}'s free year is over`,
        html: `<p><b>${esc(first.business_name)}</b> asked to keep ${esc(kept.map(areaName).join(', '))}, and their free year has ended. Their listing stays live until you set up the next year or end it.</p>` }, to);
    }

    // Insurance: a month's warning, then a note when it lapses. Keyed by date, so it repeats each year.
    const ins = first.insurance_expiry;
    const insYear = Number(String(ins ?? '').slice(0, 4)), thisYear = new Date().getFullYear();
    if (ins && (insYear < thisYear - 2 || insYear > thisYear + 5)) note('insurance date looks wrong (no email sent)', `${first.business_name}: ${ins}`);
    else if (ins) {
      const t = Date.parse(ins);
      if (t - now <= 30 * DAY && t > now) await send(`insurance_due_${ins}`, ls, emails.insurance({ site, name: first.contact_name, date: dateLong(ins), lapsed: false }));
      if (t <= now) await send(`insurance_lapsed_${ins}`, ls, emails.insurance({ site, name: first.contact_name, date: dateLong(ins), lapsed: true }));
    }
  }

  if (reopened.length) {
    const w = await notifyWaitlist(site, reopened);
    if (w.sent) note('waitlist', `${w.sent} waiting-list email${w.sent > 1 ? 's' : ''} for ${reopened.join(', ')}`);
  }
  if (changed) await rebuildSite('daily: ended listings');
  // Booking requests a clerk hasn't answered (20h so yesterday morning's requests are caught at 7am today).
  for (const r of await remindUnanswered(site, 20, dry)) note('request_reminder', r);
  if (!dry) await rebuildTick().catch(() => {}); // backup for the 10-minute tick
  // Open booking requests nobody has been matched to after 48 hours: one reminder to the admins per request.
  {
    const { data: stale } = await db.from('bookings').select('id,service,postcode,details,created_at').is('listing_id', null).eq('status', 'open')
      .lt('created_at', new Date(Date.now() - 48 * 36e5).toISOString()).limit(50);
    const due = (stale ?? []).filter((b: any) => !b.details?.admin_reminded);
    if (due.length) {
      note('open_request_reminder', due.map((b: any) => `${b.details?.area_name || b.postcode}: ${b.service}`).join('; '));
      const to = await adminNotify('open_request');
      if (!dry && to.length) {
        await sendEmail({ to, subject: `${due.length} open request${due.length > 1 ? 's' : ''} still waiting for a clerk`,
          html: `<p>These booking requests have waited more than 48 hours. Invite more clerks, assign them, or close them so the customer isn't left hanging:</p><ul>${due.map((b: any) => `<li><b>${esc(b.details?.area_name || b.postcode)}</b>: ${esc(b.service)} (${esc(b.postcode)}) · <a href="https://www.google.com/maps/search/${encodeURIComponent(`property inventory clerk ${b.details?.area_name || String(b.postcode).replace(/\s*\w{3}$/, '')}`)}">find clerks on Google Maps</a></li>`).join('')}</ul><p><a href="${site}/admin/#open">Open requests in admin</a></p>` });
        for (const b of due) await db.from('bookings').update({ details: { ...(b.details ?? {}), admin_reminded: new Date().toISOString() } }).eq('id', b.id);
      }
    }
  }
  return json({ ok: true, dry, report });
});
