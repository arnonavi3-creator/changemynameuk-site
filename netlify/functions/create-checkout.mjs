/* Starts a Stripe Checkout payment (Stripe's own hosted payment page).
   The /pay/ page POSTs { plan, deedPoll, code, consent } here; we answer
   { url } and the browser goes to Stripe. Prices live in Stripe, found by
   lookup key, so nothing here needs changing when a price changes.

   Settings (Netlify > Site configuration > Environment variables):
     STRIPE_SECRET_KEY  required. sk_test_... while testing, sk_live_... (or a
                        restricted rk_live_... key) for real payments.
     PAYMENTS_OPEN      must be "true" before a live key will take payments.
                        Test keys always work, so the site can be tested safely.
     FOUNDER_CODE       optional. Default FOUNDER.
     FOUNDER_UNTIL      optional. Last day of the founder price, YYYY-MM-DD,
                        UK time. Default 2027-01-31.

   Stripe prices (Stripe > Product catalogue), each with a lookup key:
     guided_wedding          Name change after your wedding, £25
     guided_divorce          Going back to your name after divorce, £39
     guided_wedding_founder  founder price, £20 (second price on the same product)
     guided_divorce_founder  founder price, £20 (second price on the same product)
     deed_poll               Deed poll (England and Wales), £19
   If a lookup key can't be set, put the price id (price_...) in the matching
   STRIPE_PRICE_<LOOKUP KEY IN CAPITALS> variable instead (for example
   STRIPE_PRICE_GUIDED_WEDDING); it wins.

   The founder code (/pay/?code=FOUNDER, or typed on /pay/) swaps either plan
   for its £20 founder price until FOUNDER_UNTIL. Any other code is looked up
   as a Stripe promotion code.

   If the buyer is signed in to their customer account, /pay/ also sends their
   Supabase access token. We ask Supabase who it belongs to and put that user
   id on the Checkout session (client_reference_id), so the webhook can link
   the payment to their account. A token we can't check is ignored: the
   payment still goes ahead, just without the account link.
     SUPABASE_URL       optional. Default: our London project.
     SUPABASE_ANON_KEY  optional. The publishable key (public). Default: ours. */
import { stripe, isTestKey } from './lib/stripe.mjs';

