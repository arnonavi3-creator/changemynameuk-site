// Run: node --test scan/tests/engine.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
// The scanner files are plain browser scripts with a CommonJS fallback. The site's
// package.json says "type": "module", so load them as CommonJS by hand.
const SCAN = path.join(__dirname, '..', '..', 'public', 'scan');
function load(file) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', fs.readFileSync(path.join(SCAN, file), 'utf8'))(mod, mod.exports, require);
  return mod.exports;
}
const E = load('engine.js');
const Demo = load('demo.js');
const Gmail = load('gmail.js');
const catalogue = require(path.join(SCAN, 'catalogue.json'));

const index = E.buildIndex(catalogue);

test('parseFrom handles common header shapes', () => {
  assert.deepStrictEqual(E.parseFrom('Lloyds Bank <Alerts@Info.LloydsBank.co.uk>').domain, 'info.lloydsbank.co.uk');
  assert.strictEqual(E.parseFrom('noreply@hmpo.gov.uk').domain, 'hmpo.gov.uk');
  assert.strictEqual(E.parseFrom('"Monzo, Help" <help@monzo.com>').email, 'help@monzo.com');
  assert.strictEqual(E.parseFrom('Undisclosed recipients'), null);
  assert.strictEqual(E.parseFrom(''), null);
});

test('lookupDomain matches parents but never a bare suffix', () => {
  assert.strictEqual(E.lookupDomain('email.nationwide.co.uk', index), 'nationwide.co.uk');
  assert.strictEqual(E.lookupDomain('nationwide.co.uk', index), 'nationwide.co.uk');
  assert.strictEqual(E.lookupDomain('co.uk', index), null);
  assert.strictEqual(E.lookupDomain('gov.uk', index), null);
  assert.strictEqual(E.lookupDomain('notnationwide.co.uk', index), null);
});

test('catalogue has no broad shared domains', () => {
  for (const d of ['gov.uk', 'nhs.uk', 'nhs.net', 'ac.uk', 'gmail.com']) assert.ok(!index.byDomain[d], d);
});

test('matchMessages counts per organisation and flags shared senders', () => {
  const t = Date.UTC(2026, 0, 1);
  const f = E.matchMessages([
    { from: 'Monzo <help@monzo.com>', subject: 'a', date: t },
    { from: 'Monzo <help@monzo.com>', subject: 'b', date: t + 1000 },
    { from: 'DVLA <noreply@dvla.gov.uk>', subject: 'c', date: t },
    { from: 'Mum <mum@hotmail.co.uk>', subject: 'd', date: t }
  ], index);
  assert.strictEqual(f.monzo.count, 2);
  assert.strictEqual(f.monzo.match, 'sure');
  assert.strictEqual(f.monzo.lastSeen, t + 1000);
  assert.strictEqual(f['dvla-licence'].match, 'maybe');
  assert.strictEqual(f['dvla-licence'].group, 'dvla.gov.uk');
  assert.strictEqual(Object.keys(f).length, 4); // monzo + 3 DVLA records
});

test('isConfirmation is strict', () => {
  for (const s of ["We've updated your name", 'Confirmation of your change of name', 'Your account details have been updated',
    'Your name has been changed', 'Name change request complete']) assert.ok(E.isConfirmation(s), s);
  for (const s of ['Your monthly statement is ready', 'Security code: 123', 'Your password has been changed',
    'Thinking of changing your name? Here is how', 'Sign-in details updated', '']) assert.ok(!E.isConfirmation(s), s);
});

test('findConfirmations only counts tracked organisations after their date', () => {
  const t = Date.UTC(2026, 5, 1);
  const msgs = [
    { from: 'help@monzo.com', subject: "We've updated your name", date: t },
    { from: 'help@monzo.com', subject: "We've updated your name", date: t - 5 * 86400000 },
    { from: 'service@barclaycard.co.uk', subject: 'Change of name confirmed', date: t }
  ];
  const c = E.findConfirmations(msgs, index, { monzo: t - 86400000 });
  assert.deepStrictEqual(Object.keys(c), ['monzo']);
  assert.strictEqual(c.monzo.date, t);
});

