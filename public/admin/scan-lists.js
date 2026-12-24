/* Scanner lists and instructions on the admin page.

   - Finds each organisation in instructions.json (built by
     admin/tools/build_instructions.py from the private name change database):
     by catalogue id first, then by email domain, then by name.
   - Turns an old Netlify "scan-results" entry (the organisations field, one line
     per organisation, as the scanner wrote it) back into a list we can save.
   - Writes the "How to change it" box for one organisation.

   Pure functions, no page or database code, so tests can run them in Node:
   node --test "admin/tests/*.test.cjs" */
(function (root) {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function link(url, text) {
    return /^https?:\/\//i.test(url || '') ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(text || url) + '</a>' : esc(text || url || '');
  }
  function normName(s) {
    return String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/\b(the|ltd|limited|plc|uk|group)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function ukDate(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : String(iso || '');
  }
  function bareDomain(d) { return String(d || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/:?#].*$/, ''); }

  /* Domains shared by many organisations (gov.uk, dwp.gov.uk) can't pick one on their own. */
  function index(data) {
    var orgs = (data && data.orgs) || {};
    var byDomain = {}, byName = {};
    Object.keys(orgs).forEach(function (id) {
      var o = orgs[id];
      (o.dom || []).forEach(function (d) { (byDomain[d] = byDomain[d] || []).push(id); });
      var n = normName(o.n);
      if (n) (byName[n] = byName[n] || []).push(id);
    });
    return { built: data && data.built, orgs: orgs, byDomain: byDomain, byName: byName };
  }

  function find(idx, item) {
    if (!idx || !item) return null;
    if (item.id && idx.orgs[item.id]) return item.id;
    var byName = idx.byName[normName(item.name)];
    var d = bareDomain(item.domain);
    while (d && d.indexOf('.') !== -1) {
      var hits = idx.byDomain[d];
      if (hits && hits.length === 1) return hits[0];
      if (hits && byName) { var both = hits.filter(function (h) { return byName.indexOf(h) !== -1; }); if (both.length) return both[0]; }
      d = d.slice(d.indexOf('.') + 1);
    }
    return byName && byName.length === 1 ? byName[0] : null;
  }

  /* One line per organisation, as the scanner's helpLine() wrote it:
       Name (domain.co.uk): old name, "Dear Mrs Taylor"
       Name: not sure
     Lines that don't fit are kept with "not sure", so nothing is dropped. */
  var LINE = /^(.*?)(?:\s+\(([a-z0-9.-]+\.[a-z]{2,})\))?\s*:\s*(old name|new name|not sure)(?:\s*,\s*"(.*)")?\s*$/i;
  function parsePasted(text) {
    return String(text || '').split(/\r?\n/).map(function (l) { return l.replace(/^\s*[-*•]\s*/, '').trim(); }).filter(Boolean).slice(0, 500).map(function (l) {
      var m = l.match(LINE);
      if (!m) return { id: '', name: l.slice(0, 160), domain: '', platform: false, name_used: 'not sure', greeting: '' };
      var name = m[1].trim();
      return {
        id: '', name: name.replace(/\s*\(via platform\)$/i, '').slice(0, 160), domain: (m[2] || '').toLowerCase(),
        platform: /\(via platform\)$/i.test(name), name_used: m[3].toLowerCase(), greeting: (m[4] || '').slice(0, 160)
      };
    });
  }

  /* Fills in the catalogue id where we can, so instructions show and the weekly scan
     can tell known companies from new ones. */
  function withIds(idx, items) {
    return items.map(function (it) {
      var id = it.id || find(idx, it) || '';
      var out = {}; Object.keys(it).forEach(function (k) { out[k] = it[k]; });
      out.id = id;
      return out;
    });
  }

  function instructions(o) {
    if (!o) return '<div class="howto"><p class="fine">Not in our database yet. Find their name change page or ask them.</p></div>';
    var head = o.s === 'checked' ? 'Checked' + (o.d ? ' ' + esc(ukDate(o.d)) : '') : 'Not confirmed: ' + esc(o.s);
    var ms = o.m || [];
    var html = '<div class="howto"><p class="fine">' + head + (o.h && !ms.length ? ' · ' + link(o.h, 'Website') : '') + (o.src ? ' · ' + link(o.src, 'Their page') : '') + '</p>';
    if (!ms.length && o.s !== 'checked') html += '<p class="fine">No instructions found yet. Ask them directly, or look on their website.</p>';
    html += ms.map(function (m, n) {
      var rows = [];
      var how = (m.c || []).join(', ');
      rows.push(['How', (how ? how.charAt(0).toUpperCase() + how.slice(1) : 'Not stated') + (m.u ? ' · ' + link(m.u, 'Instructions') : '')]);
      if (m.f) rows.push(['Form', /^https?:\/\/\S+$/i.test(m.f) ? link(m.f, 'Download the form') : esc(m.f)]);
      if (m.pr) rows.push(['Proof', esc(m.pr)]);
      var docs = [];
      if (m.orig) docs.push('originals needed');
      if (m.cert) docs.push('certified copy accepted');
      if (m.sc === 'yes') docs.push('scan or photo accepted');
      if (m.sc === 'no') docs.push('no scans or photos');
      if (docs.length) rows.push(['Documents', esc(docs.join(', '))]);
      if (m.fee) rows.push(['Fee', esc(m.fee)]);
      if (m.t) rows.push(['Time', esc(m.t)]);
      if (m.p) rows.push(['Phone', esc(m.p)]);
      if (m.e) rows.push(['Email', /^[^\s@]+@[^\s@]+$/.test(m.e) ? '<a href="mailto:' + esc(m.e) + '">' + esc(m.e) + '</a>' : esc(m.e)]);
      if (m.a) rows.push(['Address', esc(m.a)]);
      return (ms.length > 1 ? '<p class="howto-n">Way ' + (n + 1) + '</p>' : '') + '<dl>' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
    }).join('');
    return html + '</div>';
  }

  var api = { index: index, find: find, parsePasted: parsePasted, withIds: withIds, instructions: instructions, normName: normName, ukDate: ukDate };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CMNScanLists = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
