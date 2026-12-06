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
 * Call after one or more areas go back to "available". Stamps released_at, emails everyone on each
 * area's waiting list, and tells admin which areas came free, who was told, and how many prospects
 * there are to contact from Outlook (Admin → Free areas). Safe to call with areas that aren't free.
 */
export async function notifyWaitlist(site: string, territoryIds: string[], dry = false) {
  const ids = [...new Set(territoryIds.filter(Boolean))];
  if (!ids.length) return { sent: 0 };
  const db = supabaseAdmin();
  const { data: terrs } = await db.from('territories').select('id,name,status').in('id', ids);
  const freed = (terrs ?? []).filter((t) => t.status === 'available');
  if (!freed.length) return { sent: 0 };
  const fids = freed.map((t) => t.id);
  if (!dry) await db.from('territories').update({ released_at: new Date().toISOString() }).in('id', fids);
  const [{ data: rows }, { data: pros }] = await Promise.all([
    db.from('waitlist').select('id,territory_id,email,name').in('territory_id', fids),
    db.from('prospects').select('id,territory_ids').eq('status', 'active').overlaps('territory_ids', fids),
  ]);
  let sent = 0;
  const told: Record<string, string[]> = {};
  for (const w of rows ?? []) {
    const area = freed.find((t) => t.id === w.territory_id)!.name as string;
    const r = dry ? null : await sendEmail({ to: w.email, ...reopenedMail(site, { name: w.name, area, id: w.territory_id }) }).catch(() => null);
    if (r && 'ok' in r && r.ok) {
      sent++;
      (told[w.territory_id] ??= []).push(w.email);
      await db.from('waitlist').update({ notified_at: new Date().toISOString() }).eq('id', w.id);
    }
  }
  const to = dry ? [] : await adminNotify('claim');
  if (to.length) await sendEmail({ to, subject: `Area free: ${freed.map((t) => t.name).join(', ')}`,
    html: freed.map((t) => {
      const e = told[t.id] ?? [];
      const n = (pros ?? []).filter((x) => (x.territory_ids as string[]).includes(t.id)).length;
      return p(`<b>${esc(t.name)}</b> is free to claim.`) +
        p(e.length ? `Emailed ${e.length} on its waiting list: ${esc(e.join(', '))}.` : 'Nobody was on its waiting list.') +
        p(n ? `${n} clerk prospect${n > 1 ? 's' : ''} nearby to email from Outlook: <a href="${site}/admin/?area=${encodeURIComponent(t.id)}#free">open the list</a>.` : 'No clerk prospects nearby.');
    }).join('<hr style="border:0;border-top:1px solid #eee;margin:16px 0">') });
  return { sent };
}