test('reader searches only catalogue senders and finds the sample organisations', async () => {
  const now = Date.UTC(2026, 10, 18);
  const r = Gmail.create({ fetch: Demo.createFetch(now, 50), getToken: () => 'x' });
  const found = {};
  const conf = {};
  const tracked = Object.fromEntries(catalogue.organisations.map(o => [o.id, now - 30 * 86400000]));
  const domains = Object.keys(index.byDomain);
  const res = await r.readFrom(domains, now - 730 * 86400000, {
    onBatch: raw => {
      const msgs = raw.map(E.fromGmail);
      for (const m of msgs) assert.ok(E.lookupDomain(E.parseFrom(m.from).domain, index), 'downloaded a non-catalogue email: ' + m.from);
      E.matchMessages(msgs, index, found, 'sample.inbox@example.com');
      Object.assign(conf, E.findConfirmations(msgs, index, tracked));
    }
  });
  assert.strictEqual(res.stopped, 'end');
  for (const id of ['hm-passport-office', 'hmrc', 'monzo', 'nationwide', 'barclaycard', 'octopus-energy', 'ee', 'amazon', 'netflix', 'trainline'])
    assert.ok(found[id], 'missing ' + id);
  assert.deepStrictEqual(Object.keys(conf).sort(), ['ee', 'monzo', 'nationwide']);
  assert.strictEqual(found.monzo.toName, 'Sam Rivers');
  assert.strictEqual(found.netflix.toName, 'Sam Taylor');
  assert.strictEqual(found.amazon.toName, undefined); // bare address in To
  // Open the latest Octopus email and read the name in it.
  let body;
  await r.readFull([found['octopus-energy'].lastId], m => { body = E.textFromPayload(m.payload); });
  assert.deepStrictEqual(E.nameInBody(body, 'Taylor', 'Rivers'), { status: 'new', greeting: 'Dear Sam Rivers', line: '' });
});

function counting(now) {
  const f = Demo.createFetch(now);
  const fn = url => { fn.calls++; return f(url); };
  fn.calls = 0;
  return fn;
}

test('quick scan finds the same organisations and counts as reading every email, with fewer requests', async () => {
  const now = Date.UTC(2026, 10, 18);
  const since = now - 365 * 86400000;
  const domains = Object.keys(index.byDomain);
  const slowFetch = counting(now), quickFetch = counting(now);
  const slow = {}, quick = {};
  await Gmail.create({ fetch: slowFetch, getToken: () => 'x' }).readFrom(domains, since, {
    onBatch: raw => E.matchMessages(raw.map(E.fromGmail), index, slow, 'sample.inbox@example.com')
  });
  const res = await Gmail.create({ fetch: quickFetch, getToken: () => 'x' }).readSenders(domains, since, {
    identify: (m, group) => { const d = E.lookupDomain(E.parseFrom(E.fromGmail(m).from).domain, index); return group.includes(d) ? d : null; },
    onBatch: raw => E.matchMessages(raw.map(E.fromGmail), index, quick, 'sample.inbox@example.com')
  });
  assert.strictEqual(res.stopped, 'end');
  assert.deepStrictEqual(Object.keys(quick).sort(), Object.keys(slow).sort());
  for (const id of Object.keys(slow)) {
    assert.strictEqual(quick[id].count, slow[id].count, 'count for ' + id);
    assert.strictEqual(quick[id].lastId, slow[id].lastId, 'latest email for ' + id);
  }
  assert.ok(quickFetch.calls * 2 < slowFetch.calls, quickFetch.calls + ' vs ' + slowFetch.calls);
});

