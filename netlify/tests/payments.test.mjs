// Run: node --test netlify/tests/payments.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import { verifyStripeSignature, formEncode } from '../functions/lib/stripe.mjs';
import * as checkout from '../functions/create-checkout.mjs';
import * as webhook from '../functions/stripe-webhook.mjs';

const SECRET = 'whsec_test123';
const sign = (body, t = Math.floor(Date.now() / 1000), secret = SECRET) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

test('signature: good, wrong secret, tampered, too old', () => {
  const body = '{"id":"evt_1"}';
  assert.ok(verifyStripeSignature(body, sign(body), SECRET));
  assert.ok(!verifyStripeSignature(body, sign(body, undefined, 'whsec_other'), SECRET));
  assert.ok(!verifyStripeSignature(body + ' ', sign(body), SECRET));
  assert.ok(!verifyStripeSignature(body, sign(body, Math.floor(Date.now() / 1000) - 3600), SECRET));
  assert.ok(!verifyStripeSignature(body, 't=1,v1=zz', SECRET));
  assert.ok(!verifyStripeSignature(body, undefined, SECRET));
});

test('formEncode nests like Stripe expects', () => {
  const s = formEncode({ line_items: [{ price: 'p1', quantity: 1 }], metadata: { a: 'b' }, x: undefined }).toString();
  assert.strictEqual(decodeURIComponent(s), 'line_items[0][price]=p1&line_items[0][quantity]=1&metadata[a]=b');
});

test('basket and origin', () => {
  assert.deepStrictEqual(checkout.basketFrom({ plan: 'divorce', deedPoll: true }), ['divorce', 'deed_poll']);
  assert.deepStrictEqual(checkout.basketFrom({ plan: 'wedding' }), ['wedding']);
  assert.deepStrictEqual(checkout.lookupKeysFor(['divorce', 'deed_poll'], true), ['guided_divorce_founder', 'deed_poll']);
  assert.deepStrictEqual(checkout.lookupKeysFor(['wedding'], false), ['guided_wedding']);
  assert.deepStrictEqual(checkout.basketFrom({ plan: 'deed_poll' }), ['deed_poll']);
  assert.deepStrictEqual(checkout.basketFrom({ plan: 'other' }), []);
  assert.strictEqual(checkout.siteOrigin({ origin: 'https://deploy-preview-33--neon-dragon-1ac41e.netlify.app' }), 'https://deploy-preview-33--neon-dragon-1ac41e.netlify.app');
  assert.strictEqual(checkout.siteOrigin({ origin: 'https://evil.example' }, 'https://changemynameuk.com'), 'https://changemynameuk.com');
});

function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [match, body] of routes) if (String(url).includes(match)) return new Response(JSON.stringify(body), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  return calls;
}

test('create-checkout: live key refused until PAYMENTS_OPEN', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_x';
  delete process.env.PAYMENTS_OPEN;
  const r = await checkout.handler({ httpMethod: 'POST', body: '{"plan":"wedding"}', headers: {} });
  assert.strictEqual(r.statusCode, 503);
});

test('founder price window ends after 31 Jan 2027, UK time', () => {
  assert.ok(checkout.founderOpen(Date.parse('2027-01-31T23:59:00Z'), '2027-01-31'));
  assert.ok(!checkout.founderOpen(Date.parse('2027-02-01T00:00:01Z'), '2027-01-31'));
});

test('create-checkout: founder code swaps in the founder price, no promotion lookup', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  process.env.FOUNDER_UNTIL = '2099-01-31';
  const calls = mockFetch([
    ['/prices', { data: [{ id: 'price_wf', lookup_key: 'guided_wedding_founder' }] }],
    ['/checkout/sessions', { url: 'https://checkout.stripe.com/c/pay/cs_test_2' }],
  ]);
  const r = await checkout.handler({ httpMethod: 'POST', body: JSON.stringify({ plan: 'wedding', code: 'founder', consent: true }), headers: {} });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(calls[0].url.includes('lookup_keys%5B0%5D=guided_wedding_founder'));
  assert.ok(!calls.some(c => c.url.includes('/promotion_codes')));
  const sess = new URLSearchParams(calls.at(-1).init.body);
  assert.strictEqual(sess.get('line_items[0][price]'), 'price_wf');
  assert.strictEqual(sess.get('metadata[founder]'), 'yes');
  assert.strictEqual(sess.get('allow_promotion_codes'), null);
  process.env.FOUNDER_UNTIL = '2020-01-31';
  const ended = await checkout.handler({ httpMethod: 'POST', body: JSON.stringify({ plan: 'wedding', code: 'FOUNDER', consent: true }), headers: {} });
  assert.strictEqual(ended.statusCode, 400);
  delete process.env.FOUNDER_UNTIL;
});

