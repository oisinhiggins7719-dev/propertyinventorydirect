import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, adminNotify, esc, json, clean, isEmail, isUkPostcode, safe, looksLikeBot, BOT_ERROR } from '../../lib/server';

export const prerender = false;

// Landlord or agent "request an inventory". Goes to the area's clerk when there is one, always copied to admin.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (looksLikeBot(f)) return json({ ok: false, error: BOT_ERROR }, 400);

  const placeUrl = clean(f.get('place'), 200);
  const placeName = clean(f.get('place_name'), 120);
  const territoryId = clean(f.get('territory'), 120);
  const postcode = clean(f.get('postcode'), 10).toUpperCase();
  const email = clean(f.get('email'), 200);
  const phone = clean(f.get('phone'), 40);
  const visit = clean(f.get('visit'), 60);
  const beds = clean(f.get('beds'), 10);
  const message = clean(f.get('message'), 2000);

  if (!isUkPostcode(postcode)) return json({ ok: false, error: 'Please enter a full UK postcode.' }, 400);
  if (!isEmail(email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);

  const db = supabaseAdmin();
  const { data: listing } = await db.from('listings')
    .select('id, business_name, email').eq('territory_id', territoryId).eq('status', 'live').maybeSingle();

  const routed = [listing?.email, adminEmail()].filter(Boolean) as string[];
  const { error } = await db.from('enquiries').insert({
    place_url: placeUrl, territory_id: territoryId || null, listing_id: listing?.id ?? null,
    postcode, visit_type: visit, bedrooms: beds, email, phone, message, routed_to: routed,
  });
  if (error) {
    console.error('[enquiry insert]', error);
    return json({ ok: false, error: 'Something went wrong. Please try again.' }, 500);
  }

  const details = `<p><b>Area:</b> ${esc(placeName)}<br><b>Postcode:</b> ${esc(postcode)}<br><b>Visit:</b> ${esc(visit)}<br>
    <b>Bedrooms:</b> ${esc(beds)}<br><b>Email:</b> ${esc(email)}<br><b>Phone:</b> ${esc(phone) || 'not given'}</p>
    ${message ? `<p>${esc(message)}</p>` : ''}`;
  const mail: Record<string, unknown> = {};
  if (listing) {
    mail.clerk = await sendEmail({
      to: listing.email, replyTo: email,
      subject: `New inventory enquiry: ${postcode}`,
      html: `<p>Hi ${esc(listing.business_name)},</p><p>You have a new enquiry from Property Inventory Direct. Reply to this email to answer them directly.</p>${details}`,
    });
  }
  const admin = await adminNotify(listing ? 'enquiry' : 'enquiry_unclaimed');
  if (admin.length) {
    mail.admin = await sendEmail({
      to: admin, replyTo: email,
      subject: `${listing ? 'Enquiry' : 'Unclaimed-area enquiry'}: ${placeName} ${postcode}`,
      html: `${listing ? `<p>Sent to ${esc(listing.business_name)}.</p>` : '<p>No clerk in this area yet.</p>'}${details}`,
    });
  }
  return json({ ok: true, clerk: listing?.business_name ?? null, mail: { clerk: (mail.clerk as any)?.ok ?? null, admin: (mail.admin as any)?.ok ?? null, ...(new URL(request.url).searchParams.has('debug') ? { detail: mail } : {}) } });
});