test('confirmation search by subject finds the same confirmations', async () => {
  const now = Date.UTC(2026, 10, 18);
  const tracked = Object.fromEntries(catalogue.organisations.map(o => [o.id, now - 30 * 86400000]));
  const conf = {};
  await Gmail.create({ fetch: Demo.createFetch(now), getToken: () => 'x' }).readFrom(Object.keys(index.byDomain), now - 30 * 86400000, {
    extra: Gmail.CONFIRM_SUBJECT,
    onBatch: raw => Object.assign(conf, E.findConfirmations(raw.map(E.fromGmail), index, tracked))
  });
  assert.deepStrictEqual(Object.keys(conf).sort(), ['ee', 'monzo', 'nationwide']);
});

test('quick old-surname search finds the same other senders with fewer email reads', async () => {
  const now = Date.UTC(2026, 10, 18);
  const q = Gmail.surnameQuery('Taylor', now - 730 * 86400000);
  const slowFetch = counting(now), quickFetch = counting(now);
  const slow = {}, quick = {};
  await Gmail.create({ fetch: slowFetch, getToken: () => 'x' }).readQuery(q, {
    onBatch: raw => E.groupOthers(raw.map(E.fromGmail), index, 'sample.inbox@example.com', slow)
  });
  await Gmail.create({ fetch: quickFetch, getToken: () => 'x' }).readNewSenders(q, {
    domainOf: m => E.baseDomain(E.parseFrom(E.fromGmail(m).from).domain),
    onBatch: raw => E.groupOthers(raw.map(E.fromGmail), index, 'sample.inbox@example.com', quick)
  });
  assert.ok(Object.keys(slow).length > 0);
  assert.deepStrictEqual(Object.keys(quick).sort(), Object.keys(slow).sort());
  for (const d of Object.keys(slow)) assert.strictEqual(quick[d].lastId, slow[d].lastId, 'latest email for ' + d);
  assert.ok(quickFetch.calls < slowFetch.calls, quickFetch.calls + ' vs ' + slowFetch.calls);
});

test('groupOthers keeps shops on a sending service apart', () => {
  const t = Date.UTC(2026, 9, 1);
  const g = E.groupOthers([
    { id: 'a', from: 'Think Vintage <store+123@t.shopifyemail.com>', to: 'me@x.com', subject: 's', date: t },
    { id: 'b', from: 'Gather Glass <store+456@t.shopifyemail.com>', to: 'me@x.com', subject: 's', date: t },
    { id: 'c', from: '<store+789@t.shopifyemail.com>', to: 'me@x.com', subject: 's', date: t }
  ], index, 'me@x.com');
  assert.deepStrictEqual(Object.keys(g).sort(), ['shopifyemail.com/gather-glass', 'shopifyemail.com/think-vintage']);
  assert.strictEqual(g['shopifyemail.com/think-vintage'].domain, 'shopifyemail.com');
  assert.strictEqual(g['shopifyemail.com/think-vintage'].platform, true);
  assert.ok(E.isPlatform('mail.squarespace.info') && !E.isPlatform('waterstones.com'));
});

test('buildQuery builds a Gmail search', () => {
  assert.strictEqual(Gmail.buildQuery(['monzo.com', 'ee.co.uk'], Date.UTC(2025, 0, 5)), 'from:(monzo.com OR ee.co.uk) after:2025/1/5');
});

test('nameInTo picks your own name from the To line', () => {
  assert.strictEqual(E.nameInTo('"Sam Taylor" <me@x.com>', 'me@x.com'), 'Sam Taylor');
  assert.strictEqual(E.nameInTo('Bob <b@y.com>, Sam Rivers <ME@x.com>', 'me@x.com'), 'Sam Rivers');
  assert.strictEqual(E.nameInTo('me@x.com', 'me@x.com'), '');
  assert.strictEqual(E.nameInTo('"Taylor, Sam" <me@x.com>', ''), 'Taylor, Sam');
});

