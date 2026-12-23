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
    { url: 'https://www.192.com/people/jane-doe/leeds/?utm_source=x', site: '192.com', title: 'Jane Doe, Leeds', snippet: 'Lives at LS6 ***', category: 'broker', group: 'we', action: 'Opt-out form', confidence: 'strong', priority: 'high', anchors: ['towns'], review: 'to_check' },
    { url: 'https://uk.linkedin.com/in/janedoe', site: 'uk.linkedin.com', title: 'Jane Doe - Teacher', category: 'social', group: 'you', action: 'Change the name', confidence: 'strong', priority: 'normal', anchors: ['employers', 'towns'], review: 'to_check' },
    { url: 'https://www.linkedin.com/company/school/people', site: 'linkedin.com', title: 'School people', category: 'work', group: 'we', action: 'Ask the organisation', confidence: 'possible', priority: 'normal', anchors: ['employers'], review: 'to_check' },
    { url: 'https://example-news.co.uk/results', site: 'example-news.co.uk', title: 'Results', category: 'news', group: 'cant', action: 'Delisting', confidence: 'strong', anchors: [], review: 'to_check' },
    { url: 'https://genealogy.example/jane-doe-1901', site: 'genealogy.example', title: 'Jane Doe (1872-1931)', category: 'other', group: 'we', confidence: 'weak', review: 'to_check' },
    { url: 'https://hitched.co.uk/wedding/janeandjohn', site: 'hitched.co.uk', title: 'John Doe', category: 'wedding', group: 'none', confidence: 'weak', review: 'not_her' },
    { url: 'https://club.example/members', site: 'club.example', title: 'Members', category: 'other', group: 'we', confidence: 'possible', review: 'not_her' },
    { url: 'javascript:alert(1)', site: 'x', title: 'bad', category: 'other', group: 'we', confidence: 'strong', review: 'to_check' }
  ]
};
const catalogue = { organisations: [{ id: 'linkedin', name: 'LinkedIn', domains: ['linkedin.com'] }] };

test('normaliseUrl drops tracking, www and trailing slash, refuses other schemes', () => {
  assert.equal(imp.normaliseUrl('https://www.192.com/people/jane-doe/leeds/?utm_source=x&b=2&a=1'), 'https://192.com/people/jane-doe/leeds?a=1&b=2');
  assert.equal(imp.normaliseUrl('http://Example.com'), 'https://example.com/');
  assert.equal(imp.normaliseUrl('javascript:alert(1)'), null);
  assert.equal(imp.normaliseUrl('not a url'), null);
});

test('readScan groups pages by organisation and leaves out weak, someone else and bad links', () => {
  const r = imp.readScan(scan, catalogue);
  assert.equal(r.ok, true);
  assert.deepEqual(r.orgs.map(o => o.key), ['web:192.com', 'web:linkedin', 'web:example-news.co.uk']);
  assert.equal(r.skipped, 4);
  const li = r.orgs[1];
  assert.equal(li.org_id, 'linkedin');
  assert.equal(li.name, 'LinkedIn');
  assert.equal(li.pages.length, 2);
  assert.equal(li.who, 'we', 'the most we can do wins');
  assert.equal(r.orgs[0].pages[0].shows, 'old name, town and contact details');
  assert.equal(r.orgs[2].pages[0].shows, 'old name');
});

test('readScan with a common name offers strong matches only', () => {
  const r = imp.readScan(Object.assign({}, scan, { common_name: true }), catalogue);
  assert.deepEqual(r.orgs.map(o => o.pages.length), [1, 1, 1]);
});

test('readScan refuses a file that is not a scan', () => {
  assert.equal(imp.readScan({ hello: 1 }).ok, false);
  assert.equal(imp.readScan(null).ok, false);
});

test('rowFor saves our own record only: no page title or snippet', () => {
  const r = imp.readScan(scan, catalogue);
  const row = imp.rowFor('u1', r.orgs[0], r.orgs[0].pages, r, '2026-12-02');
  assert.equal(row.source, 'public_scan');
  assert.equal(row.item_key, 'web:192.com');
  assert.equal(row.status, 'to_do');
  assert.equal(row.next_step, 'Opt-out form');
  assert.deepEqual(row.detail.pages, [{ url: 'https://192.com/people/jane-doe/leeds', shows: 'old name, town and contact details', confirmed_on: '2026-12-02' }]);
  const text = JSON.stringify(row);
  assert.ok(!text.includes('Jane Doe, Leeds') && !text.includes('LS6'), 'nothing from Brave beyond the address');
});

test('rowFor on a re-scan keeps the status and earlier pages, adds new ones', () => {
  const r = imp.readScan(scan, catalogue);
  const existing = { status: 'asked', detail: { found_on: '2026-11-01', pages: [{ url: 'https://linkedin.com/in/old', shows: 'old name', confirmed_on: '2026-11-02' }] } };
  const row = imp.rowFor('u1', r.orgs[1], r.orgs[1].pages.slice(0, 1), r, '2026-12-02', existing);
  assert.equal(row.status, 'asked');
  assert.equal(row.detail.found_on, '2026-11-01');
  assert.equal(row.detail.pages.length, 2);
});

test('goneSince lists open rows from an earlier scan whose pages are no longer found', () => {
  const later = imp.readScan(Object.assign({}, scan, { scanned_on: '2027-01-01', items: scan.items.slice(1) }), catalogue);
  const existing = [
    { item_key: 'web:192.com', source: 'public_scan', status: 'to_do', detail: { last_scan_on: '2026-12-01', pages: [{ url: 'https://192.com/people/jane-doe/leeds' }] } },
    { item_key: 'web:linkedin', source: 'public_scan', status: 'asked', detail: { last_scan_on: '2026-12-01', pages: [{ url: 'https://uk.linkedin.com/in/janedoe' }] } },
    { item_key: 'web:gone.example', source: 'public_scan', status: 'done', detail: { last_scan_on: '2026-12-01', pages: [{ url: 'https://gone.example/' }] } },
    { item_key: 'passport', source: 'checklist', status: 'to_do' }
  ];
  assert.deepEqual(imp.goneSince(existing, later).map(r => r.item_key), ['web:192.com']);
});

test('rowFor with held: a separate row that waits for her yes', () => {
  const r = imp.readScan(scan, catalogue);
  const row = imp.rowFor('u1', r.orgs[0], r.orgs[0].pages, r, '2026-12-02', null, true);
  assert.equal(row.item_key, 'web:192.com:held');
  assert.equal(row.status, 'held');
  assert.equal(row.detail.pages[0].sensitive, true);
});
