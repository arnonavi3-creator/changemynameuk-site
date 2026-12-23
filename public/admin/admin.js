/* Admin: see every customer's progress. Only works for accounts listed in the
   admins table (row level security in supabase/schema.sql enforces this on
   the server; hiding things here is only for tidiness). */
(function () {
  'use strict';

  var A = window.CMNAccount;
  var $ = function (id) { return document.getElementById(id); };
  var customers = [];
  var STATUS = { to_do: 'To do', asked: 'Asked', done: 'Done', confirmed: 'Confirmed', not_needed: 'Not needed' };
  var HOW = {
    ticked: 'Customer ticked it', confirmation_email: 'Confirmation email found', new_name_in_email: 'Their email uses the new name',
    reply_from_org: 'Organisation told us', staff: 'We confirmed it'
  };
  var STAGE = { signed_up: 'Signed up', checklist: 'Has a checklist', scanned: 'Scanned inbox', in_progress: 'In progress', finished: 'Finished', paused: 'Paused' };
  var REASON = { marriage: 'Marriage', divorce: 'Divorce', other: 'Other' };
  var SOURCE = { checklist: 'Checklist', scanner: 'Inbox scan', public_scan: 'Old Name Check', admin: 'Us' };
  var WHO = { we: 'We do it', you: 'Customer does it', cant: 'Can\'t be removed' };
  var ONC = window.CMNOldNameImport;
  var NATION = { england: 'England', wales: 'Wales', scotland: 'Scotland', ni: 'Northern Ireland' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(v) { return v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function when(v) { return v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; }
  function fail(err) { $('load-error').textContent = 'Something went wrong: ' + (err && err.message ? err.message : err); $('load-error').hidden = false; }
  function db() { return A.client(); }
  function check(r) { if (r.error) throw r.error; return r.data; }

  A.mount($('acct-box'), {
    admin: true,
    title: 'Sign in',
    blurb: 'with your admin email. We\'ll email you a link.',
    signedIn: function (email) { return 'Signed in as ' + email + '.'; }
  });

  function start(user) {
    ['list', 'detail', 'not-admin', 'load-error'].forEach(function (id) { $(id).hidden = true; });
    if (!A.enabled) { $('off').hidden = false; return; }
    if (!user) return;
    db().from('admins').select('user_id').eq('user_id', user.id).maybeSingle().then(check).then(function (row) {
      if (!row) { $('not-admin').hidden = false; return; }
      return loadList().then(route);
    }).catch(fail);
  }

  /* ---------- list ---------- */

  function loadList() {
    return db().from('customer_overview').select('*').order('last_change', { ascending: false, nullsFirst: false }).then(check).then(function (rows) {
      customers = rows || [];
    });
  }

  function drawList() {
    var q = ($('q').value || '').trim().toLowerCase();
    var st = $('stage-filter').value;
    var rows = customers.filter(function (c) {
      if (st && c.stage !== st) return false;
      return !q || (c.email || '').toLowerCase().indexOf(q) !== -1 || (c.first_name || '').toLowerCase().indexOf(q) !== -1;
    });
    $('count').textContent = rows.length + ' of ' + customers.length + ' customer' + (customers.length === 1 ? '' : 's');
    $('rows').innerHTML = rows.map(function (c) {
      var finished = Number(c.done) + Number(c.confirmed);
      var pct = c.items ? Math.round(finished / c.items * 100) : 0;
      return '<tr class="click" data-id="' + esc(c.id) + '" tabindex="0">' +
        '<td><b>' + esc(c.first_name || c.email) + '</b>' + (c.first_name ? '<span class="sub">' + esc(c.email) + '</span>' : '') +
        '<span class="sub">Joined ' + esc(day(c.created_at)) + '</span></td>' +
        '<td>' + esc(REASON[c.reason] || '') + (c.event_date ? '<span class="sub">' + esc(day(c.event_date)) + '</span>' : '') + '</td>' +
        '<td>' + esc(STAGE[c.stage] || c.stage) + '</td>' +
        '<td><span class="bar"><span data-pct="' + pct + '"></span></span>' + finished + ' of ' + c.items + '</td>' +
        '<td class="num">' + c.to_do + '</td><td class="num">' + c.asked + '</td><td class="num">' + c.done + '</td><td class="num">' + c.confirmed + '</td>' +
        '<td>' + esc(when(c.last_change || c.last_seen_at)) + '</td></tr>';
    }).join('') || '<tr><td colspan="9" class="fine">No customers yet.</td></tr>';
    /* Widths set from script: the page's security policy blocks inline styles. */
    $('rows').querySelectorAll('[data-pct]').forEach(function (el) { el.style.width = el.getAttribute('data-pct') + '%'; });
  }

  $('q').addEventListener('input', drawList);
  $('stage-filter').addEventListener('change', drawList);
  function open(e) {
    var tr = e.target.closest && e.target.closest('tr[data-id]');
    if (!tr || (e.type === 'keydown' && e.key !== 'Enter')) return;
    location.hash = 'c=' + tr.getAttribute('data-id');
  }
  $('rows').addEventListener('click', open);
  $('rows').addEventListener('keydown', open);
  $('back').addEventListener('click', function (e) { e.preventDefault(); location.hash = ''; });
  window.addEventListener('hashchange', route);

  function route() {
    if (!A.user()) return;
    var m = location.hash.match(/^#c=([0-9a-f-]{36})$/);
    if (m) { $('list').hidden = true; $('detail').hidden = false; drawDetail(m[1]); }
    else { $('detail').hidden = true; $('list').hidden = false; drawList(); }
  }

  /* ---------- one customer ---------- */

  function drawDetail(id) {
    var body = $('detail-body');
    body.innerHTML = '<p class="fine">Loading…</p>';
    Promise.all([
      db().from('profiles').select('*').eq('id', id).single(),
      db().from('progress').select('*').eq('user_id', id).order('phase', { ascending: true, nullsFirst: false }).order('title'),
      db().from('checklists').select('answers, item_count, updated_at').eq('user_id', id).maybeSingle(),
      db().from('events').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(60),
      /* Notes live in admin_notes (admins only), not on the customer's own profile row. */
      db().from('admin_notes').select('note').eq('user_id', id).maybeSingle()
    ]).then(function (r) {
      var p = check(r[0]), items = check(r[1]) || [], cl = check(r[2]), ev = check(r[3]) || [], note = check(r[4]);
      /* Steps that dropped off the customer's list go last. */
      items.sort(function (x, y) { return (x.status === 'not_needed') - (y.status === 'not_needed'); });
      var title = {};
      items.forEach(function (i) { title[i.item_key] = i.title; });
      var live = items.filter(function (i) { return i.status !== 'not_needed'; });
      var count = function (s) { return live.filter(function (i) { return i.status === s; }).length; };

      var html = '<h2>' + esc(p.first_name || p.email) + '</h2>' +
        '<div class="facts">' +
        fact('Email', p.email) + fact('Reason', REASON[p.reason]) + fact('Where', NATION[p.nation]) +
        fact('Wedding or divorce date', day(p.event_date)) + fact('Old surname', p.old_surname) + fact('New surname', p.new_surname) +
        fact('Joined', day(p.created_at)) + fact('Last seen', when(p.last_seen_at)) +
        fact('Progress', (count('done') + count('confirmed')) + ' of ' + live.length + ' done (' + count('confirmed') + ' confirmed, ' + count('asked') + ' asked)') +
        '</div>' +
        '<label for="stage"><b>Stage</b></label> <select id="stage">' + Object.keys(STAGE).map(function (k) {
          return '<option value="' + k + '"' + (p.stage === k ? ' selected' : '') + '>' + STAGE[k] + '</option>';
        }).join('') + '</select>' +
        '<h2>Notes</h2><textarea id="notes" placeholder="Only admins can see these notes">' + esc((note && note.note) || '') + '</textarea>' +
        '<div class="notes-row"><button type="button" class="ghost-btn" id="save-notes">Save notes and stage</button><span id="saved" class="fine" role="status"></span></div>';

      html += '<h2>Organisations and steps</h2>' + (live.length ? '' : '<p class="fine">Nothing saved yet.</p>') +
        '<div class="tbl"><table class="admin-table"><thead><tr><th>Organisation or step</th><th>From</th><th>Status</th><th>Since</th><th>How confirmed</th><th>Name in their latest email</th></tr></thead><tbody>' +
        items.map(function (i) {
          var d = i.source === 'public_scan' && i.detail ? i.detail : null;
          return '<tr><td><b>' + esc(i.title) + '</b>' + (i.org_id && i.org_id !== i.item_key ? '<span class="sub">' + esc(i.org_id) + '</span>' : '') +
            (d ? '<span class="sub">' + safeLink(d.url, d.page_title || d.url) + '</span><span class="sub">' + esc(WHO[d.who] || '') +
              (d.confidence === 'possible' ? ' · possible match' : '') + (i.next_step ? ' · ' + esc(i.next_step) : '') + '</span>' : '') + '</td>' +
            '<td>' + esc(SOURCE[i.source] || i.source) + '</td>' +
            '<td><select data-key="' + esc(i.item_key) + '" aria-label="Status for ' + esc(i.title) + '">' + Object.keys(STATUS).map(function (k) {
              return '<option value="' + k + '"' + (i.status === k ? ' selected' : '') + '>' + STATUS[k] + '</option>';
            }).join('') + '</select></td>' +
            '<td>' + esc(day(i.status_on)) + '</td>' +
            '<td>' + esc(HOW[i.confirmed_how] || '') + '</td>' +
            '<td>' + (i.name_in_use === 'old' ? '<span class="pill old">Old name</span>' : i.name_in_use === 'new' ? '<span class="pill done">New name</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';

      html += '<h2>Add Old Name Check results</h2>' +
        '<p class="fine">Choose the scan file for this customer: the <code>.json</code> next to the report in <code>business-plans/old-name-check/reports/&lt;id&gt;/</code>. ' +
        'Weak matches and anything about someone else are left out. Untick anything that isn\'t them. Nothing is added until you press the button. The page text is never saved, only the address, site and what to do.</p>' +
        '<input type="file" id="onc-file" accept=".json,application/json"><div id="onc-preview"></div>';

      if (cl) html += '<h2>Checklist answers</h2><p class="answers">' + esc(describe(cl.answers)) + '<br>Saved ' + esc(when(cl.updated_at)) + ', ' + esc(cl.item_count) + ' steps.</p>';

      html += '<h2>History</h2><ul class="timeline">' + ev.map(function (e) {
        var t;
        if (e.kind === 'signed_up') t = 'Signed up';
        else if (e.kind === 'checklist_saved') t = 'Saved checklist answers';
        else if (e.kind === 'status_changed') t = esc(title[e.item_key] || e.item_key) + ': ' + esc(STATUS[e.from_status] || 'new') + ' → <b>' + esc(STATUS[e.to_status] || e.to_status) + '</b>' +
          (e.detail && e.detail.how ? ' (' + esc(HOW[e.detail.how] || e.detail.how) + ')' : '') + (e.detail && e.detail.by_admin ? ' by us' : '');
        else t = esc(e.kind);
        return '<li><time>' + esc(when(e.created_at)) + '</time>' + t + '</li>';
      }).join('') + '</ul>';

      body.innerHTML = html;
      $('save-notes').addEventListener('click', function () {
        Promise.all([
          db().from('admin_notes').upsert({ user_id: id, note: $('notes').value }, { onConflict: 'user_id' }).then(check),
          db().from('profiles').update({ stage: $('stage').value }).eq('id', id).then(check)
        ]).then(function () {
          $('saved').textContent = 'Saved.';
          return loadList();
        }).catch(fail);
      });
      $('onc-file').addEventListener('change', function (e) { previewScan(id, items, e.target.files && e.target.files[0]); });
      body.querySelectorAll('select[data-key]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          var s = sel.value;
          var fields = { status: s };
          if (s === 'done' || s === 'confirmed') fields.confirmed_how = 'staff';
          db().from('progress').update(fields).eq('user_id', id).eq('item_key', sel.getAttribute('data-key')).then(check)
            .then(function () { return loadList(); }).then(function () { drawDetail(id); }).catch(fail);
        });
      });
    }).catch(fail);
  }

  /* ---------- Old Name Check results ---------- */

  function safeLink(url, text) {
    return /^https?:\/\//i.test(url || '') ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(text) + '</a>' : esc(text);
  }

  function previewScan(id, items, file) {
    var out = $('onc-preview');
    out.innerHTML = '';
    if (!file) return;
    if (!ONC) { out.innerHTML = '<p class="error">The import script didn\'t load. Reload the page.</p>'; return; }
    if (file.size > 5e6) { out.innerHTML = '<p class="error">That file is too big to be a scan file.</p>'; return; }
    var reader = new FileReader();
    reader.onload = function () {
      var scan;
      try { scan = ONC.readScan(JSON.parse(reader.result)); } catch (err) { scan = { ok: false, error: 'That file isn\'t valid JSON.' }; }
      if (!scan.ok) { out.innerHTML = '<p class="error">' + esc(scan.error) + '</p>'; return; }
      Promise.all(scan.offer.map(function (f) { return ONC.keyFor(f.url); })).then(function (keys) {
        var have = {};
        items.forEach(function (i) { have[i.item_key] = i; });
        var gone = ONC.goneSince(items, scan);
        var fresh = 0;
        var html = '<p><b>Scan ' + esc(scan.scanId) + ', ' + esc(day(scan.scannedOn)) + ':</b> ' + scan.offer.length + ' to check, ' + scan.skipped + ' left out (weak, someone else, or no usable address).</p>';
        if (scan.offer.length) {
          html += '<div class="tbl"><table class="admin-table"><thead><tr><th>Add</th><th>Place</th><th>Who acts</th><th>Match</th></tr></thead><tbody>' +
            scan.offer.map(function (f, n) {
              var on = have[keys[n]];
              if (!on) fresh += 1;
              return '<tr><td>' + (on ? '<span class="fine">On the list</span>' : '<input type="checkbox" data-onc="' + n + '" checked aria-label="Add ' + esc(f.site) + '">') + '</td>' +
                '<td><b>' + esc(f.site) + '</b><span class="sub">' + safeLink(f.url, f.page_title || f.url) + '</span><span class="sub">' + esc(f.action) + '</span></td>' +
                '<td>' + esc(WHO[f.who]) + '</td><td>' + (f.confidence === 'strong' ? 'Strong' : 'Possible (they\'ll be asked "Is this you?")') + (f.priority === 'high' ? '<span class="sub">Shows contact details</span>' : '') + '</td></tr>';
            }).join('') + '</tbody></table></div>';
        }
        if (gone.length) {
          html += '<p><b>No longer found in this scan:</b> tick to mark them confirmed (by us).</p><ul class="onc-gone">' + gone.map(function (r, n) {
            return '<li><label><input type="checkbox" data-gone="' + n + '" checked> ' + esc(r.title) + ' <span class="fine">' + esc((r.detail && r.detail.page_title) || '') + '</span></label></li>';
          }).join('') + '</ul>';
        }
        if (!fresh && !gone.length) html += '<p class="fine">Nothing new to add from this file.</p>';
        else html += '<div class="notes-row"><button type="button" class="ghost-btn" id="onc-add">Save to their list</button><span id="onc-saved" class="fine" role="status"></span></div>';
        out.innerHTML = html;
        var btn = $('onc-add');
        if (!btn) return;
        btn.addEventListener('click', function () {
          var rows = [];
          out.querySelectorAll('input[data-onc]:checked').forEach(function (b) {
            var n = Number(b.getAttribute('data-onc'));
            rows.push(ONC.rowFor(id, keys[n], scan.offer[n], scan));
          });
          var goneKeys = [];
          out.querySelectorAll('input[data-gone]:checked').forEach(function (b) { goneKeys.push(gone[Number(b.getAttribute('data-gone'))].item_key); });
          if (!rows.length && !goneKeys.length) { $('onc-saved').textContent = 'Nothing ticked.'; return; }
          btn.disabled = true;
          var jobs = [];
          /* ignoreDuplicates: a place already on the list keeps its status. */
          if (rows.length) jobs.push(db().from('progress').upsert(rows, { onConflict: 'user_id,item_key', ignoreDuplicates: true }).then(check));
          if (goneKeys.length) jobs.push(db().from('progress').update({ status: 'confirmed', confirmed_how: 'staff' }).eq('user_id', id).in('item_key', goneKeys).then(check));
          Promise.all(jobs).then(function () { return loadList(); }).then(function () { drawDetail(id); }).catch(function (err) { btn.disabled = false; fail(err); });
        });
      }).catch(fail);
    };
    reader.readAsText(file);
  }

  function fact(label, value) { return '<div><b>' + esc(label) + '</b>' + (value ? esc(value) : '<span class="fine">Not given</span>') + '</div>'; }

  function describe(a) {
    if (!a) return '';
    var parts = [];
    ['reason', 'name', 'order', 'nation', 'stage', 'trip', 'wedding'].forEach(function (k) { if (a[k]) parts.push(k + ': ' + a[k]); });
    ['docs', 'life', 'accts'].forEach(function (k) { if (a[k] && a[k].length) parts.push(k + ': ' + a[k].join(', ')); });
    return parts.join('; ');
  }

  A.ready.then(start);
  A.onChange(start);
})();
