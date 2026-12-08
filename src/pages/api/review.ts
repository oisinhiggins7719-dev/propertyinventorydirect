import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, esc, json, clean, isEmail, SITE, safe, looksLikeBot, BOT_ERROR } from '../../lib/server';

export const prerender = false;

const TYPES = ['landlord', 'letting agent', 'tenant', 'other'];

// A landlord, agent or tenant reviews a clerk. Nothing shows until they confirm their email and we approve it.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (looksLikeBot(f)) return json({ ok: false, error: BOT_ERROR }, 400);

  const listingId = clean(f.get('listing'), 60);
  const rating = Math.round(Number(f.get('rating')));
  const review = {
    listing_id: listingId,
    rating,
    body: clean(f.get('body'), 2000),
    reviewer_name: clean(f.get('name'), 80),
    reviewer_type: TYPES.includes(clean(f.get('type'))) ? clean(f.get('type')) : 'other',
    reviewer_email: clean(f.get('email'), 200).toLowerCase(),
    town: clean(f.get('town'), 80) || null,
  };
  if (!(rating >= 1 && rating <= 5)) return json({ ok: false, error: 'Please choose a star rating.' }, 400);
  if (review.body.length < 20) return json({ ok: false, error: 'Please write a few words about the job (20 characters or more).' }, 400);
  if (!review.reviewer_name) return json({ ok: false, error: 'Please add your name.' }, 400);
  if (!isEmail(review.reviewer_email)) return json({ ok: false, error: 'Please enter a valid email address. It is never shown.' }, 400);

  const db = supabaseAdmin();
  const { data: l } = await db.from('listings').select('id, business_name, email, status').eq('id', listingId).maybeSingle();
  if (!l || l.status !== 'live') return json({ ok: false, error: 'That clerk was not found.' }, 400);
  if (l.email.toLowerCase() === review.reviewer_email) return json({ ok: false, error: "Clerks can't review themselves." }, 400);

  const { data: row, error } = await db.from('reviews').insert(review).select('id, confirm_token').single();
  if (error) {
    if (error.code === '23505') return json({ ok: false, error: `You've already reviewed ${l.business_name} with this email.` }, 409);
    throw error;
  }

  const link = `${SITE}/api/review-confirm/?t=${row.confirm_token}`;
  const mail = await sendEmail({
    to: review.reviewer_email,
    subject: `Confirm your review of ${l.business_name}`,
    html: `<p>Hi ${esc(review.reviewer_name)},</p>
      <p>Thanks for reviewing <b>${esc(l.business_name)}</b>. Please confirm it's you:</p>
      <p><a href="${link}" style="display:inline-block;background:#2d7dd2;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:700">Confirm my review</a></p>
      <p>Your review appears on the clerk's profile within an hour of you confirming. If you didn't write this, ignore this email and nothing will be published.</p>
      <p>Property Inventory Direct</p>`,
  });
  return json({ ok: true, mail: (mail as { ok?: boolean }).ok !== false });
});
