/* Tests for public/admin/old-name-import.js (Old Name Check results -> the
   customer's list). Run: node --test "admin/tests/*.test.cjs" */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
/* A plain browser script with a CommonJS fallback. The site's package.json says
   "type": "module", so load it as CommonJS by hand (as scan/tests does). */
const mod = { exports: {} };
new Function('module', 'exports', fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'admin', 'old-name-import.js'), 'utf8'))(mod, mod.exports);
const imp = mod.exports;

/* A fictional person, shaped like old_name_check.py's scan file. */
const scan = {
  subject: 't99', scanned_on: '2026-12-01', version: 1, common_name: false,
  items: [
    { url: 'https://www.192.com/people/jane-doe/leeds/?utm_source=x', site: '192.com', title: 'Jane Doe, Leeds', snippet: 'Lives at LS6 ***', category: 'broker', group: 'we', action: 'Opt-out form', confidence: 'strong', priority: 'high', review: 'to_check' },
    { url: 'https://facebook.com/jane.doe.7', site: 'facebook.com', title: 'Jane Doe', category: 'social', group: 'you', action: 'Change the name', confidence: 'possible', priority: 'normal', review: 'to_check' },
    { url: 'https://example-news.co.uk/results', site: 'example-news.co.uk', title: 'Results', category: 'news', group: 'cant', action: 'Delisting', confidence: 'strong', priority: 'normal', review: 'to_check' },
    { url: 'https://genealogy.example/jane-doe-1901', site: 'genealogy.example', title: 'Jane Doe (1872-1931)', category: 'other', group: 'we', confidence: 'weak', review: 'to_check' },
    { url: 'https://hitched.co.uk/wedding/janeandjohn', site: 'hitched.co.uk', title: 'John Doe', category: 'wedding', group: 'none', confidence: 'weak', review: 'not_her' },
    { url: 'https://club.example/members', site: 'club.example', title: 'Members', category: 'other', group: 'we', confidence: 'possible', review: 'not_her' },
    { url: 'javascript:alert(1)', site: 'x', title: 'bad', category: 'other', group: 'we', confidence: 'strong', review: 'to_check' }
  ]
};

test('normaliseUrl drops tracking, www and trailing slash, refuses other schemes', () => {
  assert.equal(imp.normaliseUrl('https://www.192.com/people/jane-doe/leeds/?utm_source=x&b=2&a=1'), 'https://192.com/people/jane-doe/leeds?a=1&b=2');
  assert.equal(imp.normaliseUrl('http://Example.com'), 'https://example.com/');
  assert.equal(imp.normaliseUrl('javascript:alert(1)'), null);
  assert.equal(imp.normaliseUrl('not a url'), null);
});

test('readScan offers strong and possible findings only, never weak, about someone else, or bad links', () => {
  const r = imp.readScan(scan);
  assert.equal(r.ok, true);
  assert.deepEqual(r.offer.map(f => f.site), ['192.com', 'facebook.com', 'example-news.co.uk']);
  assert.equal(r.skipped, 4);
  assert.equal(r.offer[0].url, 'https://192.com/people/jane-doe/leeds');
  assert.equal(r.offer[0].who, 'we');
  assert.ok(!('snippet' in r.offer[0]), 'page text is never carried over');
});

test('readScan with a common name offers strong matches only', () => {
  const r = imp.readScan(Object.assign({}, scan, { common_name: true }));
  assert.deepEqual(r.offer.map(f => f.confidence), ['strong', 'strong']);
});

test('readScan refuses a file that is not a scan', () => {
  assert.equal(imp.readScan({ hello: 1 }).ok, false);
  assert.equal(imp.readScan(null).ok, false);
});

test('keyFor gives the same web: key for the same place', async () => {
  const subtle = globalThis.crypto.subtle;
  const a = await imp.keyFor('https://www.192.com/people/jane-doe/leeds/?utm_source=x', subtle);
  const b = await imp.keyFor('https://192.com/people/jane-doe/leeds', subtle);
  const c = await imp.keyFor('https://192.com/people/jane-doe/york', subtle);
  assert.match(a, /^web:[0-9a-f]{16}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('rowFor makes a public_scan row with the action as next step and no page text', () => {
  const r = imp.readScan(scan);
  const row = imp.rowFor('u1', 'web:0123456789abcdef', r.offer[0], r);
  assert.equal(row.source, 'public_scan');
  assert.equal(row.status, 'to_do');
  assert.equal(row.title, '192.com');
  assert.equal(row.next_step, 'Opt-out form');
  assert.deepEqual(Object.keys(row.detail).sort(), ['category', 'confidence', 'page_title', 'priority', 'scan_id', 'scanned_on', 'site', 'url', 'who']);
  assert.equal(row.detail.scanned_on, '2026-12-01');
});

test('goneSince lists open rows from an earlier scan whose page is no longer found', () => {
  const later = imp.readScan(Object.assign({}, scan, { scanned_on: '2027-01-01', items: scan.items.slice(1) }));
  const existing = [
    { item_key: 'web:a', source: 'public_scan', status: 'to_do', detail: { url: 'https://192.com/people/jane-doe/leeds', scanned_on: '2026-12-01' } },
    { item_key: 'web:b', source: 'public_scan', status: 'asked', detail: { url: 'https://facebook.com/jane.doe.7', scanned_on: '2026-12-01' } },
    { item_key: 'web:c', source: 'public_scan', status: 'done', detail: { url: 'https://gone.example/', scanned_on: '2026-12-01' } },
    { item_key: 'passport', source: 'checklist', status: 'to_do' }
  ];
  assert.deepEqual(imp.goneSince(existing, later).map(r => r.item_key), ['web:a']);
});