test('nameStatus and nameInBody tell old from new surnames', () => {
  assert.strictEqual(E.nameStatus('Mrs S Taylor', 'Taylor', 'Rivers'), 'old');
  assert.strictEqual(E.nameStatus('Sam Taylor-Rivers', 'Taylor', 'Taylor-Rivers'), 'new');
  assert.strictEqual(E.nameStatus('Sam', 'Taylor', 'Rivers'), 'unknown');
  assert.strictEqual(E.nameStatus('Sam Taylors', 'Taylor', 'Rivers'), 'unknown');
  assert.deepStrictEqual(E.nameInBody('Dear Mrs Rivers,\nThanks for writing.', 'Taylor', 'Rivers'), { status: 'new', greeting: 'Dear Mrs Rivers', line: '' });
  assert.strictEqual(E.nameInBody('Hi Sam, your statement for S TAYLOR is ready', 'Taylor', 'Rivers').status, 'old');
  // The greeting decides, even if the text mentions both names.
  assert.strictEqual(E.nameInBody('Dear Ms Rivers, we changed your name from Taylor to Rivers.', 'Taylor', 'Rivers').status, 'new');
});

test('textFromPayload reads plain text or strips HTML', () => {
  const enc = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  assert.match(E.textFromPayload({ mimeType: 'multipart/alternative', parts: [
    { mimeType: 'text/html', body: { data: enc('<p>Dear <b>Sam</b> Rivers</p>') } },
    { mimeType: 'text/plain', body: { data: enc('Dear Sam Rivers, plain') } }] }), /plain/);
  assert.match(E.textFromPayload({ mimeType: 'text/html', body: { data: enc('<style>x{}</style><p>Dear&nbsp;Sam Rivers</p>') } }), /Dear Sam Rivers/);
});

test('reader retries on rate limit and reports expired sign-in', async () => {
  let calls = 0;
  const flaky = (url) => {
    calls++;
    if (calls === 1) return Promise.resolve({ ok: false, status: 429 });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ emailAddress: 'a@b.c' }) });
  };
  const p = await Gmail.create({ fetch: flaky, getToken: () => 'x' }).profile();
  assert.strictEqual(p.emailAddress, 'a@b.c');
  const expired = () => Promise.resolve({ ok: false, status: 401 });
  await assert.rejects(Gmail.create({ fetch: expired, getToken: () => 'x' }).profile(), /expired/);
});

test('groupOthers keeps unknown organisations and drops people and known senders', () => {
  const t = Date.UTC(2026, 9, 1);
  const g = E.groupOthers([
    { id: 'a', from: 'Riverside Dental <reception@riversidedental.co.uk>', to: '"Sam Taylor" <me@x.com>', subject: 's', date: t },
    { id: 'b', from: 'Acme Payroll <payslips@mail.acmepayroll.co.uk>', to: 'me@x.com', subject: 's', date: t },
    { id: 'c', from: 'Acme Payroll <payslips@mail.acmepayroll.co.uk>', to: 'me@x.com', subject: 's', date: t + 5 },
    { id: 'd', from: 'Jo <jo@gmail.com>', to: 'me@x.com', subject: 's', date: t },
    { id: 'e', from: 'Monzo <help@monzo.com>', to: 'me@x.com', subject: 's', date: t }
  ], index, 'me@x.com');
  assert.deepStrictEqual(Object.keys(g).sort(), ['acmepayroll.co.uk', 'riversidedental.co.uk']);
  assert.strictEqual(g['acmepayroll.co.uk'].count, 2);
  assert.strictEqual(g['acmepayroll.co.uk'].lastId, 'c');
  assert.strictEqual(g['acmepayroll.co.uk'].name, 'Acme Payroll');
  assert.strictEqual(g['riversidedental.co.uk'].toName, 'Sam Taylor');
});

test('isPersonalSender skips personal providers and your own workplace', () => {
  assert.ok(E.isPersonalSender(E.parseFrom('x@hotmail.co.uk')));
  assert.ok(E.isPersonalSender(E.parseFrom('boss@acme.co.uk'), 'me@mail.acme.co.uk'));
  assert.ok(!E.isPersonalSender(E.parseFrom('noreply@acme.co.uk'), 'me@gmail.com'));
});

