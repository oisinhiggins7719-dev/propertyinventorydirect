// Every email a clerk gets, in one place, in one branded layout. Server-only.
import { supabaseAdmin, esc } from './server';

const BLUE = '#2d7dd2';
const NAVY = '#14324f';

export const dateLong = (d: string | number | Date) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });

/** Wraps an email body in the site's header, footer and button style. */
export function layout(o: { heading: string; body: string; cta?: { label: string; url: string }; after?: string; site: string }) {
  return `<!doctype html><html><body style="margin:0;background:#eef3f8;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1f2d3d">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f8;padding:24px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden">
    <tr><td style="background:${NAVY};padding:18px 28px;color:#fff;font-weight:700;font-size:17px">Property Inventory Direct</td></tr>
    <tr><td style="padding:28px 28px 8px;font-size:16px;line-height:1.55">
      <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:${NAVY}">${o.heading}</h1>
      ${o.body}
      ${o.cta ? `<p style="margin:24px 0"><a href="${o.cta.url}" style="display:inline-block;background:${BLUE};color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:700">${o.cta.label}</a></p>` : ''}
      ${o.after ?? ''}
    </td></tr>
    <tr><td style="padding:18px 28px 26px;font-size:13px;color:#6b7785;border-top:1px solid #e6ebf1">
      Property Inventory Direct · Independent inventory clerks, booked direct<br>
      <a href="${o.site}/dashboard/" style="color:#6b7785">Your dashboard</a> · <a href="${o.site}/clerk-terms/" style="color:#6b7785">Clerk terms</a> · Reply to this email to reach us
    </td></tr>
  </table></td></tr></table></body></html>`;
}

const p = (s: string) => `<p style="margin:0 0 12px">${s}</p>`;
const ul = (items: string[]) => `<ul style="margin:0 0 12px;padding-left:20px">${items.map((i) => `<li style="margin:0 0 6px">${i}</li>`).join('')}</ul>`;

/** Make sure a login account exists for this email. Returns the user id. */
export async function ensureUser(email: string): Promise<string | null> {
  const db = supabaseAdmin();
  const made = await db.auth.admin.createUser({ email, email_confirm: true });
  if (made.data.user) return made.data.user.id;
  // Already registered: find them.
  for (let page = 1; page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    const hit = data?.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit.id;
    if (!data || data.users.length < 200) break;
  }
  return null;
}

/** A one-click login link to the dashboard (valid for as long as Supabase's magic links last, an hour by default). */
export async function loginLink(email: string, site: string): Promise<string> {
  const { data, error } = await supabaseAdmin().auth.admin.generateLink({
    type: 'magiclink', email, options: { redirectTo: `${site}/dashboard/` },
  });
  if (error || !data?.properties?.action_link) return `${site}/login/?email=${encodeURIComponent(email)}`;
  return data.properties.action_link;
}

const fallback = (site: string, email: string) =>
  `<p style="margin:0 0 12px;font-size:14px;color:#6b7785">Link expired? Log in any time at <a href="${site}/login/?email=${encodeURIComponent(email)}">${site.replace(/^https?:\/\//, '')}/login</a>. There's no password: we email you a fresh link.</p>`;

