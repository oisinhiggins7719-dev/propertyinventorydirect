import { supabaseAdmin, sendEmail, adminNotify, esc } from './server';
import { layout } from './emails';

const p = (s: string) => `<p style="margin:0 0 12px">${s}</p>`;

/** Email for someone on an area's waiting list when that area reopens. */
export function reopenedMail(site: string, o: { name?: string | null; area: string; id: string }) {
  return {
    subject: `${o.area} is open again on Property Inventory Direct`,
    html: layout({
      site, heading: `${esc(o.area)} is available`,
      body: p(`Hi${o.name ? ` ${esc(o.name)}` : ''},`) +
        p(`You asked us to let you know if <b>${esc(o.area)}</b> came free. It just has: the clerk who held it has stepped away, so the area is open to claim.`) +
        p('Every landlord and letting agent who searches for an inventory clerk in the area lands on its pages, and booking requests go straight to whoever holds it. No commission, and the first year is free.') +
        p("We've told everyone on the waiting list at the same time, and the first clerk to claim it gets it."),
      cta: { label: `Claim ${o.area}`, url: `${site}/claim/${o.id}/` },
      after: p('<span style="color:#5B6B7F;font-size:13px">You got this because you joined the waiting list for this area. Reply "remove" and we\'ll take you off it.</span>'),
    }),
  };
}

/**
 * Call after one or more areas go back to "available". Emails everyone waiting on each area,
 * marks them notified, and gives admin a heads-up. Safe to call with areas nobody is waiting on.
 */
export async function notifyWaitlist(site: string, territoryIds: string[], dry = false) {
  const ids = [...new Set(territoryIds.filter(Boolean))];
  if (!ids.length) return { sent: 0 };
  const db = supabaseAdmin();
  const [{ data: rows }, { data: terrs }] = await Promise.all([
    db.from('waitlist').select('id,territory_id,email,name').in('territory_id', ids),
    db.from('territories').select('id,name,status').in('id', ids),
  ]);
  if (!rows?.length) return { sent: 0 };
  const names = new Map((terrs ?? []).map((t) => [t.id, t.name as string]));
  const open = new Set((terrs ?? []).filter((t) => t.status === 'available').map((t) => t.id));
  let sent = 0;
  const told: Record<string, string[]> = {};
  for (const w of rows) {
    if (!open.has(w.territory_id)) continue;
    const area = names.get(w.territory_id) ?? w.territory_id;
    const r = dry ? null : await sendEmail({ to: w.email, ...reopenedMail(site, { name: w.name, area, id: w.territory_id }) }).catch(() => null);
    if (r && 'ok' in r && r.ok) {
      sent++;
      (told[area] ??= []).push(w.email);
      await db.from('waitlist').update({ notified_at: new Date().toISOString() }).eq('id', w.id);
    }
  }
  const to = sent ? await adminNotify('claim') : [];
  if (to.length) await sendEmail({ to, subject: `Waiting list told: ${Object.keys(told).join(', ')} reopened`,
    html: Object.entries(told).map(([a, e]) => p(`<b>${esc(a)}</b> is open again. Emailed ${e.length} on its waiting list: ${esc(e.join(', '))}.`)).join('') });
  return { sent };
}
