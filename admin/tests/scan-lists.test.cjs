/* Tests for public/admin/scan-lists.js. Run: node --test "admin/tests/*.test.cjs" */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const mod = { exports: {} };
new Function('module', 'exports', fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'admin', 'scan-lists.js'), 'utf8'))(mod, mod.exports);
const SL = mod.exports;

const idx = SL.index({ built: '2026-12-23', orgs: {
  barclays: { n: 'Barclays', s: 'checked', d: '2026-11-20', dom: ['barclays.co.uk', 'barclays.com'], m: [{ c: ['branch', 'online'], u: 'https://www.barclays.co.uk/help/name', pr: 'Marriage certificate', orig: 1, fee: 'Free' }] },
  'dwp-pip': { n: 'Personal Independence Payment (DWP)', s: 'checked', dom: ['dwp.gov.uk'] },
  'dwp-esa': { n: 'Employment and Support Allowance', s: 'checked', dom: ['dwp.gov.uk'] },
  'think-vintage': { n: 'Think Vintage Ltd', s: 'no instructions found yet' }
} });

test('find: catalogue id, then domain (with subdomains), then name', () => {
  assert.equal(SL.find(idx, { id: 'barclays' }), 'barclays');
  assert.equal(SL.find(idx, { id: 'x-email-barclays-co-uk', name: 'Something', domain: 'email.barclays.co.uk' }), 'barclays');
  assert.equal(SL.find(idx, { name: 'Think Vintage', domain: 'shopifyemail.com' }), 'think-vintage');
  assert.equal(SL.find(idx, { name: 'Unknown', domain: 'dwp.gov.uk' }), null, 'shared domain alone picks nothing');
  assert.equal(SL.find(idx, { name: 'Employment and Support Allowance', domain: 'dwp.gov.uk' }), 'dwp-esa');
  assert.equal(SL.find(idx, { name: 'Nobody', domain: 'nobody.example' }), null);
});

test('parsePasted reads the scanner\'s lines and keeps odd ones', () => {
  const items = SL.parsePasted('Barclays (barclays.co.uk): old name, "Dear Mrs Smith"\nThink Vintage (via platform) (shopifyemail.com): new name\nHMRC: not sure\n\nsomething odd');
  assert.equal(items.length, 4);
  assert.deepEqual(items[0], { id: '', name: 'Barclays', domain: 'barclays.co.uk', platform: false, name_used: 'old name', greeting: 'Dear Mrs Smith' });
  assert.equal(items[1].platform, true);
  assert.equal(items[1].name, 'Think Vintage');
  assert.equal(items[1].name_used, 'new name');
  assert.equal(items[2].domain, '');
  assert.equal(items[3].name, 'something odd');
  assert.equal(items[3].name_used, 'not sure');
  assert.equal(SL.withIds(idx, items)[0].id, 'barclays');
});

test('instructions shows method, proof and link, and escapes text', () => {
  const html = SL.instructions(idx.orgs.barclays);
  assert.match(html, /Branch, online/);
  assert.match(html, /href="https:\/\/www\.barclays\.co\.uk\/help\/name"/);
  assert.match(html, /Marriage certificate/);
  assert.match(html, /originals needed/);
  assert.match(SL.instructions(null), /Not in our database yet/);
  assert.match(SL.instructions(idx.orgs['think-vintage']), /No instructions found yet/);
  const bad = SL.instructions({ n: 'x', s: 'checked', m: [{ c: ['online'], u: 'javascript:alert(1)', pr: '<img src=x>' }] });
  assert.doesNotMatch(bad, /<img|href="javascript/);
});

test('dates read the British way, form links are links', () => {
  assert.equal(SL.ukDate('2026-11-17'), '17 Nov 2026');
  assert.match(SL.instructions({ n: 'x', s: 'checked', d: '2026-10-24', m: [{ c: ['post'], f: 'https://example.com/form.pdf' }] }), /Checked 24 Oct 2026[\s\S]*Download the form/);
});

test('readPaste copes with lost line breaks, the New Organisations label, and spots a cut-off paste', () => {
  const r = SL.readPaste('Organisations Riverside Dental (riversidedental.co.uk): old name, "Jane Doe-Smith" Airbnb (airbnb.com): not sure Amazon (and Prime) (amazon.co.uk): not sure Example Theatre (exampletheatre.it): old name, "Jane Doe-Smith"New Organisationsriversidedental.co.uk | Riverside Dental exampletheatre.it | Example Theatre northbakery.com | North Bakery shopsample.com | SS');
  assert.deepEqual(r.items.map((i) => [i.name, i.domain, i.name_used, i.greeting]), [
    ['Riverside Dental', 'riversidedental.co.uk', 'old name', 'Jane Doe-Smith'],
    ['Airbnb', 'airbnb.com', 'not sure', ''],
    ['Amazon (and Prime)', 'amazon.co.uk', 'not sure', ''],
    ['Example Theatre', 'exampletheatre.it', 'old name', 'Jane Doe-Smith']]);
  assert.equal(r.newOrgs.split('\n').length, 4);
  assert.equal(r.newOrgs.split('\n')[2], 'northbakery.com | North Bakery');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /2 of the new organisations .*cut short/);
  assert.match(SL.readPaste('Barclays (barclays.co.uk): old name', '', '3').warnings[0], /Netlify says 3/);
  assert.equal(SL.readPaste('Barclays (barclays.co.uk): old name\nHMRC: not sure').warnings.length, 0);
  assert.match(SL.readPaste('Barclays (barclays.co.uk): old name, "Dear Mrs Sm…').warnings.join(' '), /cut short|not sure/);
});

test('instructions.json carries who does it, and the box shows it', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'admin', 'instructions.json'), 'utf8'));
  const orgs = Object.values(data.orgs);
  assert.ok(orgs.every((o) => ['us', 'customer', 'checking'].includes(o.w) && o.wr));
  assert.equal(data.orgs['hm-passport-office'].w, 'customer', 'passport needs the original certificate');
  assert.ok(orgs.filter((o) => o.s !== 'checked').every((o) => o.w === 'checking'));
  assert.match(SL.instructions({ n: 'x', s: 'checked', w: 'us', wr: 'by email', m: [{ c: ['email'] }] }), /We do it[\s\S]*by email/);
});