const DEFAULT_SUPABASE_URL = 'https://tgsoricyjpvtaqgewfip.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_v4jfXPCJhIcs4sCGroF2hg_s_kzZ9AK';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Who is signed in? Returns { id, email } or null. Never throws.
export async function signedInUser(token, fetcher = fetch) {
  if (typeof token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 4096) return null;
  try {
    const res = await fetcher((process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL) + '/auth/v1/user', {
      headers: { apikey: process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const u = await res.json();
    return u && UUID.test(u.id || '') ? { id: u.id, email: u.email || null } : null;
  } catch {
    return null;
  }
}

export const PLANS = {
  wedding: 'guided_wedding',
  divorce: 'guided_divorce',
};
const DEED_POLL = 'deed_poll';
const priceEnv = (lookupKey) => 'STRIPE_PRICE_' + lookupKey.toUpperCase();

// Founder price runs to the end of FOUNDER_UNTIL, UK time (GMT in winter;
// an hour earlier in summer, which is close enough for a promotion).
export function founderOpen(now = Date.now(), until = process.env.FOUNDER_UNTIL || '2027-01-31') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return false;
  const end = Date.parse(until + 'T00:00:00Z') + 24 * 3600 * 1000;
  return now < end;
}

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

// Which products are in the basket: one plan (wedding or divorce) and/or the
// Deed Poll. Answers product names, e.g. ['divorce', 'deed_poll'].
export function basketFrom(input) {
  const items = [];
  if (PLANS[input.plan]) items.push(input.plan);
  if (input.deedPoll === true || input.plan === 'deed_poll') items.push('deed_poll');
  return [...new Set(items)];
}

// Lookup key for each product; plans switch to their founder price.
export function lookupKeysFor(basket, founder) {
  return basket.map(p => p === 'deed_poll' ? DEED_POLL : PLANS[p] + (founder ? '_founder' : ''));
}

// Only send people back to our own site (the request's own origin, when it's
// changemynameuk.com or one of our Netlify addresses).
export function siteOrigin(headers, fallback) {
  const o = headers?.origin || headers?.Origin || '';
  if (/^https:\/\/(www\.)?changemynameuk\.com$/.test(o)) return o;
  if (/^https:\/\/([a-z0-9-]+--)?neon-dragon-1ac41e\.netlify\.app$/.test(o)) return o;
  if (/^http:\/\/localhost:\d+$/.test(o)) return o;
  return fallback || 'https://changemynameuk.com';
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Use POST' });
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return json(503, { error: 'Payments are not set up yet.' });
  if (!isTestKey(key) && process.env.PAYMENTS_OPEN !== 'true') {
    return json(503, { error: 'Payments are not open yet.' });
  }

  let input;
  try { input = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Bad request' }); }
  const basket = basketFrom(input);
  if (!basket.length) return json(400, { error: 'Choose what you’d like to buy.' });
  // Consumer Contracts Regulations: they must ask us to start within the
  // 14-day cancellation period, and agree to the terms, before paying.
  if (input.consent !== true) return json(400, { error: 'Please tick the box to agree to the terms.' });
  const termsVersion = /^\d{4}-\d{2}-\d{2}$/.test(input.termsVersion || '') ? input.termsVersion : 'unknown';
  const code = String(input.code || '').trim().toUpperCase();
  if (code && !/^[A-Z0-9_-]{2,40}$/.test(code)) return json(400, { error: 'That code doesn’t look right.' });

  const isFounder = code && code === (process.env.FOUNDER_CODE || 'FOUNDER').toUpperCase();
  if (isFounder && !founderOpen()) return json(400, { error: 'The founder price has ended.' });
  if (isFounder && !basket.some(p => PLANS[p])) return json(400, { error: 'The founder price is for the wedding and divorce plans.' });

  try {
    const lookupKeys = lookupKeysFor(basket, isFounder);
    const byKey = {};
    for (const k of lookupKeys) if (/^price_\w+$/.test(process.env[priceEnv(k)] || '')) byKey[k] = process.env[priceEnv(k)];
    const toFind = lookupKeys.filter(k => !byKey[k]);
    if (toFind.length) {
      const prices = await stripe(key, 'GET', '/prices', { lookup_keys: toFind, active: 'true' });
      for (const p of prices.data) byKey[p.lookup_key] = p.id;
    }
    const missing = lookupKeys.filter(k => !byKey[k]);
    if (missing.length) {
      console.log('create-checkout: no active Stripe price with lookup key', missing.join(', '));
      return json(503, { error: 'Payments are not set up yet.' });
    }

    let discounts;
    if (code && !isFounder) {
      const promo = await stripe(key, 'GET', '/promotion_codes', { code, active: 'true', limit: 1 });
      if (!promo.data.length) return json(400, { error: 'That code isn’t valid or has expired.' });
      discounts = [{ promotion_code: promo.data[0].id }];
    }

    const user = await signedInUser(input.accessToken);
    const origin = siteOrigin(event.headers, process.env.URL);
    const session = await stripe(key, 'POST', '/checkout/sessions', {
      mode: 'payment',
      line_items: lookupKeys.map(k => ({ price: byKey[k], quantity: 1 })),
      // A code from the link is applied for them; otherwise Stripe's page has a box for one.
      ...(discounts ? { discounts } : isFounder ? {} : { allow_promotion_codes: 'true' }),
      customer_creation: 'always',
      ...(user ? { client_reference_id: user.id, ...(user.email ? { customer_email: user.email } : {}) } : {}),
      billing_address_collection: 'auto',
      // The deed poll is printed and posted, so we need a UK address.
      ...(basket.includes('deed_poll') ? { shipping_address_collection: { allowed_countries: ['GB'] } } : {}),
      locale: 'en-GB',
      metadata: { products: basket.join(','), founder: isFounder ? 'yes' : 'no', terms_version: termsVersion, start_now_consent: 'yes' },
      payment_intent_data: { metadata: { products: basket.join(','), founder: isFounder ? 'yes' : 'no', terms_version: termsVersion, start_now_consent: 'yes' } },
      custom_text: { submit: { message: `By paying you agree to our terms (${origin}/pay/terms/) and ask us to start straight away. You can cancel within 14 days; see the terms for how refunds work.` } },
      success_url: `${origin}/pay/thanks/?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pay/${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
    return json(200, { url: session.url });
  } catch (e) {
    console.log('create-checkout: Stripe error', e.status, e.message);
    return json(502, { error: 'We couldn’t start the payment. Please try again in a minute.' });
  }
}