test('surnameQuery leaves out sent mail, chats, social and forums', () => {
  assert.strictEqual(Gmail.surnameQuery('Taylor', Date.UTC(2025, 0, 5)), '"Taylor" -from:me -in:chats -category:social -category:forums after:2025/1/5');
});

test('surnameQuery searches every confirmed spelling', () => {
  assert.strictEqual(Gmail.surnameQuery(['Taylor', 'Tayler'], Date.UTC(2025, 0, 5)), '("Taylor" OR "Tayler") -from:me -in:chats -category:social -category:forums after:2025/1/5');
});

test('accents and apostrophe styles do not matter', () => {
  assert.strictEqual(E.nameStatus('Mrs Zoë O’Brien', "O'Brien", 'Rivers'), 'old');
  assert.strictEqual(E.nameStatus('Zoe OBrien', 'O’Brien', 'Rivers'), 'old');
  assert.strictEqual(E.nameStatus('Ms Müller', 'Taylor', 'Muller'), 'new');
  const r = E.nameInBody('Dear Ms Müller,\n\nYour bill.', 'Muller', 'Rivers');
  assert.strictEqual(r.status, 'old');
  assert.strictEqual(r.greeting, 'Dear Ms Müller');
  assert.strictEqual(E.nameInBody("Dear Mrs O’Brien,", 'OBrien', 'Rivers').status, 'old');
});

test('a list of old spellings counts as the old name', () => {
  assert.strictEqual(E.nameStatus('Sam Tayler', ['Taylor', 'Tayler'], 'Rivers'), 'old');
  assert.strictEqual(E.nameInBody('Dear Sam Tayler,', ['Taylor', 'Tayler'], 'Rivers').status, 'old');
});

test('nearNames finds spellings close to the old surname only', () => {
  assert.deepStrictEqual(E.nearNames('Dear Mrs Tayler', 'Taylor', 'Rivers'), ['Tayler']);
  assert.deepStrictEqual(E.nearNames('Sam Tailor', 'Taylor', 'Rivers'), ['Tailor']);
  assert.deepStrictEqual(E.nearNames('Dear Mrs Kowalska', 'Kowalski', ''), ['Kowalska']);
  assert.deepStrictEqual(E.nearNames('Dear Mr Taylor', 'Taylor', 'Rivers'), []);
  assert.deepStrictEqual(E.nearNames('Dear Sam Rivers', 'Taylor', 'Rivers'), []);
  assert.deepStrictEqual(E.nearNames('Dear Mrs Lee', 'Leo', ''), []);
  assert.deepStrictEqual(E.nearNames('Dear Mrs Baylis', 'Taylor', ''), []);
});

test('the demo inbox asks about one other spelling', () => {
  const msgs = Demo.build(Date.UTC(2026, 10, 1));
  const typo = msgs.filter((m) => /Tayler/.test(m.to));
  assert.ok(typo.length > 0);
});

test('nameInBody shows where the surname was found when there is no greeting', () => {
  const r = E.nameInBody('Your statement is ready.\nAccount holder: Ms S Taylor\nThanks', 'Taylor', 'Rivers');
  assert.deepStrictEqual(r, { status: 'old', greeting: '', line: 'Account holder: Ms S Taylor' });
});

