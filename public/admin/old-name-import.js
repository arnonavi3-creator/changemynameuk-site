/* Old Name Check results -> rows for the customer's list (progress table).

   The Old Name Check (business-plans/old-name-check/tooling/old_name_check.py,
   run by hand) writes a scan file, reports/<id>/<date>.json. On the admin page
   we open that file for one customer, untick anything that isn't them, and add
   the rest to their list as source 'public_scan'.

   Pure functions, no page or database code, so tests can run them in Node:
   node --test "admin/tests/*.test.cjs" */
(function (root) {
  'use strict';

  var PREFIX = 'web:';
  var WHO = { we: 1, you: 1, cant: 1 };

  /* The same address with or without tracking, a trailing slash or "www." is one place. */
  function normaliseUrl(u) {
    var x;
    try { x = new URL(String(u)); } catch (e) { return null; }
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    var keep = [];
    x.searchParams.forEach(function (v, k) {
      if (!/^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|igshid$)/i.test(k)) keep.push([k, v]);
    });
    keep.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    var q = keep.map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); }).join('&');
    var host = x.hostname.toLowerCase().replace(/^www\./, '');
    var path = x.pathname.replace(/\/+$/, '') || '/';
    return 'https://' + host + path + (q ? '?' + q : '');
  }

  /* A short, stable key for a place: 'web:' + 16 hex characters of SHA-256 of
     the normalised address. Returns a Promise (Web Crypto). */
  function keyFor(url, subtle) {
    subtle = subtle || (root.crypto && root.crypto.subtle);
    var bytes = new TextEncoder().encode(normaliseUrl(url) || String(url));
    return subtle.digest('SHA-256', bytes).then(function (buf) {
      var a = new Uint8Array(buf), h = '';
      for (var i = 0; i < 8; i++) h += ('0' + a[i].toString(16)).slice(-2);
      return PREFIX + h;
    });
  }

  /* Which findings to offer, following the scan's own report rules: no weak
     matches (name only), nothing about someone else, nothing already marked
     "not her", and for a common name only strong matches.
     Returns { ok, error, scanId, scannedOn, offer: [...], skipped: n, all: [normalised urls] }. */
  function readScan(scan) {
    if (!scan || typeof scan !== 'object' || !Array.isArray(scan.items) || !scan.scanned_on) {
      return { ok: false, error: 'This isn\'t an Old Name Check scan file. Choose the .json file from reports/<id>/.' };
    }
    var offer = [], skipped = 0, all = [];
    scan.items.forEach(function (i) {
      var url = normaliseUrl(i && i.url);
      if (url) all.push(url);
      var show = url && i.confidence !== 'weak' && WHO[i.group] && i.review !== 'not_her' &&
        (!scan.common_name || i.confidence === 'strong');
      if (!show) { skipped += 1; return; }
      offer.push({
        url: url,
        site: String(i.site || new URL(url).hostname).replace(/^www\./, ''),
        page_title: String(i.title || '').slice(0, 200),
        category: String(i.category || 'other'),
        who: i.group,
        action: String(i.action || ''),
        confidence: i.confidence === 'strong' ? 'strong' : 'possible',
        priority: i.priority === 'high' ? 'high' : 'normal'
      });
    });
    return { ok: true, scanId: String(scan.subject || ''), scannedOn: String(scan.scanned_on), offer: offer, skipped: skipped, all: all };
  }

  /* One progress row for a finding. The page text (snippet) is never saved. */
  function rowFor(userId, key, f, scan) {
    return {
      user_id: userId,
      item_key: key,
      org_id: null,
      title: f.site,
      source: 'public_scan',
      phase: null,
      status: 'to_do',
      next_step: f.action || null,
      detail: {
        url: f.url, site: f.site, page_title: f.page_title, category: f.category, who: f.who,
        confidence: f.confidence, priority: f.priority, scanned_on: scan.scannedOn, scan_id: scan.scanId
      }
    };
  }

  /* Rows already on the list whose address isn't in this (later) scan at all:
     the page has gone or no longer mentions the old name. Only open ones. */
  function goneSince(existing, scan) {
    var seen = {};
    scan.all.forEach(function (u) { seen[u] = 1; });
    return (existing || []).filter(function (r) {
      var d = r.detail || {};
      return r.source === 'public_scan' && (r.status === 'to_do' || r.status === 'asked') &&
        d.url && !seen[normaliseUrl(d.url)] && (!d.scanned_on || d.scanned_on < scan.scannedOn);
    });
  }

  var api = { PREFIX: PREFIX, normaliseUrl: normaliseUrl, keyFor: keyFor, readScan: readScan, rowFor: rowFor, goneSince: goneSince };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CMNOldNameImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
