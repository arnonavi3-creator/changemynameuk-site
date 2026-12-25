// Run: node --test netlify/tests/security-and-alerts.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import * as checkout from '../functions/create-checkout.mjs';
import * as webhook from '../functions/stripe-webhook.mjs';
import * as checklistEmail from '../functions/submission-created.mjs';
import { sendAlert } from '../functions/lib/alert.mjs';

const SECRET = 'whsec_test123';
const sign = (body, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')}`;
const USER = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'aaa.bbb.ccc';

// routes: [urlPart, status, body]; records every call.
function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [match, status, body] of routes) {
      if (String(url).includes(match)) return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    }
    return new Response('{}', { status: 404 });
  };
  return calls;
}

test('signedInUser: valid token gives the Supabase user, anything else gives null', async () => {
  const calls = mockFetch([['/auth/v1/user', 200, { id: USER, email: 'jo@example.com' }]]);
  assert.deepStrictEqual(await checkout.signedInUser(TOKEN), { id: USER, email: 'jo@example.com' });
  assert.strictEqual(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.strictEqual(await checkout.signedInUser(undefined), null);
  assert.strictEqual(await checkout.signedInUser('not a token'), null);
  mockFetch([['/auth/v1/user', 401, { msg: 'bad jwt' }]]);
  assert.strictEqual(await checkout.signedInUser(TOKEN), null);
  mockFetch([['/auth/v1/user', 200, { id: 'not-a-uuid' }]]);
  assert.strictEqual(await checkout.signedInUser(TOKEN), null);
  globalThis.fetch = async () => { throw new Error('network down'); };
  assert.strictEqual(await checkout.signedInUser(TOKEN), null);
});

function checkoutRoutes(userStatus) {
  return [
    ['/auth/v1/user', userStatus, { id: USER, email: 'jo@example.com' }],
    ['/v1/prices', 200, { data: [{ id: 'price_w', lookup_key: 'guided_wedding' }] }],
    ['/v1/checkout/sessions', 200, { url: 'https://checkout.stripe.com/x' }],
  ];
}
const sessionBody = (calls) => decodeURIComponent(calls.find(c => c.url.includes('/checkout/sessions')).init.body.toString());

test('create-checkout: signed-in buyer is linked by user id, others are not', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  let calls = mockFetch(checkoutRoutes(200));
  let r = await checkout.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ plan: 'wedding', consent: true, accessToken: TOKEN }) });
  assert.strictEqual(r.statusCode, 200);
  assert.match(sessionBody(calls), new RegExp(`client_reference_id=${USER}`));
  assert.match(sessionBody(calls), /customer_email=jo@example.com/);

  calls = mockFetch(checkoutRoutes(401));
  r = await checkout.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ plan: 'wedding', consent: true, accessToken: TOKEN }) });
  assert.strictEqual(r.statusCode, 200, 'a bad token never blocks the payment');
  assert.doesNotMatch(sessionBody(calls), /client_reference_id/);

  calls = mockFetch(checkoutRoutes(200));
  r = await checkout.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ plan: 'wedding', consent: true }) });
  assert.doesNotMatch(sessionBody(calls), /client_reference_id/);
  assert.ok(!calls.some(c => c.url.includes('/auth/v1/user')), 'no token, no Supabase call');
});

const paid = (extra = {}) => ({ id: 'evt_1', type: 'checkout.session.completed', created: 1765000000,
  data: { object: { id: 'cs_1', payment_status: 'paid', customer_details: { email: 'Jo@Example.com' }, metadata: { products: 'wedding' }, ...extra } } });

test('webhook row: account link only from a real user id', () => {
  const linked = webhook.rowFromEvent(paid({ client_reference_id: USER })).row;
  assert.strictEqual(linked.user_id, USER);
  assert.strictEqual(linked.linked_by, 'account');
  const plain = webhook.rowFromEvent(paid()).row;
  assert.ok(!('user_id' in plain) && !('linked_by' in plain), 'no user_id sent, so an upsert never clears an existing link');
  assert.ok(!('user_id' in webhook.rowFromEvent(paid({ client_reference_id: 'robert; drop table' })).row));
});