export const emails = {
  claimReceived: (o: { site: string; name: string; area: string; email: string; link: string }) => ({
    subject: `Your account is ready, and ${o.area} is held for you`,
    html: layout({
      site: o.site, heading: `${esc(o.area)} is held for you`,
      body: p(`Hi ${esc(o.name)},`) +
        p(`Thanks for claiming <b>${esc(o.area)}</b>. Your clerk account is set up, and nobody else can claim the area while we check your documents. That usually takes two working days.`) +
        p('What happens next:') +
        ul(['We read your sample report and check your insurance.', "If anything's missing we'll email you, and keep holding the area.", "Once approved, your listing goes live on every town page in the area and your 12 free months start."]) +
        p('You can log in now to see where your claim is up to.'),
      cta: { label: 'Open my dashboard', url: o.link }, after: fallback(o.site, o.email),
    }),
  }),

  welcome: (o: { site: string; name: string; area: string; email: string; link: string; profile: string; expires: string }) => ({
    subject: `Welcome to Property Inventory Direct: ${o.area} is yours`,
    html: layout({
      site: o.site, heading: `${esc(o.area)} is yours`,
      body: p(`Hi ${esc(o.name)},`) +
        p(`Your listing goes live on every town and neighbourhood page in <b>${esc(o.area)}</b>, and on the map, within the hour. It's free until <b>${o.expires}</b>. We don't hold any card or bank details, and nothing renews on its own.`) +
        p('<b>Four things worth doing this week:</b>') +
        ul([
          'Upload your insurance certificate and a sample report or two. We don\'t vet clerks, so landlords and agents judge you on what your profile shows.',
          'Add your prices, a headshot and a few lines about your business. Complete listings get far more calls.',
          'Send your review link to two or three landlords or agents you\'ve worked for. Stars show on your listing and on the map.',
          `Have a look at <a href="${o.profile}">your profile</a> as a landlord sees it.`,
        ]) +
        p('<b>How enquiries reach you:</b> landlords and agents either call or email you straight from your listing, or send a request through the form. Form requests come to this email address and appear in your dashboard.') +
        p('You can take your listing down from your dashboard at any time.'),
      cta: { label: 'Open my dashboard', url: o.link }, after: fallback(o.site, o.email),
    }),
  }),

  welcomeMigrated: (o: { site: string; name: string; email: string; areas: string[]; expires: string; profile: string }) => ({
    subject: 'Your InventoryClerkDirect listing has moved to Property Inventory Direct',
    replyTo: 'hello@propertyinventorydirect.co.uk',
    html: layout({
      site: o.site, heading: 'Your listing has moved',
      body: p(`Hi ${esc((o.name || '').split(' ')[0] || 'there')},`) +
        p(`I've moved InventoryClerkDirect over to a new site, <b>Property Inventory Direct</b>. Your listing has come with it, so you don't need to do anything to stay listed.`) +
        p(`You're the clerk for <b>${o.areas.map(esc).join(', ')}</b>. Your details now show on every town and neighbourhood page in ${o.areas.length > 1 ? 'those areas' : 'that area'}, on the coverage map, and on your own profile page: <a href="${o.profile}">see it here</a>.`) +
        p(`Your free 12 months start today and run to <b>${o.expires}</b>. No card or bank details, nothing renews on its own, and you can take your listing down from your dashboard whenever you like. Around month 11 I'll send you how it's done, and you can decide then whether to keep your area.`) +
        p(`<b>The big change: you can now edit your own listing.</b> Log in with this email address, <b>${esc(o.email)}</b>. There's no password: enter your email on the login page and we send you a one-click link.`),
      after: p('Ten minutes when you first log in makes a real difference to who books you:') +
        ul([
          'Add a headshot. People are letting you into their homes, so they want to see who\'s coming.',
          'Add your prices: fixed, by bedrooms or on request, plus any add-ons and travel charges.',
          'Upload a sample report and your insurance certificate. Listings aren\'t vetted, so your profile is what landlords and agents go on.',
          'Switch on online booking if you want it: requests land in your inbox, and you accept, decline or suggest another date straight from the email.',
          'Send your review link to a few landlords or agents you work with.',
        ]) +
        p("If anything on your listing is wrong, or you've any questions, just reply to this email.") +
        p('Thanks,<br>Oisín<br>Property Inventory Direct'),
      cta: { label: 'Log in to my listing', url: `${o.site}/login/?email=${encodeURIComponent(o.email)}` },
    }),
  }),

  needsFixing: (o: { site: string; name: string; area: string; note: string }) => ({
    subject: `Your claim for ${o.area}: one thing to sort`,
    html: layout({
      site: o.site, heading: 'One thing to sort before you go live',
      body: p(`Hi ${esc(o.name)},`) + p(`Thanks for claiming <b>${esc(o.area)}</b>. Before we can put your listing live:`) +
        `<blockquote style="margin:0 0 12px;padding:10px 14px;background:#f3f7fb;border-radius:10px">${esc(o.note)}</blockquote>` +
        p("Just reply to this email with what's needed. We're holding the area for you for another 7 days."),
    }),
  }),

  rejected: (o: { site: string; name: string; area: string; note?: string }) => ({
    subject: `Your claim for ${o.area}`,
    html: layout({
      site: o.site, heading: `Your claim for ${esc(o.area)}`,
      body: p(`Hi ${esc(o.name)},`) + p(`Thanks for applying for <b>${esc(o.area)}</b>. We're not able to list you at the moment.`) +
        (o.note ? p(esc(o.note)) : '') + p("If things change, you're welcome to apply again."),
    }),
  }),

  nudge: (o: { site: string; name: string; missing: string[]; profile: string }) => ({
    subject: 'Two minutes to a better listing',
    html: layout({
      site: o.site, heading: 'Finish your listing',
      body: p(`Hi ${esc(o.name)},`) + p(`Your listing's been live for a few days. It's still missing:`) + ul(o.missing.map(esc)) +
        p(`Landlords compare clerks on the page, so a logo, a line about you and a way to book make a real difference. <a href="${o.profile}">See your profile</a>.`),
      cta: { label: 'Update my listing', url: `${o.site}/dashboard/` },
    }),
  }),

  yearReview: (o: { site: string; name: string; areas: { name: string; enquiries: number; clicks: number; price: number | null }[]; reviews: number; expires: string }) => {
    const tot = o.areas.reduce((a, x) => ({ e: a.e + x.enquiries, c: a.c + x.clicks }), { e: 0, c: 0 });
    return {
      subject: `Your 12 months: ${tot.e} enquir${tot.e === 1 ? 'y' : 'ies'} and ${tot.c} profile clicks`,
      html: layout({
        site: o.site, heading: "Here's how your listing has done",
        body: p(`Hi ${esc(o.name)},`) +
          p(`Your free 12 months end on <b>${o.expires}</b>. Here's what your listing brought in so far:`) +
          `<table role="presentation" cellpadding="8" style="border-collapse:collapse;margin:0 0 14px;font-size:15px;width:100%">
            <tr style="background:#f3f7fb"><th align="left">Area</th><th align="right">Enquiries</th><th align="right">Calls, emails and clicks</th><th align="right">To keep it</th></tr>
            ${o.areas.map((a) => `<tr><td style="border-top:1px solid #e6ebf1">${esc(a.name)}</td><td align="right" style="border-top:1px solid #e6ebf1">${a.enquiries}</td><td align="right" style="border-top:1px solid #e6ebf1">${a.clicks}</td><td align="right" style="border-top:1px solid #e6ebf1">${a.price ? `£${a.price} a year` : 'ask us'}</td></tr>`).join('')}
          </table>` +
          (o.reviews ? p(`You also picked up ${o.reviews} review${o.reviews === 1 ? '' : 's'}.`) : '') +
          p(`If it's been worth it, you can keep your area for the yearly price shown. Tap the button and we'll be in touch to set it up. If you'd rather not, do nothing: your listing ends on ${o.expires} and the area opens to other clerks. No card details, no automatic charge.`),
        cta: { label: 'Keep my area', url: `${o.site}/dashboard/#areas` },
      }),
    };
  },

  finalReminder: (o: { site: string; name: string; areas: string[]; expires: string }) => ({
    subject: `Your listing ends on ${o.expires}`,
    html: layout({
      site: o.site, heading: 'One week left of your free year',
      body: p(`Hi ${esc(o.name)},`) + p(`Your listing for <b>${o.areas.map(esc).join(', ')}</b> ends on <b>${o.expires}</b>.`) +
        p("To keep it, tap the button below. Otherwise there's nothing to do: it simply ends and nothing is charged."),
      cta: { label: 'Keep my area', url: `${o.site}/dashboard/#areas` },
    }),
  }),

  ended: (o: { site: string; name: string; areas: string[] }) => ({
    subject: 'Your free year has ended',
    html: layout({
      site: o.site, heading: 'Thanks for being listed',
      body: p(`Hi ${esc(o.name)},`) + p(`Your free 12 months for <b>${o.areas.map(esc).join(', ')}</b> have ended, so your listing has come off the site and the area is open again.`) +
        p("If you'd like it back and it's still free, you can claim it again any time."),
      cta: { label: 'See available areas', url: `${o.site}/for-clerks/#areas` },
    }),
  }),

  withdrawn: (o: { site: string; name: string; area: string }) => ({
    subject: `${o.area} has been taken down`,
    html: layout({
      site: o.site, heading: 'Your listing has been taken down',
      body: p(`Hi ${esc(o.name)},`) + p(`As requested, your listing for <b>${esc(o.area)}</b> is off the site and the area is open to other clerks.`) +
        p("If that wasn't you, reply to this email straight away."),
    }),
  }),

  keepConfirmed: (o: { site: string; name: string; areas: string[] }) => ({
    subject: "Thanks, we'll keep your area",
    html: layout({
      site: o.site, heading: "Great, we'll keep it for you",
      body: p(`Hi ${esc(o.name)},`) + p(`Thanks for letting us know you'd like to keep <b>${o.areas.map(esc).join(', ')}</b>. Your listing stays live, and we'll email you shortly to set up the next year. Nothing is charged until you've agreed to it.`),
    }),
  }),

  insurance: (o: { site: string; name: string; date: string; lapsed: boolean }) => ({
    subject: o.lapsed ? 'Your insurance certificate has expired' : `Your insurance runs out on ${o.date}`,
    html: layout({
      site: o.site, heading: o.lapsed ? 'We need your new insurance certificate' : 'Insurance renewal coming up',
      body: p(`Hi ${esc(o.name)},`) +
        p(o.lapsed
          ? `The insurance certificate we hold for you expired on <b>${o.date}</b>. Please reply to this email with your new certificate so your listing can stay live.`
          : `The insurance certificate we hold for you runs out on <b>${o.date}</b>. When you've renewed, just reply to this email with the new certificate.`),
    }),
  }),
};
