/* Admin: see every customer's progress. Only works for accounts listed in the
   admins table (row level security in supabase/schema.sql enforces this on
   the server; hiding things here is only for tidiness). */
(function () {
  'use strict';

  var A = window.CMNAccount;
  var $ = function (id) { return document.getElementById(id); };
  var customers = [];
  var STATUS = { to_do: 'To do', asked: 'Asked', done: 'Done', confirmed: 'Confirmed', not_needed: 'Not needed', held: 'Waiting for their yes' };
  var HOW = {
    ticked: 'Customer ticked it', confirmation_email: 'Confirmation email found', new_name_in_email: 'Their email uses the new name',
    reply_from_org: 'Organisation told us', staff: 'We confirmed it'
  };
  var STAGE = { signed_up: 'Signed up', checklist: 'Has a checklist', scanned: 'Scanned inbox', in_progress: 'In progress', finished: 'Finished', paused: 'Paused' };
  var REASON = { marriage: 'Marriage', divorce: 'Divorce', other: 'Other' };
  /* Where each change on the list came from. customer_message (a text or a
     photo of a letter) has no intake yet: the label is ready for it. */
  var SOURCE = { checklist: 'Checklist', scanner: 'Inbox scan', public_scan: 'Public scan', customer_message: 'Customer message', admin: 'Us' };
  var WHO = { we: 'We do it', you: 'Customer does it', cant: 'Can\'t be removed' };
  var ONC = window.CMNOldNameImport;
  var SL = window.CMNScanLists;
  var lists = [];
  var NAME_USED = { 'old name': 'Old name', 'new name': 'New name', 'not sure': 'Not sure' };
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
    ['list', 'detail', 'scan-detail', 'not-admin', 'load-error'].forEach(function (id) { $(id).hidden = true; });
    if (!A.enabled) { $('off').hidden = false; return; }
    if (!user) return;
    db().from('admins').select('user_id').eq('user_id', user.id).maybeSingle().then(check).then(function (row) {
      if (!row) { $('not-admin').hidden = false; return; }
      return loadList().then(route);
    }).catch(fail);
  }

  /* ---------- list ---------- */

  function loadList() {
    return Promise.all([
      db().from('customer_overview').select('*').order('last_change', { ascending: false, nullsFirst: false }).then(check),
      /* Before supabase/2026-12-scan-lists.sql is run the table doesn't exist: show the customers anyway. */
      db().from('scan_lists').select('id, created_at, email, user_id, item_count, items, source, handled_at').order('created_at', { ascending: false }).limit(500)
        .then(function (r) { if (r.error) { listsError = r.error.message; return []; } listsError = ''; return r.data || []; })
    ]).then(function (r) {
      customers = r[0] || [];
      lists = r[1] || [];
    });
  }
  var listsError = '';

  /* ---------- scanner lists ---------- */

  var instr = null;
  function loadInstructions() {
    if (instr) return Promise.resolve(instr);
    return fetch('/admin/instructions.json').then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; }).then(function (d) { instr = SL.index(d); return instr; });
  }

  function customerName(uid) {
    var c = customers.filter(function (x) { return x.id === uid; })[0];
    return c ? (c.first_name || c.email) : '';
  }

  function drawLists() {
    var all = $('show-handled').checked;
    var rows = lists.filter(function (l) { return all || !l.handled_at; });
    var open = lists.filter(function (l) { return !l.handled_at; }).length;
    $('scan-count').textContent = listsError ? '' : open + ' to deal with, ' + lists.length + ' in all';
    if (listsError) {
      $('scan-rows').innerHTML = '<tr><td colspan="6" class="error">Lists can\'t load yet: run <code>supabase/2026-12-scan-lists.sql</code> in the Supabase SQL editor. (' + esc(listsError) + ')</td></tr>';
      return;
    }
    $('scan-rows').innerHTML = rows.map(function (l) {
      var old = (l.items || []).filter(function (i) { return i.name_used === 'old name'; }).length;
      return '<tr class="click" data-list="' + esc(l.id) + '" tabindex="0">' +
        '<td>' + esc(when(l.created_at)) + (l.source === 'netlify' ? '<span class="sub">From Netlify</span>' : '') + '</td>' +
        '<td><b>' + esc(l.email) + '</b></td>' +
        '<td class="num">' + esc(l.item_count) + '</td><td class="num">' + old + '</td>' +
        '<td>' + (l.user_id ? esc(customerName(l.user_id) || 'Yes') : '<span class="fine">No account</span>') + '</td>' +
        '<td>' + (l.handled_at ? esc(day(l.handled_at)) : '<span class="pill asked">To do</span>') + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="fine">' + (lists.length ? 'All lists dealt with.' : 'No lists yet.') + '</td></tr>';
  }

  $('show-handled').addEventListener('change', drawLists);
  function openList(e) {
    var tr = e.target.closest && e.target.closest('tr[data-list]');
    if (!tr || (e.type === 'keydown' && e.key !== 'Enter')) return;
    location.hash = 'l=' + tr.getAttribute('data-list');
  }
  $('scan-rows').addEventListener('click', openList);
  $('scan-rows').addEventListener('keydown', openList);
  document.querySelectorAll('.back-link').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); location.hash = ''; }); });

  /* One organisation from a scanner list, with how to change the name there. */
  /* Who makes the change with this organisation for this customer. It starts from our
     rule (admin/tools/build_instructions.py: original documents, in person, or an app or
     account sign-in -> the customer; email or letter -> us; not checked -> we're
     checking). A choice made here is saved on the list and wins over the rule. */
  var WHO_LIST = { us: 'We do it', customer: 'Customer does it', checking: 'We\'re checking' };
  function ruleFor(it, idx) {
    var id = SL.find(idx, it);
    var o = id ? idx.orgs[id] : null;
    return o && WHO_LIST[o.w] ? { w: o.w, why: o.wr } : { w: 'checking', why: o ? 'we are still checking this organisation' : 'not in our database yet' };
  }
  function whoOf(it, idx) { return WHO_LIST[it.who] ? it.who : ruleFor(it, idx).w; }
  function whoSelect(it, idx, n) {
    var who = whoOf(it, idx), rule = ruleFor(it, idx);
    return '<select class="who-' + who + '" data-who="' + n + '" aria-label="Who does it for ' + esc(it.name) + '">' + Object.keys(WHO_LIST).map(function (k) {
      return '<option value="' + k + '"' + (k === who ? ' selected' : '') + '>' + WHO_LIST[k] + '</option>';
    }).join('') + '</select><span class="sub">' + (WHO_LIST[it.who] && it.who !== rule.w ? 'Changed by us. Rule says: ' + esc(WHO_LIST[rule.w].toLowerCase()) + ', ' + esc(rule.why) : esc(rule.why.charAt(0).toUpperCase() + rule.why.slice(1))) + '</span>';
  }
  /* One row per organisation: who it is, the name in its latest email, who does the
     change (a column of its own, so it reads at a glance), and what's needed. */
  function listItemHtml(it, idx, n) {
    var id = SL.find(idx, it);
    var o = id ? idx.orgs[id] : null;
    var m = o && o.m && o.m[0];
    var need = m ? esc(((m.c || []).join(', ') || 'Method not stated').replace(/^./, function (c) { return c.toUpperCase(); })) + (m.pr ? '<span class="sub">Proof: ' + esc(m.pr.length > 140 ? m.pr.slice(0, 140) + '…' : m.pr) + '</span>' : '')
      : '<span class="fine">' + (o ? 'No instructions yet' : 'Not in our database yet') + '</span>';
    return '<tr><td><b>' + esc(it.name) + '</b>' + (it.domain ? '<span class="sub">' + esc(it.domain) + (it.platform ? ' · via a shop platform' : '') + '</span>' : '') + '</td>' +
      '<td>' + (it.name_used === 'old name' ? '<span class="pill old">Old name</span>' : it.name_used === 'new name' ? '<span class="pill done">New name</span>' : '<span class="pill">Not sure</span>') +
      (it.greeting ? '<span class="sub">"' + esc(it.greeting) + '"</span>' : '') + '</td>' +
      '<td>' + whoSelect(it, idx, n) + '</td>' +
      '<td>' + need + (o ? '<details class="howto-box"><summary>Full instructions</summary>' + SL.instructions(o) + '</details>' : '') + '</td></tr>';
  }

  function whoCounts(items, idx) {
    var c = { us: 0, customer: 0, checking: 0 };
    items.forEach(function (it) { c[whoOf(it, idx)] += 1; });
    return 'We do ' + c.us + ' · Customer does ' + c.customer + ' · We\'re checking ' + c.checking;
  }

  function drawScanList(listId) {
    var body = $('scan-detail-body');
    body.innerHTML = '<p class="fine">Loading…</p>';
    Promise.all([db().from('scan_lists').select('*').eq('id', listId).single(), loadInstructions()]).then(function (r) {
      var l = check(r[0]), idx = r[1];
      var items = (l.items || []).map(function (it, n) { var c = {}; Object.keys(it).forEach(function (k) { c[k] = it[k]; }); c._n = n; return c; }).sort(function (a, b) {
        var rank = { 'old name': 0, 'not sure': 1, 'new name': 2 };
        return (rank[a.name_used] - rank[b.name_used]) || String(a.name).localeCompare(String(b.name));
      });
      var found = items.filter(function (it) { return SL.find(idx, it); }).length;
      var html = '<h2>List from ' + esc(l.email) + '</h2><div class="facts">' +
        fact('Sent', when(l.created_at) + (l.source === 'netlify' ? ' (copied from Netlify)' : '')) + fact('Email', l.email) +
        fact('Old surname', l.old_surname) + fact('New surname', l.new_surname) +
        fact('Organisations', l.item_count + ' (' + found + ' in our database)') +
        '<div><b>Customer account</b>' + (l.user_id ? '<a href="#c=' + esc(l.user_id) + '">' + esc(customerName(l.user_id) || 'Open') + '</a>' : '<span class="fine">None with this email</span>') + '</div>' +
        '</div>' +
        '<label for="list-note"><b>Notes</b></label><textarea id="list-note" placeholder="Only admins can see these notes">' + esc(l.admin_note || '') + '</textarea>' +
        '<div class="notes-row"><label class="inline-check"><input type="checkbox" id="list-handled"' + (l.handled_at ? ' checked' : '') + '> We\'ve dealt with this list</label>' +
        '<button type="button" class="ghost-btn" id="save-list">Save</button><span id="list-saved" class="fine" role="status"></span></div>' +
        '<h2>Organisations</h2><p class="fine">Old name first. "Who does it" follows our rule (original documents, in person, or an app or account sign-in: the customer; email or letter: us). Change any row and it saves straight away. Instructions come from our name change database' + (idx.built ? ' (copy of ' + esc(day(idx.built)) + ')' : '') + '.</p>' +
        '<p id="who-counts" class="who-counts">' + esc(whoCounts(l.items || [], idx)) + '</p>' +
        '<div class="tbl"><table class="admin-table list-table"><thead><tr><th>Organisation</th><th>Name in their latest email</th><th>Who does it</th><th>How, and what\'s needed</th></tr></thead><tbody>' +
        items.map(function (it) { return listItemHtml(it, idx, it._n); }).join('') + '</tbody></table></div>';
      if (l.new_organisations) html += '<h2>Not on our list yet</h2><pre class="new-orgs">' + esc(l.new_organisations) + '</pre>';
      html += '<h2>Fix this list</h2><details class="add-list"><summary>Replace the organisations</summary>' +
        '<p class="fine">Paste the whole Organisations box from the Netlify entry (open the entry itself, not the list view). This replaces the organisations and new organisations above, and resets "Who does it" to our rule.</p>' +
        '<label for="fix-count">Count (from the entry, optional)</label><input type="number" id="fix-count" min="1" max="500">' +
        '<label for="fix-orgs">Organisations</label><textarea id="fix-orgs" rows="8"></textarea>' +
        '<label for="fix-new-orgs">New organisations (optional)</label><textarea id="fix-new-orgs" rows="3"></textarea>' +
        '<div id="fix-preview" class="add-preview" role="status"></div>' +
        '<div class="notes-row"><button type="button" class="ghost-btn" id="fix-save">Replace the organisations</button></div></details>' +
        '<div class="notes-row"><button type="button" class="ghost-btn danger" id="delete-list">Delete this list</button></div>';
      body.innerHTML = html;
      var readFix = function () { return SL.readPaste($('fix-orgs').value, $('fix-new-orgs').value, $('fix-count').value); };
      ['fix-orgs', 'fix-new-orgs', 'fix-count'].forEach(function (k) {
        $(k).addEventListener('input', function () { $('fix-preview').innerHTML = $('fix-orgs').value.trim() ? previewHtml(readFix(), idx) : ''; });
      });
      $('fix-save').addEventListener('click', function () {
        var fx = readFix();
        if (!fx.items.length) { $('fix-preview').innerHTML = '<p class="warn">Paste the organisations first.</p>'; return; }
        if (fx.warnings.length && !window.confirm('This list has warnings (see above). Replace anyway?')) return;
        db().from('scan_lists').update({ items: SL.withIds(idx, fx.items), new_organisations: fx.newOrgs || null }).eq('id', l.id).then(check)
          .then(function () { return loadList(); }).then(function () { drawScanList(l.id); }).catch(fail);
      });
      $('delete-list').addEventListener('click', function () {
        if (!window.confirm('Delete this list from ' + l.email + '? This can\'t be undone.')) return;
        db().from('scan_lists').delete().eq('id', l.id).then(check)
          .then(function () { return loadList(); }).then(function () { location.hash = ''; }).catch(fail);
      });
      body.querySelectorAll('select[data-who]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          var all = (l.items || []).slice();
          var n = Number(sel.getAttribute('data-who'));
          var c = {}; Object.keys(all[n]).forEach(function (k) { c[k] = all[n][k]; });
          c.who = sel.value;
          all[n] = c;
          db().from('scan_lists').update({ items: all }).eq('id', l.id).then(check).then(function () { l.items = all; sel.className = 'who-' + sel.value; $('who-counts').textContent = whoCounts(all, idx); }).catch(fail);
        });
      });
      $('save-list').addEventListener('click', function () {
        var handled = $('list-handled').checked;
        db().from('scan_lists').update({ admin_note: $('list-note').value, handled_at: handled ? (l.handled_at || new Date().toISOString()) : null })
          .eq('id', l.id).then(check).then(function () { $('list-saved').textContent = 'Saved.'; return loadList(); }).catch(fail);
      });
    }).catch(fail);
  }

  /* An old Netlify scan-results entry, copied in by hand. A preview shows what will be
     saved, and warns when the paste looks cut short. */
  function previewHtml(r, idx) {
    var found = r.items.filter(function (it) { return SL.find(idx, it); }).length;
    var newCount = r.newOrgs ? r.newOrgs.split('\n').length : 0;
    return (r.items.length ? '<p><b>' + r.items.length + ' organisation' + (r.items.length === 1 ? '' : 's') + '</b> (' + found + ' in our database)' +
      (newCount ? ', ' + newCount + ' new organisation' + (newCount === 1 ? '' : 's') : '') + ': ' +
      esc(r.items.slice(0, 8).map(function (it) { return it.name; }).join(', ')) + (r.items.length > 8 ? '…' : '') + '</p>' : '') +
      r.warnings.map(function (w) { return '<p class="warn">' + esc(w) + '</p>'; }).join('');
  }
  function readAdd() { return SL.readPaste($('add-orgs').value, $('add-new-orgs').value, $('add-count').value); }
  function showAddPreview() {
    if (!$('add-orgs').value.trim()) { $('add-preview').innerHTML = ''; return; }
    loadInstructions().then(function (idx) { $('add-preview').innerHTML = previewHtml(readAdd(), idx); });
  }
  ['add-orgs', 'add-new-orgs', 'add-count'].forEach(function (k) { $(k).addEventListener('input', showAddPreview); });

  $('add-list').addEventListener('click', function () {
    var email = $('add-email').value.trim().toLowerCase();
    var r = readAdd();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('add-status').textContent = 'Add their email.'; return; }
    if (!r.items.length) { $('add-status').textContent = 'Paste the organisations.'; return; }
    if (r.warnings.length && !window.confirm('This list has warnings (see above). Add it anyway?')) return;
    var btn = $('add-list');
    btn.disabled = true;
    loadInstructions().then(function (idx) {
      var row = { email: email, old_surname: $('add-old').value.trim() || null, new_surname: $('add-new').value.trim() || null,
        items: SL.withIds(idx, r.items), new_organisations: r.newOrgs || null, source: 'netlify' };
      if ($('add-date').value) row.created_at = new Date($('add-date').value + 'T12:00:00').toISOString();
      return db().from('scan_lists').insert(row).select('id').single().then(check);
    }).then(function (saved) {
      btn.disabled = false;
      ['add-email', 'add-old', 'add-new', 'add-date', 'add-count', 'add-orgs', 'add-new-orgs'].forEach(function (k) { $(k).value = ''; });
      $('add-preview').innerHTML = '';
      $('add-status').textContent = 'Added.';
      return loadList().then(function () { location.hash = 'l=' + saved.id; });
    }).catch(function (err) { btn.disabled = false; fail(err); });
  });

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
    var l = location.hash.match(/^#l=(\d+)$/);
    $('list').hidden = !!(m || l); $('detail').hidden = !m; $('scan-detail').hidden = !l;
    if (m) drawDetail(m[1]);
    else if (l) drawScanList(l[1]);
    else { drawLists(); drawList(); }
    window.scrollTo(0, 0);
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
      db().from('admin_notes').select('note').eq('user_id', id).maybeSingle(),
      loadInstructions(),
      /* Notes on each step, by the customer, Juliet or us (supabase/2026-12-step-notes.sql). */
      db().from('progress_notes').select('id, item_key, author, body, created_at').eq('user_id', id).order('created_at')
        .then(function (res) { return res.error ? null : res.data; }, function () { return null; })
    ]).then(function (r) {
      var p = check(r[0]), items = check(r[1]) || [], cl = check(r[2]), ev = check(r[3]) || [], note = check(r[4]), idx = r[5], stepNotes = r[6];
      var NOTE_BY = { customer: 'Customer', bot: 'Juliet', staff: 'Us' };
      var notesOf = function (key) {
        return (stepNotes || []).filter(function (n) { return n.item_key === key; }).map(function (n) {
          return '<span class="sub step-note"><b>' + esc(NOTE_BY[n.author] || n.author) + ', ' + esc(when(n.created_at)) + ':</b> ' + esc(n.body) + '</span>';
        }).join('');
      };
      var theirLists = lists.filter(function (l) { return l.user_id === id; });
      /* Steps that dropped off the customer's list go last. */
      items.sort(function (x, y) { return (x.status === 'not_needed') - (y.status === 'not_needed'); });
      var title = {};
      items.forEach(function (i) { title[i.item_key] = i.title; });
      var live = items.filter(function (i) { return i.status !== 'not_needed'; });
      /* The same organisation found by more than one route (checklist, inbox, public scan). */
      var byOrg = {};
      live.forEach(function (i) {
        if (!i.org_id) return;
        var l = byOrg[i.org_id] = byOrg[i.org_id] || [];
        if (l.indexOf(i.source) === -1) l.push(i.source);
      });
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

      if (theirLists.length) {
        html += '<h2>Lists they sent from the scanner</h2><ul class="their-lists">' + theirLists.map(function (l) {
          return '<li><a href="#l=' + esc(l.id) + '">' + esc(when(l.created_at)) + ': ' + esc(l.item_count) + ' organisations</a>' + (l.handled_at ? ' <span class="fine">· dealt with</span>' : ' <span class="pill asked">To do</span>') + '</li>';
        }).join('') + '</ul>';
      }

      html += '<h2>Organisations and steps</h2>' + (live.length ? '<p class="fine">Click "How to change it" under an organisation for the method, proof and link.</p>' : '<p class="fine">Nothing saved yet.</p>') +
        '<div class="tbl"><table class="admin-table"><thead><tr><th>Organisation or step</th><th>From</th><th>Status</th><th>Since</th><th>How confirmed</th><th>Name in their latest email</th></tr></thead><tbody>' +
        items.map(function (i) {
          var d = i.source === 'public_scan' && i.detail ? i.detail : null;
          var also = i.org_id ? (byOrg[i.org_id] || []).filter(function (s) { return s !== i.source; }) : [];
          return '<tr><td><b>' + esc(i.title) + '</b>' + (i.org_id && i.org_id !== i.item_key ? '<span class="sub">' + esc(i.org_id) + '</span>' : '') +
            (d ? '<span class="sub">' + esc(WHO[d.who] || '') + (i.next_step ? ' · ' + esc(i.next_step) : '') + '</span>' +
              (d.pages || []).map(function (pg) { return '<span class="sub">' + safeLink(pg.url, pg.url) + ' (shows ' + esc(pg.shows || 'old name') + ')</span>'; }).join('') : '') +
            notesOf(i.item_key) + howTo(i, idx) + '</td>' +
            '<td>' + esc(SOURCE[i.source] || i.source) + (also.length ? '<span class="sub">Also: ' + esc(also.map(function (s) { return SOURCE[s] || s; }).join(', ')) + '</span>' : '') + '</td>' +
            '<td><select data-key="' + esc(i.item_key) + '" aria-label="Status for ' + esc(i.title) + '">' + Object.keys(STATUS).map(function (k) {
              return '<option value="' + k + '"' + (i.status === k ? ' selected' : '') + '>' + STATUS[k] + '</option>';
            }).join('') + '</select></td>' +
            '<td>' + esc(day(i.status_on)) + '</td>' +
            '<td>' + esc(HOW[i.confirmed_how] || '') + '</td>' +
            '<td>' + (i.name_in_use === 'old' ? '<span class="pill old">Old name</span>' : i.name_in_use === 'new' ? '<span class="pill done">New name</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';

      html += '<h2>Add a note to a step</h2>' + (stepNotes === null
        ? '<p class="fine">Run <code>supabase/2026-12-step-notes.sql</code> in Supabase to turn on notes on steps.</p>'
        : '<p class="fine">The customer sees it on their list, from "Change My Name UK".</p>' +
          '<div class="notes-row"><select id="step-note-key" aria-label="Step">' + live.map(function (i) {
            return '<option value="' + esc(i.item_key) + '">' + esc(i.title) + '</option>';
          }).join('') + '</select></div>' +
          '<textarea id="step-note-body" maxlength="2000" placeholder="For example: emailed Octopus on 4 January with her marriage certificate"></textarea>' +
          '<div class="notes-row"><button type="button" class="ghost-btn" id="add-step-note">Add note</button><span id="step-note-saved" class="fine" role="status"></span></div>');

      html += '<h2>Add public scan results</h2>' +
        '<p class="fine">Choose this customer\'s scan file: the <code>.json</code> in <code>business-plans/old-name-check/reports/&lt;id&gt;/</code>. It stays on this computer. ' +
        'Open each page and tick it only if it\'s really them. If the page itself shows something private (religion, sexuality, health, a court case), also tick "Shows something private": it waits on their list and nothing is sent until they say yes. Each organisation with a ticked page goes on their change list. We save the organisation, who acts, what the page shows and its address, never the page\'s title or text (Brave\'s terms don\'t let us keep search results). ' +
        'Afterwards delete the scan files: <code>python3 old_name_check.py --done &lt;id&gt;</code>.</p>' +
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
      if ($('add-step-note')) $('add-step-note').addEventListener('click', function () {
        var body = ($('step-note-body').value || '').trim();
        if (!body) return;
        db().from('progress_notes').insert({ user_id: id, item_key: $('step-note-key').value, author: 'staff', body: body }).then(check)
          .then(function () { drawDetail(id); }).catch(fail);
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

  /* "How to change it" under a row of the customer's list: organisations the
     scanner or public scan found, and checklist steps that name one organisation. */
  function howTo(i, idx) {
    if (i.status === 'not_needed' || i.source === 'public_scan') return '';
    var key = i.item_key.indexOf('scan:') === 0 ? i.item_key.slice(5) : i.item_key;
    var id = (i.org_id && idx.orgs[i.org_id]) ? i.org_id : idx.orgs[key] ? key : (i.source === 'scanner' ? SL.find(idx, { name: i.title }) : null);
    if (!id) return '';
    return '<details class="howto-box"><summary>How to change it</summary>' + SL.instructions(idx.orgs[id]) + '</details>';
  }

  /* ---------- Old Name Check results ---------- */

  function safeLink(url, text) {
    return /^https?:\/\//i.test(url || '') ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(text) + '</a>' : esc(text);
  }

  var catalogue = null;
  function loadCatalogue() {
    if (catalogue) return Promise.resolve(catalogue);
    return fetch('/scan/catalogue.json').then(function (r) { return r.ok ? r.json() : { organisations: [] }; })
      .catch(function () { return { organisations: [] }; }).then(function (c) { catalogue = c; return c; });
  }

  function previewScan(id, items, file) {
    var out = $('onc-preview');
    out.innerHTML = '';
    if (!file) return;
    if (!ONC) { out.innerHTML = '<p class="error">The import script didn\'t load. Reload the page.</p>'; return; }
    if (file.size > 5e6) { out.innerHTML = '<p class="error">That file is too big to be a scan file.</p>'; return; }
    var reader = new FileReader();
    reader.onload = function () {
      var raw;
      try { raw = JSON.parse(reader.result); } catch (err) { out.innerHTML = '<p class="error">That file isn\'t valid JSON.</p>'; return; }
      loadCatalogue().then(function (cat) {
        var scan = ONC.readScan(raw, cat);
        if (!scan.ok) { out.innerHTML = '<p class="error">' + esc(scan.error) + '</p>'; return; }
        var have = {};
        items.forEach(function (i) { have[i.item_key] = i; });
        var gone = ONC.goneSince(items, scan);
        var html = '<p><b>Scan ' + esc(scan.scanId) + ', ' + esc(day(scan.scannedOn)) + ':</b> ' + scan.orgs.length + ' organisation' + (scan.orgs.length === 1 ? '' : 's') + ' to check, ' + scan.skipped + ' result' + (scan.skipped === 1 ? '' : 's') + ' left out (weak, someone else, or no usable address).</p>';
        html += scan.orgs.map(function (o, n) {
          var on = have[o.key];
          var saved = {};
          [on, have[ONC.heldKey(o)]].forEach(function (r) { ((r && r.detail && r.detail.pages) || []).forEach(function (p) { saved[p.url] = 1; }); });
          return '<div class="onc-org"><p><b>' + esc(o.name) + '</b> <span class="fine">' + esc(WHO[o.who]) + (on ? ' · already on their list' : '') + '</span><span class="sub">' + esc(o.action) + '</span></p><ul>' +
            o.pages.map(function (p, m) {
              return '<li>' + safeLink(p.url, p.title || p.url) + ' <span class="fine">· ' + (p.confidence === 'strong' ? 'strong match' : 'possible match') + ' · shows ' + esc(p.shows) + '</span><span class="onc-ticks">' +
                (saved[p.url] ? '<span class="fine">Saved before</span>' :
                '<label><input type="checkbox" data-onc="' + n + '" data-page="' + m + '"> It\'s them</label> ' +
                '<label class="fine"><input type="checkbox" data-private="' + n + '-' + m + '"> Shows something private</label>') + '</span></li>';
            }).join('') + '</ul></div>';
        }).join('');
        if (gone.length) {
          html += '<p><b>No longer found in this scan:</b> tick to mark them confirmed (by us).</p><ul class="onc-gone">' + gone.map(function (r, n) {
            return '<li><label><input type="checkbox" data-gone="' + n + '" checked> ' + esc(r.title) + '</label></li>';
          }).join('') + '</ul>';
        }
        html += '<div class="notes-row"><button type="button" class="ghost-btn" id="onc-add">Save to their list</button><span id="onc-saved" class="fine" role="status"></span></div>';
        out.innerHTML = html;
        $('onc-add').addEventListener('click', function () {
          var picked = {}, held = {};
          out.querySelectorAll('input[data-onc]:checked').forEach(function (b) {
            var n = Number(b.getAttribute('data-onc')), m = b.getAttribute('data-page');
            var priv = out.querySelector('input[data-private="' + n + '-' + m + '"]');
            var into = priv && priv.checked ? held : picked;
            (into[n] = into[n] || []).push(scan.orgs[n].pages[Number(m)]);
          });
          var today = new Date().toISOString().slice(0, 10);
          var rows = Object.keys(picked).map(function (n) {
            var o = scan.orgs[n];
            return ONC.rowFor(id, o, picked[n], scan, today, have[o.key]);
          }).concat(Object.keys(held).map(function (n) {
            var o = scan.orgs[n];
            return ONC.rowFor(id, o, held[n], scan, today, have[ONC.heldKey(o)], true);
          }));
          var goneKeys = [];
          out.querySelectorAll('input[data-gone]:checked').forEach(function (b) { goneKeys.push(gone[Number(b.getAttribute('data-gone'))].item_key); });
          if (!rows.length && !goneKeys.length) { $('onc-saved').textContent = 'Nothing ticked.'; return; }
          var btn = $('onc-add');
          btn.disabled = true;
          var jobs = [];
          if (rows.length) jobs.push(db().from('progress').upsert(rows, { onConflict: 'user_id,item_key' }).then(check));
          if (goneKeys.length) jobs.push(db().from('progress').update({ status: 'confirmed', confirmed_how: 'staff' }).eq('user_id', id).in('item_key', goneKeys).then(check));
          Promise.all(jobs).then(function () { return loadList(); }).then(function () { drawDetail(id); }).catch(function (err) { btn.disabled = false; fail(err); });
        });
      });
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