test('create-checkout: builds a session with prices, a promotion code and UK shipping', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  const calls = mockFetch([
    ['/prices', { data: [{ id: 'price_g', lookup_key: 'guided_divorce' }, { id: 'price_d', lookup_key: 'deed_poll' }] }],
    ['/promotion_codes', { data: [{ id: 'promo_1' }] }],
    ['/checkout/sessions', { url: 'https://checkout.stripe.com/c/pay/cs_test_1' }],
  ]);
  const r = await checkout.handler({ httpMethod: 'POST', body: JSON.stringify({ plan: 'divorce', deedPoll: true, code: 'friend10', consent: true, termsVersion: '2026-12-09' }), headers: { origin: 'https://changemynameuk.com' } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(JSON.parse(r.body).url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  const sess = new URLSearchParams(calls.find(c => c.url.includes('/checkout/sessions')).init.body);
  assert.strictEqual(sess.get('line_items[0][price]'), 'price_g');
  assert.strictEqual(sess.get('line_items[1][price]'), 'price_d');
  assert.strictEqual(sess.get('discounts[0][promotion_code]'), 'promo_1');
  assert.strictEqual(sess.get('allow_promotion_codes'), null);
  assert.strictEqual(sess.get('shipping_address_collection[allowed_countries][0]'), 'GB');
  assert.strictEqual(sess.get('success_url'), 'https://changemynameuk.com/pay/thanks/?session_id={CHECKOUT_SESSION_ID}');
  assert.ok(calls.find(c => c.url.includes('/promotion_codes')).url.includes('code=FRIEND10'));
  assert.strictEqual(sess.get('metadata[terms_version]'), '2026-12-09');
  assert.match(sess.get('custom_text[submit][message]'), /\/pay\/terms\//);
});

test('create-checkout: no consent, no payment', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  const r = await checkout.handler({ httpMethod: 'POST', body: '{"plan":"wedding"}', headers: {} });
  assert.strictEqual(r.statusCode, 400);
});

test('create-checkout: missing price means not set up', async () => {
  mockFetch([['/prices', { data: [] }]]);
  const r = await checkout.handler({ httpMethod: 'POST', body: '{"plan":"wedding","consent":true}', headers: {} });
  assert.strictEqual(r.statusCode, 503);
});

const session = (over = {}) => ({
  type: 'checkout.session.completed', created: 1765290000,
  data: { object: { id: 'cs_1', payment_intent: 'pi_1', customer: 'cus_1', payment_status: 'paid',
    customer_details: { email: 'Jo@Example.com', name: 'Jo' }, metadata: { products: 'divorce,deed_poll' },
    amount_subtotal: 6800, amount_total: 4400, currency: 'gbp', livemode: false,
    discounts: [{ promotion_code: 'promo_1' }], ...over } },
});

test('webhook row from a paid session', () => {
  const { row } = webhook.rowFromEvent(session());
  assert.strictEqual(row.status, 'paid');
  assert.strictEqual(row.email, 'jo@example.com');
  assert.deepStrictEqual(row.products, ['divorce', 'deed_poll']);
  assert.strictEqual(row.amount_total, 4400);
  assert.strictEqual(row.promotion_code, 'promo_1');
  assert.ok(row.paid_at);
  assert.strictEqual(webhook.rowFromEvent(session({ payment_status: 'unpaid' })).row.status, 'pending');
  assert.strictEqual(webhook.rowFromEvent({ type: 'customer.created', data: { object: {} } }), null);
  assert.deepStrictEqual(webhook.rowFromEvent({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', refunded: true, amount_refunded: 4400 } } }).update,
    { status: 'refunded', amount_refunded: 4400 });
});

test('webhook handler: checks signature, then upserts into Supabase', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_x';
  const calls = mockFetch([['/rest/v1/payments', {}]]);
  const body = JSON.stringify(session());
  const bad = await webhook.handler({ httpMethod: 'POST', body, headers: { 'stripe-signature': 't=1,v1=00' } });
  assert.strictEqual(bad.statusCode, 400);
  const ok = await webhook.handler({ httpMethod: 'POST', body, headers: { 'stripe-signature': sign(body) } });
  assert.strictEqual(ok.statusCode, 200);
  const c = calls.at(-1);
  assert.ok(c.url.endsWith('/rest/v1/payments?on_conflict=stripe_session_id'));
  assert.strictEqual(c.init.headers.apikey, 'sb_secret_x');
  assert.strictEqual(c.init.headers.Authorization, undefined);
  assert.match(c.init.headers.Prefer, /merge-duplicates/);
  assert.strictEqual(JSON.parse(c.init.body).stripe_session_id, 'cs_1');
});