test('sendAlert: goes to ALERT_EMAIL through Resend, never throws', async () => {
  process.env.RESEND_API_KEY = 're_x';
  process.env.ALERT_EMAIL = 'avi@example.com';
  const calls = mockFetch([['api.resend.com', 200, { id: 'm1' }]]);
  assert.strictEqual(await sendAlert('Thing broke', ['line one']), true);
  const sent = JSON.parse(calls[0].init.body);
  assert.deepStrictEqual(sent.to, ['avi@example.com']);
  assert.strictEqual(sent.subject, '[Site alert] Thing broke');
  assert.match(sent.text, /line one/);
  mockFetch([['api.resend.com', 500, 'down']]);
  assert.strictEqual(await sendAlert('x', []), false);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.strictEqual(await sendAlert('x', []), false);
  delete process.env.ALERT_EMAIL;
});

test('webhook: Supabase save failure emails an alert and asks Stripe to retry', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_x';
  process.env.RESEND_API_KEY = 're_x';
  const calls = mockFetch([['/rest/v1/payments', 503, 'paused'], ['api.resend.com', 200, {}]]);
  const body = JSON.stringify(paid());
  const r = await webhook.handler({ httpMethod: 'POST', body, headers: { 'stripe-signature': sign(body) } });
  assert.strictEqual(r.statusCode, 500);
  const alert = calls.find(c => c.url.includes('api.resend.com'));
  assert.ok(alert, 'alert sent');
  const text = JSON.parse(alert.init.body).text;
  assert.match(text, /evt_1/);
  assert.doesNotMatch(text, /jo@example\.com/i, 'no customer email in alerts');
});

test('webhook: unsigned requests never trigger alerts, even when misconfigured', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const calls = mockFetch([['api.resend.com', 200, {}]]);
  const r = await webhook.handler({ httpMethod: 'POST', body: '{}', headers: { 'stripe-signature': 't=1,v1=00' } });
  assert.strictEqual(r.statusCode, 400);
  assert.strictEqual(calls.length, 0);
  const body = JSON.stringify(paid());
  const r2 = await webhook.handler({ httpMethod: 'POST', body, headers: { 'stripe-signature': sign(body) } });
  assert.strictEqual(r2.statusCode, 503);
  assert.strictEqual(calls.filter(c => c.url.includes('api.resend.com')).length, 1, 'signed event with missing key alerts');
});

test('checklist email: Resend refusal sends an alert without the visitor email', async () => {
  process.env.RESEND_API_KEY = 're_x';
  let n = 0;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    n++;
    return n === 1 ? new Response('rate limited', { status: 429 }) : new Response('{}', { status: 200 });
  };
  const event = { body: JSON.stringify({ payload: { id: 'sub_9', form_name: 'checklist-email', data: { email: 'visitor@example.com', list_link: '' } } }) };
  const r = await checklistEmail.handler(event);
  assert.strictEqual(r.body, 'send failed');
  assert.strictEqual(calls.length, 2);
  const alert = JSON.parse(calls[1].init.body);
  assert.match(alert.subject, /checklist email was not sent/);
  assert.match(alert.text, /sub_9/);
  assert.doesNotMatch(alert.text, /visitor@example\.com/);
  assert.deepStrictEqual(alert.to, ['hello@changemynameuk.com']);
});

test('checklist email: no second email when /check/ sent a sign-in link instead', async () => {
  process.env.RESEND_API_KEY = 're_x';
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response('{}', { status: 200 }); };
  const event = { body: JSON.stringify({ payload: { id: 'sub_10', form_name: 'checklist-email', data: { email: 'visitor@example.com', list_link: '', signin: 'yes' } } }) };
  const r = await checklistEmail.handler(event);
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(calls.length, 0);
});
