/* Old Name Check -> organisations on the customer's change list.

   The Old Name Check (business-plans/old-name-check/tooling/old_name_check.py,
   run by hand) writes a scan file, reports/<id>/<date>.json. On the admin page
   we open that file for one customer (it never leaves the browser), open each
   page, tick the ones that are really her, and save one row per organisation
   (site) to her change list, source 'public_scan'.

   What we save is our own record, not Brave's search results, which Brave's API
   terms (3(b)) don't let us keep: the organisation, its category, who acts,
   what the page shows in our words (for example "old name and town"), the
   addresses we opened and confirmed, and dates. Never the page title or snippet.
   Delete the scan file afterwards (old_name_check.py --done <id>).

   Pure functions, no page or database code, so tests can run them in Node:
   node --test "admin/tests/*.test.cjs" */
(function (root) {
  'use strict';

  var PREFIX = 'web:';
  var WHO = { we: 1, you: 1, cant: 1 };
  /* What ties a page to her, in our words (old_name_check.py anchors). */
  var SHOWS = {
    towns: 'town', employers: 'employer', schools_clubs: 'school or club', usernames: 'username',
    current_surname: 'new surname', born: 'birth month and year', emails: 'contact details', phones: 'contact details'
  };
  var RANK = { we: 0, you: 1, cant: 2 };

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

  function hostOf(url) { return new URL(url).hostname.replace(/^www\./, ''); }

  /* The organisation for a site: a catalogue organisation whose domain is the
     site or a parent of it (uk.linkedin.com -> linkedin), else the site itself. */
  function orgFor(site, catalogue) {
    var orgs = (catalogue && catalogue.organisations) || [];
    var parts = site.split('.');
    for (var i = 0; i < parts.length - 1; i++) {
      var d = parts.slice(i).join('.');
      for (var j = 0; j < orgs.length; j++) {
        if ((orgs[j].domains || []).indexOf(d) !== -1) return { id: orgs[j].id, name: orgs[j].name, key: PREFIX + orgs[j].id };
      }
    }
    return { id: null, name: site, key: PREFIX + site.replace(/[^a-z0-9.-]/g, '') };
  }

  function showsText(page) {
    var bits = [];
    (page.anchors || []).forEach(function (a) { var w = SHOWS[a]; if (w && bits.indexOf(w) === -1) bits.push(w); });
    if (page.priority === 'high' && bits.indexOf('contact details') === -1) bits.push('contact details');
    var all = ['old name'].concat(bits);
    return all.length === 1 ? all[0] : all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1];
  }

  /* Which pages to offer for checking, following the scan's own report rules: no
     weak matches (name only), nothing about someone else, nothing already marked
     "not her", and for a common name only strong matches. Grouped by organisation.
     Returns { ok, error, scanId, scannedOn, orgs: [...], skipped, all: [normalised urls] }. */
  function readScan(scan, catalogue) {
    if (!scan || typeof scan !== 'object' || !Array.isArray(scan.items) || !scan.scanned_on) {
      return { ok: false, error: 'This isn\'t an Old Name Check scan file. Choose the .json file from reports/<id>/.' };
    }
    var byKey = {}, orgs = [], skipped = 0, all = [];
    scan.items.forEach(function (i) {
      var url = normaliseUrl(i && i.url);
      if (url) all.push(url);
      var show = url && i.confidence !== 'weak' && WHO[i.group] && i.review !== 'not_her' &&
        (!scan.common_name || i.confidence === 'strong');
      if (!show) { skipped += 1; return; }
      var site = hostOf(url);
      var o = orgFor(site, catalogue);
      var g = byKey[o.key];
      if (!g) {
        g = byKey[o.key] = { key: o.key, org_id: o.id, name: o.name, site: site, category: String(i.category || 'other'), who: i.group, action: String(i.action || ''), pages: [] };
        orgs.push(g);
      } else if (RANK[i.group] < RANK[g.who]) {
        g.who = i.group; g.category = String(i.category || 'other'); g.action = String(i.action || '');
      }
      /* title is only shown on the admin page to help find the page; it's never saved. */
      g.pages.push({ url: url, title: String(i.title || ''), confidence: i.confidence === 'strong' ? 'strong' : 'possible', shows: showsText(i) });
    });
    return { ok: true, scanId: String(scan.subject || ''), scannedOn: String(scan.scanned_on), orgs: orgs, skipped: skipped, all: all };
  }

  /* The key for an organisation's held row: pages that may show something private
     (religion, sexuality, health, a court case) wait there for her yes. */
  function heldKey(org) { return org.key + ':held'; }

  /* One change-list row for an organisation, from the pages Avi confirmed.
     existing: the row already on her list for this organisation, if any.
     held: these pages may show something private, so the row waits (status
     held) and nothing is sent until she says yes. Our "shows" words never
     name the private detail itself. */
  function rowFor(userId, org, confirmedPages, scan, today, existing, held) {
    var old = (existing && existing.detail) || {};
    var pages = (old.pages || []).slice();
    confirmedPages.forEach(function (p) {
      if (pages.some(function (q) { return q.url === p.url; })) return;
      var pg = { url: p.url, shows: p.shows, confirmed_on: today };
      if (held) pg.sensitive = true;
      pages.push(pg);
    });
    return {
      user_id: userId,
      item_key: held ? heldKey(org) : org.key,
      org_id: org.org_id,
      title: org.name,
      source: 'public_scan',
      phase: null,
      status: existing ? existing.status : held ? 'held' : 'to_do',
      next_step: org.action || null,
      detail: {
        site: org.site, category: org.category, who: org.who, pages: pages,
        found_on: old.found_on || scan.scannedOn, last_scan_on: scan.scannedOn, scan_id: scan.scanId
      }
    };
  }

  /* Rows on the list from an earlier scan whose confirmed pages are all missing
     from this one: gone, or no longer showing the old name. Only open ones. */
  function goneSince(existing, scan) {
    var seen = {};
    scan.all.forEach(function (u) { seen[u] = 1; });
    return (existing || []).filter(function (r) {
      var d = r.detail || {};
      var pages = d.pages || [];
      return r.source === 'public_scan' && (r.status === 'to_do' || r.status === 'asked') && pages.length &&
        (d.last_scan_on || '') < scan.scannedOn && !pages.some(function (p) { return seen[normaliseUrl(p.url)]; });
    });
  }

  var api = { PREFIX: PREFIX, normaliseUrl: normaliseUrl, heldKey: heldKey, orgFor: orgFor, showsText: showsText, readScan: readScan, rowFor: rowFor, goneSince: goneSince };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CMNOldNameImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