test('double-barrelled surnames: one surname inside the other counts once', () => {
  // Going back: Smith-Ogden -> Ogden
  assert.strictEqual(E.nameStatus('Ms C Smith-Ogden', 'Smith-Ogden', 'Ogden'), 'old');
  assert.strictEqual(E.nameStatus('Ms C Smith Ogden', 'Smith-Ogden', 'Ogden'), 'old');
  assert.strictEqual(E.nameStatus('Ms C Ogden', 'Smith-Ogden', 'Ogden'), 'new');
  assert.strictEqual(E.nameInBody('Dear Ms Smith-Ogden,\nYour bill.', 'Smith-Ogden', 'Ogden').status, 'old');
  assert.strictEqual(E.nameInBody('Dear Ms Ogden,\nYour bill.', 'Smith-Ogden', 'Ogden').status, 'new');
  assert.strictEqual(E.nameInBody('Your bill.\nAccount holder: Catryn Smith-Ogden', 'Smith-Ogden', 'Ogden').status, 'old');
  // Adding a name: Ogden -> Smith-Ogden
  assert.strictEqual(E.nameStatus('Mrs Smith-Ogden', 'Ogden', 'Smith-Ogden'), 'new');
  assert.strictEqual(E.nameStatus('Mrs Ogden', 'Ogden', 'Smith-Ogden'), 'old');
  assert.strictEqual(E.nameInBody('Dear Mrs Smith-Ogden,\nYour bill.', 'Ogden', 'Smith-Ogden').status, 'new');
  assert.strictEqual(E.nameInBody('Dear Mrs Ogden,\nYour bill.', 'Ogden', 'Smith-Ogden').status, 'old');
  // Dropping the first half: Ogden-Smith -> Smith
  assert.strictEqual(E.nameStatus('C Ogden-Smith', 'Ogden-Smith', 'Smith'), 'old');
});

test('the person\'s own email address and first-name greetings are not a surname', () => {
  const credit = 'Hi there,\nYour score has changed.\nThis email was sent to catryn.ogden@gmail.com as part of your Credit Karma account.';
  assert.strictEqual(E.nameInBody(credit, 'Ogden-Dawes', 'Ogden').status, 'unknown');
  const linkedin = 'Hi Catryn,\nYou appeared in 9 searches.\nThis email was intended for Catryn (catryn.ogden@gmail.com). Unsubscribe: https://www.linkedin.com/e/ogden';
  assert.strictEqual(E.nameInBody(linkedin, 'Ogden-Dawes', 'Ogden').status, 'unknown');
  const r = E.nameInBody('Hi Catryn,\nYour order.\nDelivering to: Catryn Ogden-Dawes, 1 High St', 'Ogden-Dawes', 'Ogden');
  assert.strictEqual(r.status, 'old');
  assert.strictEqual(r.line, 'Delivering to: Catryn Ogden-Dawes, 1 High St');
});

test('the To line counts, and the old name wins when text and To line disagree', () => {
  assert.strictEqual(E.combineStatus('unknown', 'old'), 'old');
  assert.strictEqual(E.combineStatus('new', 'old'), 'old');
  assert.strictEqual(E.combineStatus('old', 'new'), 'old');
  assert.strictEqual(E.combineStatus('new', 'unknown'), 'new');
  assert.strictEqual(E.combineStatus('unknown', 'new'), 'new');
  assert.strictEqual(E.combineStatus('unknown', 'unknown'), 'unknown');
  assert.strictEqual(E.nameStatus(E.nameInTo('"Catryn Ogden-Dawes" <catryn.ogden@gmail.com>', 'catryn.ogden@gmail.com'), 'Ogden-Dawes', 'Ogden'), 'old');
});

test('a shop that only shows the old surname in the To line is found by the old-surname search', async () => {
  const now = Date.UTC(2026, 10, 18);
  const r = Gmail.create({ fetch: Demo.createFetch(now), getToken: () => 'x' });
  const acc = {};
  await r.readNewSenders(Gmail.surnameQuery('Taylor', now - 365 * 86400000), {
    domainOf: m => E.baseDomain(E.parseFrom(E.fromGmail(m).from).domain),
    onBatch: raw => E.groupOthers(raw.map(E.fromGmail), index, 'sample.inbox@example.com', acc)
  });
  const shop = acc['cornercellar.co.uk'];
  assert.ok(shop, 'shop not found');
  let body;
  await r.readFull([shop.lastId], m => { body = E.textFromPayload(m.payload); });
  const res = E.nameInBody(body, 'Taylor', 'Rivers');
  assert.strictEqual(res.status, 'unknown');
  assert.strictEqual(E.combineStatus(res.status, E.nameStatus(shop.toName, 'Taylor', 'Rivers')), 'old');
});
