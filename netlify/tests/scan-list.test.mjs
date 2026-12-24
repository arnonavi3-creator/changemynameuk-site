// Run: node --test netlify/tests/scan-list.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import * as fn from '../functions/scan-list.mjs';

const good = { email: ' Jo@Example.com ', old_surname: 'Smith', new_surname: 'Jones', new_organisations: 'x.com | X',
  items: [{ id: 'barclays', name: 'Barclays', domain: 'barclays.co.uk', platform: false, name_used: 'old name', greeting: 'Dear Mrs Smith', extra: 'dropped' }] };

function fake(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [m, status, body] of routes) if (String(url).includes(m)) return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    return new Response('{}', { status: 404 });
  };
  return { f, calls };
}
const ev = (body) => ({ httpMethod: 'POST', body: JSON.stringify(body) });

test('cleanList keeps known fields and refuses bad input', () => {
  const l = fn.cleanList(good);
  assert.strictEqual(l.email, 'jo@example.com');
  assert.deepStrictEqual(Object.keys(l.items[0]).sort(), ['domain', 'greeting', 'id', 'name', 'name_used', 'platform']);
  assert.strictEqual(fn.cleanList({ ...good, email: 'nope' }), null);
  assert.strictEqual(fn.cleanList({ ...good, items: [] }), null);
  assert.strictEqual(fn.cleanList({ ...good, items: [{ name_used: 'weird', name: 'A' }] }).items[0].name_used, 'not sure');
});

test('saves through submit_scan_list and emails us a link, not the list', async () => {
  process.env.RESEND_API_KEY = 're_test';
  const { f, calls } = fake([['/rpc/submit_scan_list', 200, '42'], ['api.resend.com', 200, { id: 'm1' }]]);
  const r = await fn.handleRequest(ev(good), f);
  assert.strictEqual(r.statusCode, 200);
  assert.deepStrictEqual(JSON.parse(r.body), { ok: true, id: 42 });
  const rpc = JSON.parse(calls[0].init.body);
  assert.strictEqual(rpc.p_email, 'jo@example.com');
  assert.strictEqual(rpc.p_items.length, 1);
  const mail = JSON.parse(calls[1].init.body);
  assert.match(mail.subject, /jo@example\.com \(1 organisations\)/);
  assert.match(mail.text, /\/admin\/#l=42/);
  assert.doesNotMatch(mail.text, /Barclays/);
  assert.deepStrictEqual(mail.reply_to, 'jo@example.com');
});

test('database failure: 502 so the page falls back to the Netlify form, and we get an alert', async () => {
  process.env.RESEND_API_KEY = 're_test';
  const { f, calls } = fake([['/rpc/submit_scan_list', 500, 'boom'], ['api.resend.com', 200, {}]]);
  const r = await fn.handleRequest(ev(good), f);
  assert.strictEqual(r.statusCode, 502);
  assert.match(JSON.parse(calls[1].init.body).subject, /not saved/);
});

test('too many lists gives 429 with a message; bad requests are refused', async () => {
  const { f } = fake([['/rpc/submit_scan_list', 400, '{"message":"too many lists"}']]);
  assert.strictEqual((await fn.handleRequest(ev(good), f)).statusCode, 429);
  assert.strictEqual((await fn.handleRequest({ httpMethod: 'GET' }, f)).statusCode, 405);
  assert.strictEqual((await fn.handleRequest({ httpMethod: 'POST', body: 'x' }, f)).statusCode, 400);
  assert.strictEqual((await fn.handleRequest(ev({ email: 'a@b.co' }), f)).statusCode, 400);
});
