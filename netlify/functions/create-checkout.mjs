/* Starts a Stripe Checkout payment (Stripe's own hosted payment page).
   The /pay/ page POSTs { plan, deedPoll, code } here; we answer { url } and
   the browser goes to Stripe. Prices live in Stripe, found by lookup key,
   so nothing here needs changing when a price changes.

   Settings (Netlify > Site configuration > Environment variables):
     STRIPE_SECRET_KEY  required. sk_test_... while testing, sk_live_... (or a
                        restricted rk_live_... key) for real payments.
     PAYMENTS_OPEN      must be "true" before a live key will take payments.
                        Test keys always work, so the site can be tested safely.

   Stripe prices (Stripe > Product catalogue), each with a lookup key:
     guided_plan        Guided plan, £49 one-off
     deed_poll          Deed poll add-on (England and Wales), £19 one-off
   If a lookup key can't be set, put the price id (price_...) in
   STRIPE_PRICE_GUIDED / STRIPE_PRICE_DEED_POLL instead; those win.
   The £25 founder price is a Stripe promotion code (for example FOUNDER),
   typed on Stripe's page or passed in the link as /pay/?code=FOUNDER. */
import { stripe, isTestKey } from './lib/stripe.mjs';

export const PRODUCTS = {
  guided: 'guided_plan',
  deed_poll: 'deed_poll',
};
const PRICE_ENV = { guided_plan: 'STRIPE_PRICE_GUIDED', deed_poll: 'STRIPE_PRICE_DEED_POLL' };

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

// Which products are in the basket. Guided plan, deed poll, or both.
export function basketFrom(input) {
  const items = [];
  if (input.plan === 'guided') items.push('guided');
  if (input.deedPoll === true || input.plan === 'deed_poll') items.push('deed_poll');
  return [...new Set(items)];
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

  try {
    const lookupKeys = basket.map(p => PRODUCTS[p]);
    const byKey = {};
    for (const k of lookupKeys) if (/^price_\w+$/.test(process.env[PRICE_ENV[k]] || '')) byKey[k] = process.env[PRICE_ENV[k]];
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
    if (code) {
      const promo = await stripe(key, 'GET', '/promotion_codes', { code, active: 'true', limit: 1 });
      if (!promo.data.length) return json(400, { error: 'That code isn’t valid or has expired.' });
      discounts = [{ promotion_code: promo.data[0].id }];
    }

    const origin = siteOrigin(event.headers, process.env.URL);
    const session = await stripe(key, 'POST', '/checkout/sessions', {
      mode: 'payment',
      line_items: lookupKeys.map(k => ({ price: byKey[k], quantity: 1 })),
      // A code from the link is applied for them; otherwise Stripe's page has a box for one.
      ...(discounts ? { discounts } : { allow_promotion_codes: 'true' }),
      customer_creation: 'always',
      billing_address_collection: 'auto',
      // The deed poll is printed and posted, so we need a UK address.
      ...(basket.includes('deed_poll') ? { shipping_address_collection: { allowed_countries: ['GB'] } } : {}),
      locale: 'en-GB',
      metadata: { products: basket.join(','), terms_version: termsVersion, start_now_consent: 'yes' },
      payment_intent_data: { metadata: { products: basket.join(','), terms_version: termsVersion, start_now_consent: 'yes' } },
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
