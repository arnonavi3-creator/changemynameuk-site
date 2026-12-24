/* Inbox scanner page: connects Gmail (read-only), finds the organisations
   that have your name, checks which name their emails use, and ticks them
   off as they confirm the change. Only emails from organisations on our list
   are opened. Everything runs and stays in this browser. */
(function () {
  'use strict';

  var SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
  var KEY = 'cmn-scan-v1';
  var DAY = 86400000;
  var E = window.ScanEngine;
  var cfg = window.SCAN_CONFIG || {};

  var $ = function (id) { return document.getElementById(id); };
  var views = ['intro', 'scanning', 'tracker'];

  var catalogue = null;
  var index = null;
  var state = null;
  var view = 'todo'; /* 'todo' = only organisations that still need updating */
  var token = null;         // in memory only
  var tokenExpires = 0;
  var tokenClient = null;
  var abort = null;
  var ownEmail = '';        // in memory only, used to pick your name out of the To line
  var busy = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtDate(ms) { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function fmtShort(ms) { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function fmtNum(n) { return Number(n).toLocaleString('en-GB'); }

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode: works for this visit only */ }
    /* Signed in (customer accounts, js/account.js): also save the tracker to the account.
       One row per organisation, never email text. Does nothing when signed out. */
    if (window.CMNAccount && CMNAccount.user() && index) CMNAccount.syncScan(state, org);
  }

  function show(view) {
    views.forEach(function (v) { $(v).hidden = v !== view; });
    window.scrollTo(0, 0);
  }

  function setError(msg) {
    var el = $('scan-error');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  /* ---------- Google sign-in (Google Identity Services, token model) ---------- */

  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Could not load Google sign-in. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }

  function getToken(interactive) {
    if (state && state.demo) return Promise.resolve('demo');
    if (token && Date.now() < tokenExpires - 60000) return Promise.resolve(token);
    return loadGis().then(function () {
      return new Promise(function (resolve, reject) {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: cfg.clientId,
          scope: SCOPE,
          callback: function (resp) {
            if (resp.error) return reject(new Error('Google sign-in was not completed.'));
            if (!google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
              return reject(new Error('Please tick the box that lets us see your email headers, then try again.'));
            }
            token = resp.access_token;
            tokenExpires = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
            resolve(token);
          },
          error_callback: function (err) {
            reject(new Error(err && err.type === 'popup_closed' ? 'The Google window was closed before you finished.' : 'Google sign-in was not completed.'));
          }
        });
        tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '' });
      });
    });
  }

  function reader() {
    return window.GmailReader.create({
      fetch: state.demo ? window.DemoGmail.createFetch(state.demoNow) : null,
      getToken: function () { return state.demo ? 'demo' : token; }
    });
  }

  function loadProfile() {
    if (ownEmail) return Promise.resolve();
    return reader().profile().then(function (p) { ownEmail = (p && p.emailAddress) || ''; }, function () { /* fall back to first named recipient */ });
  }

  /* Which name does this organisation use? The latest email's text wins,
     then the To line. -> { status: 'new'|'old'|'unknown', label, date, from } */
  function nameOf(s) {
    /* The To line (for example "Catryn Ogden-Dawes" on a shop's emails) counts too, and
       if it shows the old name it wins over the text. */
    var toSt = s.toName ? E.nameStatus(s.toName, oldNames(), state.newSurname) : 'unknown';
    if (toSt === 'old' && !(s.body && s.body.status === 'old')) return { status: 'old', label: s.toName, date: s.nameDate, from: 'to' };
    if (s.body && s.body.status !== 'unknown') {
      /* Show the words the surname was found in: the greeting if it has one ("Dear Mrs Ogden"),
         else the line further down ("Account holder: C Ogden"), never "Hi Catryn". */
      var g = s.body.greeting && E.nameStatus(s.body.greeting, oldNames(), state.newSurname) !== 'unknown' ? s.body.greeting : '';
      return { status: s.body.status, label: g || s.body.line || s.body.greeting || '', date: s.body.date, from: 'body' };
    }
    if (s.toName) {
      var st = E.nameStatus(s.toName, oldNames(), state.newSurname);
      if (st !== 'unknown' || !(s.body && s.body.greeting)) return { status: st, label: s.toName, date: s.nameDate, from: 'to' };
    }
    if (s.body && s.body.greeting) return { status: E.nameStatus(s.body.greeting, oldNames(), state.newSurname), label: s.body.greeting, date: s.body.date, from: 'body' };
    return { status: 'unknown', label: '', date: null, from: '' };
  }

  /* The old surname plus any other spellings the person said are theirs too. */
  function oldNames() {
    var v = state.variants || {};
    return [state.oldSurname].concat(Object.keys(v).filter(function (k) { return v[k].answer === 'yes'; }).map(function (k) { return v[k].word; })).filter(Boolean);
  }

  /* Spellings close to the old surname ("Tayler" for "Taylor") in the name lines of
     organisations whose name we couldn't place. Asked about once two or more
     organisations use the same one. -> [{ key, word, ids }] still to ask */
  function nameVariants() {
    if (!state.oldSurname) return [];
    state.variants = state.variants || {};
    var found = {};
    Object.keys(state.orgs).forEach(function (id) {
      var s = state.orgs[id];
      if (!s.kept || s.hidden || s.confirmed || nameOf(s).status !== 'unknown') return;
      var line = [(s.body && s.body.greeting) || '', s.toName || ''].join(' ');
      E.nearNames(line, oldNames(), state.newSurname).forEach(function (w) {
        var k = w.toLowerCase();
        (found[k] = found[k] || { key: k, word: w, ids: [] }).ids.push(id);
      });
    });
    return Object.keys(found).map(function (k) { return found[k]; })
      .filter(function (f) { return f.ids.length >= 2 && !(state.variants[f.key] && state.variants[f.key].answer); })
      .sort(function (a, b) { return b.ids.length - a.ids.length; });
  }

  /* An email using the new surname is proof the organisation has changed it. */
  function confirmByName(id) {
    var s = state.orgs[id];
    if (!s || s.confirmed) return false;
    var n = nameOf(s);
    if (n.status !== 'new') return false;
    s.confirmed = { date: n.date, byName: n.label || state.newSurname, auto: true };
    return true;
  }

  /* Open the latest email from each of these organisations and read the name in it. */
  function readNames(ids, signal, onEach) {
    var byMsg = {};
    ids.forEach(function (id) {
      var s = state.orgs[id];
      if (!s || !s.lastId || (s.body && s.body.msgId === s.lastId)) return;
      (byMsg[s.lastId] = byMsg[s.lastId] || []).push(id);
    });
    var msgIds = Object.keys(byMsg);
    var done = 0;
    return reader().readFull(msgIds, function (m) {
      var r = E.nameInBody(E.textFromPayload(m.payload), oldNames(), state.newSurname);
      (byMsg[m.id] || []).forEach(function (id) {
        state.orgs[id].body = { status: r.status, greeting: r.greeting, line: r.line, date: Number(m.internalDate) || state.orgs[id].lastSeen, msgId: m.id };
      });
      done++;
      if (onEach) onEach(done, msgIds.length);
    }, signal);
  }

  function allDomains() { return Object.keys(index.byDomain); }

  /* Organisations the person added from "others" join the list for this browser only. */
  function rebuildIndex() {
    var custom = state && state.custom ? Object.keys(state.custom).map(function (k) { return state.custom[k]; }) : [];
    index = E.buildIndex({ organisations: catalogue.organisations.concat(custom), groups: catalogue.groups });
  }

  /* ---------- Senders not on our list that still use the old surname ---------- */

  function scanOthers(sinceMs, signal, onProgress) {
    if (!state.oldSurname) { state.othersInfo = { skipped: 'no-surname', at: Date.now() }; return Promise.resolve(0); }
    state.others = state.others || {};
    var acc = {};
    var r = reader();
    var info = state.othersInfo = { read: 0, senders: 0, old: 0, at: Date.now(), error: '' };
    return r.readNewSenders(window.GmailReader.surnameQuery(oldNames(), sinceMs), {
      maxMessages: 1500,
      signal: signal,
      domainOf: function (m) {
        var f = E.parseFrom(E.fromGmail(m).from);
        /* Never leave out a sending service: other shops use it too. */
        return f && f.domain && !E.isPlatform(f.domain) ? E.baseDomain(f.domain) : null;
      },
      onBatch: function (raw) { info.read += raw.length; E.groupOthers(raw.map(E.fromGmail), index, ownEmail, acc); }
    }).then(function () {
      info.senders = Object.keys(acc).length;
      var cands = Object.keys(acc).map(function (k) { return acc[k]; })
        .filter(function (o) { var ex = state.others[o.key]; return !ex || o.lastSeen > ex.lastSeen; })
        .sort(function (a, b) { return b.lastSeen - a.lastSeen; }).slice(0, 250);
      var byMsg = {};
      cands.forEach(function (o) { (byMsg[o.lastId] = byMsg[o.lastId] || []).push(o); });
      var ids = Object.keys(byMsg);
      var done = 0, added = 0, dirty = false;
      return r.readFull(ids, function (m) {
        var res = E.nameInBody(E.textFromPayload(m.payload), oldNames(), state.newSurname);
        (byMsg[m.id] || []).forEach(function (o) {
          var toSt = o.toName ? E.nameStatus(o.toName, oldNames(), state.newSurname) : 'unknown';
          var st = E.combineStatus(res.status, toSt);
          var ex = state.others[o.key];
          if (st !== 'old') { if (ex && st === 'new') ex.status = 'new'; return; }
          if (!ex) added++;
          state.others[o.key] = {
            domain: o.domain, platform: o.platform, name: o.name, count: (ex ? ex.count : 0) + o.count, lastSeen: o.lastSeen,
            greeting: (res.status === 'old' && (res.greeting || res.line)) || o.toName || res.greeting || '', status: 'old',
            hidden: ex ? ex.hidden : false, suggested: ex ? ex.suggested : false, added: ex ? ex.added : false
          };
          /* Onto the tracker straight away, so the list and the count grow as we go. */
          var cur = state.others[o.key];
          if (!cur.hidden && !cur.added) { addOther(o.key); dirty = true; }
        });
        done++;
        if (dirty && (done % 10 === 0 || done === ids.length)) { dirty = false; save(); render(); }
        if (onProgress) onProgress(done, ids.length);
      }, signal).then(function () {
        /* Companies still using the old surname go straight onto the tracker, like the ones
           on our list; "Not mine" takes off anything that isn't an organisation. */
        Object.keys(state.others).forEach(function (k) {
          var o = state.others[k];
          if (o.status === 'old' && !o.hidden && !o.added) addOther(k);
          if (o.status === 'old') info.old++;
        });
        shareNewOrgs();
        return added;
      });
    }).catch(function (err) {
      info.error = (err && err.message) || 'Something went wrong';
      throw err;
    });
  }

  /* "Not mine" on a company found by the old surname also stops it being added again. */
  function markOther(id, hidden) {
    var c = state.custom && state.custom[id];
    var o = c && state.others && state.others[c.key || c.domains[0]];
    if (o) o.hidden = hidden;
  }

  function addOther(domain) {
    var o = state.others[domain];
    if (!o) return;
    state.custom = state.custom || {};
    var id = 'x-' + domain.replace(/[^a-z0-9]+/g, '-');
    state.custom[id] = { id: id, name: o.name, category: 'other', phase: 6, domains: [o.domain || domain], key: domain, platform: !!o.platform };
    rebuildIndex();
    state.orgs[id] = {
      match: 'sure', group: null, count: o.count, firstSeen: o.lastSeen, lastSeen: o.lastSeen, kept: true, hidden: false,
      askedOn: null, confirmed: null, toName: '', nameDate: null, bySurname: true,
      body: { status: 'old', greeting: o.greeting, date: o.lastSeen, msgId: null }
    };
    o.added = true;
  }

  /* Ask the site to consider adding this organisation for everyone. Sends only
     the organisation's name and web address, never anything from an email. */
  function suggestOther(domain) {
    var o = state.others[domain];
    if (!o || state.demo) { if (o) o.suggested = true; return Promise.resolve(); }
    var body = 'form-name=org-suggestion&domain=' + encodeURIComponent(o.domain) + '&name=' + encodeURIComponent(o.name);
    return fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body })
      .then(function (r) { if (r.ok) o.suggested = true; else throw new Error(); })
      .catch(function () { setError('Sorry, that didn\'t send. Please try again.'); });
  }

  /* ---------- Growing our list of organisations ----------
     Companies we don't know yet that write to the person by name (old or new) are sent to
     us, so the scanner finds them for everyone: only each company's name and web address,
     never the person's name, email address or anything from their emails. On by default;
     the box on the start screen turns it off. Each company is sent once per browser. */
  var SHARED_KEY = 'cmn-scan-shared-v1';
  function shareOn() { try { return localStorage.getItem('cmn-scan-share') !== 'off'; } catch (e) { return true; } }
  function shareNewOrgs() {
    if (state.demo || !shareOn()) return;
    var sent;
    try { sent = JSON.parse(localStorage.getItem(SHARED_KEY)) || {}; } catch (e) { sent = {}; }
    var lines = Object.keys(state.others || {}).filter(function (k) {
      var o = state.others[k];
      return (o.status === 'old' || o.status === 'new') && !sent[k] && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(o.domain || k);
    }).slice(0, 300);
    if (!lines.length) return;
    /* A shop on a sending service is sent as "shopifyemail.com | Think Vintage (via platform)". */
    var text = lines.map(function (k) {
      var o = state.others[k];
      return (o.domain || k) + ' | ' + String(o.name || '').replace(/[|\r\n]+/g, ' ').slice(0, 80) + (o.platform ? ' (via platform)' : '');
    }).join('\n');
    fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'form-name=new-organisations&count=' + lines.length + '&new_organisations=' + encodeURIComponent(text) })
      .then(function (r) {
        if (!r.ok) return;
        lines.forEach(function (k) { sent[k] = Date.now(); });
        try { localStorage.setItem(SHARED_KEY, JSON.stringify(sent)); } catch (e) { /* storage full or off */ }
      }).catch(function () { /* try again next time */ });
  }

  /* ---------- Asking us for help (only when the person chooses to send) ---------- */

  /* The organisations that still need updating, as they'd be sent. */
  function helpItems() {
    return Object.keys(state.orgs).filter(function (id) {
      var s = state.orgs[id];
      return s.kept && !s.hidden && !s.confirmed;
    }).map(function (id) {
      var o = org(id);
      var nm = nameOf(state.orgs[id]);
      return {
        id: id,
        name: o.name,
        domain: (o.domains || [])[0] || '',
        platform: !!o.platform,
        nameUsed: nm.status === 'old' ? 'old name' : nm.status === 'new' ? 'new name' : 'not sure',
        greeting: nm.label || ''
      };
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  /* Organisations the person added that aren't on our list yet ('x-' ids), one per line
     as "domain | name". These go into our organisation database for everyone (the consent
     box says so); nothing personal is attached to them there. */
  function newOrgLines(items) {
    return items.filter(function (it) { return it.id.indexOf('x-') === 0 && it.domain; })
      .map(function (it) { return it.domain + ' | ' + it.name + (it.platform ? ' (via platform)' : ''); }).join('\n');
  }

  function helpLine(it) {
    return it.name + (it.domain ? ' (' + it.domain + ')' : '') + ': ' + it.nameUsed + (it.greeting ? ', "' + it.greeting + '"' : '');
  }

  function helpError(msg) { $('help-error').textContent = msg || ''; $('help-error').hidden = !msg; }

  var helpSending = false;
  function helpSig(items) { return items.map(helpLine).join('\n'); }
  function sendHelp() {
    if (helpSending) return;
    var items = helpItems();
    var email = $('help-email').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { helpError('Please enter your email so we can reply.'); return; }
    if (!$('help-consent').checked || !items.length) return;
    if (state.helpSentAt && state.helpSentSig === helpSig(items)) return; // nothing new since the last send
    var done = function () { helpSending = false; state.helpSentAt = Date.now(); state.helpSentCount = items.length; state.helpSentSig = helpSig(items); save(); render(); };
    if (state.demo) { done(); return; }
    helpSending = true;
    $('help-send').disabled = true;
    $('help-send').textContent = 'Sending…';
    var newOrgs = newOrgLines(items);
    var payload = {
      email: email, old_surname: oldNames().join(', '), new_surname: state.newSurname || '',
      new_organisations: newOrgs,
      items: items.map(function (it) {
        return { id: it.id, name: it.name, domain: it.domain, platform: it.platform, name_used: it.nameUsed, greeting: it.greeting };
      })
    };
    var post = function (body) { return fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }); };
    /* The list goes to our own database (Netlify function scan-list). If that's down, it goes
       to the old Netlify form instead, so it's never lost. */
    var toNetlifyForm = function () {
      return post(['form-name=scan-results', 'email=' + encodeURIComponent(email),
        'old_surname=' + encodeURIComponent(payload.old_surname), 'new_surname=' + encodeURIComponent(payload.new_surname),
        'count=' + items.length, 'organisations=' + encodeURIComponent(items.map(helpLine).join('\n')),
        'new_organisations=' + encodeURIComponent(newOrgs)].join('&'))
        .then(function (r) { if (!r.ok) throw new Error(); });
    };
    fetch('/.netlify/functions/scan-list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) {
        if (r.ok) {
          /* Companies not on our list still go to the weekly organisation scan, with nothing personal. */
          if (newOrgs) post('form-name=new-organisations&count=' + newOrgs.split('\n').length + '&new_organisations=' + encodeURIComponent(newOrgs)).catch(function () {});
          return;
        }
        if (r.status === 400 || r.status === 429) {
          return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error(j.error || ''); e.shown = true; throw e; });
        }
        return toNetlifyForm();
      }, toNetlifyForm)
      .then(function () { helpError(''); done(); })
      .catch(function (e) { helpSending = false; renderHelp(); helpError(e && e.shown && e.message ? e.message : 'Sorry, that didn\'t send. Please try again.'); });
  }

  function renderHelp() {
    var items = helpItems();
    $('help').hidden = !items.length && !state.helpSentAt;
    $('help-list').innerHTML = items.map(function (it) { return '<li>' + esc(helpLine(it)) + '</li>'; }).join('');
    if (!$('help-email').value && ownEmail) $('help-email').value = ownEmail;
    if (helpSending) return;
    /* Wait for the old-surname search, so the list we receive is complete. */
    var searching = !$('bg-status').hidden;
    var unchanged = state.helpSentAt && state.helpSentSig === helpSig(items);
    $('help-send').disabled = !$('help-consent').checked || !items.length || searching || unchanged;
    $('help-send').textContent = searching ? 'Finishing the search…' : unchanged ? 'List sent' :
      state.helpSentAt ? 'Send my updated list (' + items.length + ')' : 'Send my list (' + items.length + ')';
    $('help-sent').hidden = !state.helpSentAt;
    if (state.helpSentAt) $('help-sent').textContent = (state.demo ? 'Sample only, nothing was sent. ' : '') + 'Sent ' + state.helpSentCount + ' organisations on ' + fmtDate(state.helpSentAt) + '. We\'ll be in touch by email.';
  }

  /* A reminder in your own calendar, made on this device (nothing is sent). */
  function remindMe(id) {
    var o = org(id);
    var d = new Date(Date.now() + 7 * DAY);
    var ymd = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    var safe = function (s) { return String(s).replace(/[\\;,]/g, function (c) { return '\\' + c; }).replace(/\n/g, ' '); };
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Change My Name UK//Scanner//EN', 'BEGIN:VEVENT',
      'UID:' + id + '-' + ymd + '@changemynameuk.com', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd,
      'SUMMARY:' + safe('Change your name with ' + o.name),
      'DESCRIPTION:' + safe('They still use your old name. Open your tracker: https://changemynameuk.com/scan/'),
      'BEGIN:VALARM', 'TRIGGER:PT9H', 'ACTION:DISPLAY', 'DESCRIPTION:' + safe('Change your name with ' + o.name), 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download = 'change-name-' + id + '.ics';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    state.orgs[id].remindOn = d.getTime();
  }

  /* ---------- First scan ---------- */

  function startScan(demo) {
    if (busy) return;
    setError('');
    var sinceMs = $('since').value ? Date.parse($('since').value) : NaN;
    if (!isFinite(sinceMs)) sinceMs = Date.now() - 365 * DAY;
    if (sinceMs > Date.now() - DAY) { setError('Please pick a date in the past.'); return; }
    /* Confirmations count from the same date. The sample inbox uses 30 days ago so it shows some. */
    var started = demo ? Date.now() - 30 * DAY : sinceMs;
    var oldS = $('old-surname').value.trim();
    var newS = $('new-surname').value.trim();
    if (demo && !oldS && !newS) { oldS = window.DemoGmail.oldSurname; newS = window.DemoGmail.newSurname; }
    var prev = state;
    state = {
      v: 1, demo: !!demo, demoNow: demo ? Date.now() : null,
      sinceOn: sinceMs, startedOn: started, scannedAt: Date.now(), lastCheckAt: null,
      oldSurname: oldS, newSurname: newS,
      checked: 0, orgs: {}, others: {}, custom: {}
    };
    rebuildIndex();
    getToken(!demo).then(loadProfile).then(function () {
      return runScan(sinceMs);
    }).catch(function (err) {
      state = prev;
      rebuildIndex();
      busy = false;
      show('intro');
      setError(err.message);
    });
  }

  function runScan(sinceMs) {
    busy = true;
    abort = new AbortController();
    show('scanning');
    $('scan-count').textContent = 'Starting…';
    $('scan-bar').style.width = '2%';
    var findings = {};
    var tracked = trackAll();
    var r = reader();
    var conf = {};
    var scanRes;
    return r.readSenders(allDomains(), sinceMs, {
      signal: abort.signal,
      identify: function (m, group) {
        var f = E.parseFrom(E.fromGmail(m).from);
        var d = f ? E.lookupDomain(f.domain, index) : null;
        return d && group.indexOf(d) >= 0 ? d : null;
      },
      onBatch: function (raw) { E.matchMessages(raw.map(E.fromGmail), index, findings, ownEmail); },
      onProgress: function (p) {
        var n = Object.keys(findings).length;
        $('scan-count').textContent = 'Found ' + n + ' organisation' + (n === 1 ? '' : 's') + ' so far.';
        $('scan-bar').style.width = Math.min(60, 2 + p.group / p.groups * 58) + '%';
      }
    }).then(function (res) {
      scanRes = res;
      /* Confirmations: only emails whose subject could be one ("name", "details", "information"). */
      $('scan-count').textContent = 'Looking for confirmation emails…';
      return r.readFrom(allDomains(), state.startedOn || sinceMs, {
        extra: window.GmailReader.CONFIRM_SUBJECT,
        maxMessages: 1000,
        signal: abort.signal,
        onBatch: function (raw) {
          var c = E.findConfirmations(raw.map(E.fromGmail), index, tracked);
          Object.keys(c).forEach(function (id) { if (!conf[id] || c[id].date < conf[id].date) conf[id] = c[id]; });
        }
      });
    }).then(function () {
      Object.keys(conf).forEach(function (id) { if (findings[id]) findings[id].pendingConfirm = conf[id]; });
      var res = scanRes;
      state.checked = res.checked;
      state.stopped = res.stopped;
      state.lastCheckAt = Date.now();
      Object.keys(findings).forEach(function (id) {
        var f = findings[id];
        state.orgs[id] = {
          match: f.match, group: f.group, count: f.count, more: !!f.more, firstSeen: f.firstSeen, lastSeen: f.lastSeen,
          kept: f.match === 'sure', hidden: false, askedOn: null, toName: f.toName || '', nameDate: f.nameDate || null,
          confirmed: f.pendingConfirm ? { date: f.pendingConfirm.date, subject: f.pendingConfirm.subject, auto: true } : null
        };
        state.orgs[id].lastId = f.lastId;
      });
      $('scan-count').textContent = 'Checking which name each organisation uses…';
      return readNames(Object.keys(state.orgs), abort.signal, function (done, total) {
        $('scan-count').textContent = 'Checking which name each organisation uses (' + done + ' of ' + total + ')…';
        $('scan-bar').style.width = (65 + done / total * 33) + '%';
      });
    }).then(function () {
      Object.keys(state.orgs).forEach(confirmByName);
      save();
      render();
      show('tracker');
      if (!state.oldSurname) { busy = false; return; }
      /* The tracker is ready to use; other senders still using the old name are added as they're found. */
      bgStatus('Still looking for anyone else using your old name…');
      return scanOthers(sinceMs, abort.signal, function (done, total) {
        bgStatus('Still looking for anyone else using your old name (checking ' + done + ' of ' + total + ')…');
      }).then(function () {
        bgStatus('');
      }, function () {
        bgStatus('');
      }).then(function () {
        busy = false;
        save();
        render();
      });
    });
  }

  /* One line saying what the old-surname search did, so a short list can be explained. */
  function renderOthersInfo() {
    var el = $('others-info');
    if (!el) return;
    var i = state.othersInfo;
    var text = '', err = false;
    if (!i) text = '';
    else if (i.skipped === 'no-surname') text = 'Add your old surname next time you scan, and we\'ll also find companies we don\'t know yet that still use it.';
    else if (i.error) { err = true; text = 'The search for your old surname stopped early: ' + i.error + ' Scan again to finish it.'; }
    else if (!busy || !$('bg-status') || $('bg-status').hidden) {
      text = 'We also searched your emails for "' + oldNames().join('" or "') + '": ' + fmtNum(i.read) + ' email' + (i.read === 1 ? '' : 's') + ' from ' +
        fmtNum(i.senders) + ' sender' + (i.senders === 1 ? '' : 's') + ' not on our list. ' +
        (i.old ? fmtNum(i.old) + (i.old === 1 ? ' still uses' : ' still use') + ' your old name and ' + (i.old === 1 ? 'is' : 'are') + ' in your list, marked "Found by your old surname".' : 'None of them still use your old name.');
    }
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('scan-error', err);
  }

  function bgStatus(text) {
    var el = $('bg-status');
    if (!el) return;
    var was = el.hidden;
    el.textContent = text;
    el.hidden = !text;
    $('check-btn').disabled = !!text;
    if (state) { if (was !== el.hidden) render(); else renderHelp(); }
  }

  /* Before a check, every catalogue organisation counts from the start date. */
  function trackAll() {
    var t = {};
    if (!state.startedOn) return t;
    catalogue.organisations.forEach(function (o) { t[o.id] = state.startedOn; });
    return t;
  }

  /* ---------- Monitoring: check for confirmation emails ---------- */

  function checkNow() {
    if (busy) return;
    setError('');
    var btn = $('check-btn');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    var tracked = {};
    Object.keys(state.orgs).forEach(function (id) {
      var o = state.orgs[id];
      if (o.hidden || o.confirmed || !o.kept) return;
      tracked[id] = o.askedOn || state.startedOn || state.scannedAt;
    });
    var since = (state.lastCheckAt || state.scannedAt) - 2 * DAY;
    var fresh = {};
    var conf = {};
    busy = true;
    getToken(false).then(loadProfile).then(function () {
      return reader().readFrom(allDomains(), since, {
        maxMessages: 5000,
        onBatch: function (raw) {
          var msgs = raw.map(E.fromGmail);
          E.matchMessages(msgs, index, fresh, ownEmail);
          var c = E.findConfirmations(msgs, index, tracked);
          Object.keys(c).forEach(function (id) { if (!conf[id] || c[id].date < conf[id].date) conf[id] = c[id]; });
        }
      });
    }).then(function () {
      var newConf = 0, newOrgs = 0;
      Object.keys(conf).forEach(function (id) {
        state.orgs[id].confirmed = { date: conf[id].date, subject: conf[id].subject, auto: true };
        newConf++;
      });
      Object.keys(fresh).forEach(function (id) {
        var f = fresh[id];
        var s = state.orgs[id];
        if (s) {
          if (f.toName && (!s.nameDate || f.nameDate > s.nameDate)) { s.toName = f.toName; s.nameDate = f.nameDate; }
          if (f.lastSeen >= s.lastSeen) { s.lastSeen = f.lastSeen; s.lastId = f.lastId; }
          return;
        }
        state.orgs[id] = { match: f.match, group: f.group, count: f.count, firstSeen: f.firstSeen, lastSeen: f.lastSeen, lastId: f.lastId, kept: f.match === 'sure', hidden: false, askedOn: null, confirmed: null, isNew: true, toName: f.toName || '', nameDate: f.nameDate || null };
        newOrgs++;
      });
      return readNames(Object.keys(fresh)).then(function () {
        Object.keys(fresh).forEach(function (id) {
          var s = state.orgs[id];
          if (s.kept && !s.hidden && confirmByName(id) && !s.isNew) newConf++;
        });
        return scanOthers(since);
      }).then(function (newOthers) {
        return [newConf, newOrgs + (newOthers || 0)];
      });
    }).then(function (counts) {
      var newConf = counts[0], newOrgs = counts[1];
      state.lastCheckAt = Date.now();
      state.lastResult = (newConf ? newConf + ' new confirmation' + (newConf === 1 ? '' : 's') : 'No new confirmations') +
        (newOrgs ? ' and ' + newOrgs + ' new organisation' + (newOrgs === 1 ? '' : 's') : '') + '.';
      save();
    }).catch(function (err) {
      setError(err.message);
    }).then(function () {
      busy = false;
      render();
    });
  }

  /* ---------- Tracker ---------- */

  function org(id) { return index.byId[id] || { id: id, name: id, phase: 5, category: '' }; }

  function itemHtml(id) {
    var s = state.orgs[id];
    var o = org(id);
    var cat = catalogue.categories[o.category] || '';
    var meta = s.bySurname ? 'Latest email ' + fmtDate(s.lastSeen) : fmtNum(s.count) + (s.more ? '+' : '') + ' email' + (s.count === 1 && !s.more ? '' : 's') + ', latest ' + fmtDate(s.lastSeen);
    var nm = nameOf(s);
    var ns = nm.status;
    var nameLine = nm.label
      ? '<p class="org-name">' + (nm.from === 'body' ? 'Their latest email says' : 'Their emails call you') + ' <q>' + esc(nm.label) + '</q>' +
        (ns === 'old' ? ' <span class="tag name-old">Old name</span>' : ns === 'new' ? ' <span class="tag name-new">New name</span>' : '') + '</p>'
      : '<p class="org-name no-name">Their latest email doesn\'t show which name they have for you.' +
        (!state.demo && (s.body && s.body.msgId || s.lastId) ? ' <a href="https://mail.google.com/mail/u/0/#all/' + encodeURIComponent((s.body && s.body.msgId) || s.lastId) + '" target="_blank" rel="noopener">Open it in Gmail</a>' : '') + '</p>';
    if (nm.label && ns === 'unknown') nameLine = nameLine.replace('</p>', ' <span class="tag">Neither surname</span></p>');
    var status, actions;
    if (s.confirmed) {
      var how;
      if (s.confirmed.byName) how = 'Confirmed: their email on ' + esc(fmtShort(s.confirmed.date)) + ' uses your new name';
      else if (s.confirmed.auto) how = 'Confirmed by email on ' + esc(fmtShort(s.confirmed.date)) + ': <q>' + esc(s.confirmed.subject) + '</q>';
      else how = 'Marked as done on ' + esc(fmtShort(s.confirmed.date));
      if (ns === 'old' && !s.confirmed.byName) how += '. <strong>But their latest email still uses your old name.</strong>';
      status = '<p class="org-status done">' + how + '</p>';
      actions = '<button type="button" class="link-btn" data-act="undo-done" data-id="' + esc(id) + '">Undo</button>';
    } else {
      status = s.askedOn ? '<p class="org-status asked">You asked them on ' + esc(fmtShort(s.askedOn)) + '. We\'ll look for their reply.</p>' : '';
      actions = (s.askedOn
        ? '<button type="button" class="small ghost-btn" data-act="unask" data-id="' + esc(id) + '">Not asked yet</button>'
        : '<button type="button" class="small ghost-btn" data-act="ask" data-id="' + esc(id) + '">I\'ve asked them</button>') +
        '<button type="button" class="small ghost-btn" data-act="done" data-id="' + esc(id) + '">Mark as done</button>' +
        (ns === 'old' ? '<button type="button" class="link-btn" data-act="remind" data-id="' + esc(id) + '">' + (s.remindOn ? 'Reminder added for ' + esc(fmtShort(s.remindOn)) : 'Remind me in a week') + '</button>' : '') +
        '<button type="button" class="link-btn" data-act="hide" data-id="' + esc(id) + '">Not mine</button>';
    }
    return '<li class="org-item' + (s.confirmed ? ' is-done' : '') + '">' +
      '<div class="org-head"><h4>' + esc(o.name) + (s.isNew ? ' <span class="tag">New</span>' : '') + '</h4>' +
      (cat ? '<span class="tag">' + esc(cat) + '</span>' : '') + (s.bySurname ? '<span class="tag">Found by your old surname</span>' : '') + '</div>' +
      '<p class="org-meta">' + esc(meta) + '</p>' + nameLine + status +
      '<div class="org-actions">' + actions + '</div></li>';
  }

  function render() {
    var ids = Object.keys(state.orgs);
    var visible = ids.filter(function (id) { var s = state.orgs[id]; return s.kept && !s.hidden; });
    var pending = ids.filter(function (id) { var s = state.orgs[id]; return !s.kept && !s.hidden; });
    var hidden = ids.filter(function (id) { return state.orgs[id].hidden; });
    var done = visible.filter(function (id) { return state.orgs[id].confirmed; }).length;
    var oldCount = visible.filter(function (id) {
      var s = state.orgs[id];
      return !s.confirmed && nameOf(s).status === 'old';
    }).length;
    /* While the old-surname search runs, the number is still growing: say so. */
    var searching = $('bg-status') && !$('bg-status').hidden;
    $('sum-old').hidden = !oldCount && !searching;
    $('sum-old').textContent = searching
      ? (oldCount ? 'So far ' + oldCount + (oldCount === 1 ? ' still emails' : ' still email') + ' you using your old name. We\'re still searching your inbox, so this number will go up.' : 'Searching your inbox for organisations that still use your old name…')
      : oldCount + (oldCount === 1 ? ' still emails' : ' still email') + ' you using your old name.';
    $('names-ask').hidden = !!(state.oldSurname || state.newSurname);
    renderOthersInfo();

    $('demo-banner').hidden = !state.demo;
    $('sum-found').textContent = visible.length;
    $('sum-done').textContent = done;
    $('sum-emails').textContent = fmtNum(state.checked);
    $('sum-period').textContent = state.sinceOn ? fmtDate(state.sinceOn) : (state.months ? state.months + ' months ago' : '');
    $('sum-limit').hidden = state.stopped !== 'limit';
    $('done-bar').style.width = (visible.length ? Math.round(done / visible.length * 100) : 0) + '%';
    $('last-check').textContent = state.lastCheckAt ? 'Last checked ' + new Date(state.lastCheckAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '. ' + (state.lastResult || '') : '';
    var btn = $('check-btn');
    btn.disabled = !!searching;
    btn.textContent = 'Check for confirmations';

    /* Shared senders: ask which ones apply. */
    var groups = {};
    pending.forEach(function (id) { var g = state.orgs[id].group || id; (groups[g] = groups[g] || []).push(id); });
    var gh = '';
    Object.keys(groups).forEach(function (g) {
      var label = catalogue.groups[g] || g;
      gh += '<div class="group-card"><p class="group-q">We found emails from <strong>' + esc(label) + '</strong>. Which of these do you have?</p><ul class="group-list">';
      groups[g].forEach(function (id) {
        gh += '<li><span>' + esc(org(id).name) + '</span><span class="group-btns">' +
          '<button type="button" class="small" data-act="keep" data-id="' + esc(id) + '">I have this</button>' +
          '<button type="button" class="small ghost-btn" data-act="hide" data-id="' + esc(id) + '">No</button></span></li>';
      });
      gh += '</ul></div>';
    });
    /* Other spellings of the old surname: ask whether those organisations need changing too. */
    nameVariants().forEach(function (v) {
      var who = v.ids.map(function (id) { return org(id).name; }).sort();
      var list = who.length > 4 ? who.slice(0, 3).join(', ') + ' and ' + (who.length - 3) + ' others' : who.slice(0, -1).join(', ') + ' and ' + who[who.length - 1];
      gh += '<div class="group-card"><p class="group-q">' + esc(list) + ' write to you as <strong>' + esc(v.word) + '</strong>. Is that your old surname, ' + esc(state.oldSurname) + ', spelt differently?</p>' +
        '<p class="hint">If it is, we\'ll count them as still using your old name, so you change it with them too.</p>' +
        '<span class="group-btns"><button type="button" class="small" data-act="variant-yes" data-variant="' + esc(v.key) + '" data-word="' + esc(v.word) + '">Yes, change these too</button>' +
        '<button type="button" class="small ghost-btn" data-act="variant-no" data-variant="' + esc(v.key) + '" data-word="' + esc(v.word) + '">No, that\'s not my name</button></span></div>';
    });
    $('maybe').hidden = !gh;
    $('maybe-list').innerHTML = gh;

    /* Organisations, in the order to change them. "Needs updating" (the default)
       lists only those not confirmed, old-name ones first in each phase; the
       confirmed ones fold into "Already on your new name". */
    var todo = visible.filter(function (id) { return !state.orgs[id].confirmed; });
    /* With an old surname to look for, "Needs updating" shows the organisations that use
       it (or that the person already asked). Ones whose emails don't show either surname
       fold into "Couldn't tell", so they don't crowd the list. */
    var unsure = state.oldSurname ? todo.filter(function (id) { var s = state.orgs[id]; return !s.askedOn && nameOf(s).status !== 'old'; }) : [];
    if (unsure.length) todo = todo.filter(function (id) { return unsure.indexOf(id) < 0; });
    var doneIds = visible.filter(function (id) { return state.orgs[id].confirmed; })
      .sort(function (a, b) { return org(a).name.localeCompare(org(b).name); });
    var showAll = view === 'all';
    var listed = showAll ? visible : todo;
    var rank = function (id) { var s = state.orgs[id]; return s.confirmed ? 3 : ({ old: 0, unknown: 1, 'new': 2 })[nameOf(s).status]; };
    $('view-toggle').hidden = !doneIds.length && !unsure.length;
    $('todo-count').textContent = todo.length;
    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (b) {
      var on = b.getAttribute('data-view') === view;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.classList.toggle('ghost-btn', !on);
    });
    $('done-wrap').hidden = showAll || !doneIds.length;
    $('unsure-wrap').hidden = showAll || !unsure.length;
    $('unsure-count').textContent = unsure.length;
    $('unsure-list').innerHTML = showAll ? '' : unsure.sort(function (a, b) { return org(a).name.localeCompare(org(b).name); }).map(itemHtml).join('');
    $('done-count').textContent = doneIds.length;
    $('done-list').innerHTML = showAll ? '' : doneIds.map(itemHtml).join('');
    var html = '';
    Object.keys(catalogue.phases).forEach(function (p) {
      var inPhase = listed.filter(function (id) { return String(org(id).phase) === p; })
        .sort(function (a, b) { return (rank(a) - rank(b)) || org(a).name.localeCompare(org(b).name); });
      if (!inPhase.length) return;
      html += '<section class="phase"><h3><span class="phase-n">0' + esc(p) + '</span>' + esc(catalogue.phases[p]) + '</h3><ul class="org-list">' +
        inPhase.map(itemHtml).join('') + '</ul></section>';
    });
    if (!showAll && visible.length && !todo.length) {
      html = unsure.length ? '<p class="empty">None of the organisations we found write to you with your old surname. Check the ones below whose emails don\'t show your name.</p>'
        : '<p class="empty">Every organisation we found already uses your new name.</p>';
    }
    if (!visible.length && !pending.length) {
      html = '<p class="empty">We didn\'t find any organisations we know since that date. Try an earlier date, or use the <a href="/check/">checklist</a> instead.</p>';
    }
    $('org-phases').innerHTML = html;

    /* Senders not on our list still using the old surname. */
    var others = state.others || {};
    var ok = Object.keys(others).filter(function (k) { var o = others[k]; return o.status === 'old' && !o.hidden && !o.added; })
      .sort(function (a, b) { return others[b].lastSeen - others[a].lastSeen; });
    $('others').hidden = !ok.length;
    $('others-list').innerHTML = ok.map(function (k) {
      var o = others[k];
      return '<li class="org-item other-item"><div class="org-head"><h4>' + esc(o.name) + '</h4><span class="tag">' + esc(o.domain) + '</span></div>' +
        '<p class="org-meta">Latest email ' + esc(fmtDate(o.lastSeen)) + '</p>' +
        (o.greeting ? '<p class="org-name">Their latest email says <q>' + esc(o.greeting) + '</q> <span class="tag name-old">Old name</span></p>' : '') +
        '<div class="org-actions"><button type="button" class="small" data-act="add-other" data-domain="' + esc(k) + '">Add to my tracker</button>' +
        '<button type="button" class="link-btn" data-act="hide-other" data-domain="' + esc(k) + '">Not an organisation</button>' +
        (o.suggested ? '<span class="hint">Thanks, sent to us</span>'
          : '<button type="button" class="link-btn" data-act="suggest-other" data-domain="' + esc(k) + '" title="Sends us only this organisation\'s name and web address, nothing from your emails">Suggest it for everyone\'s list</button>') +
        '</div></li>';
    }).join('');

    renderHelp();

    $('hidden-wrap').hidden = !hidden.length;
    $('hidden-count').textContent = hidden.length;
    $('hidden-list').innerHTML = hidden.map(function (id) {
      return '<li>' + esc(org(id).name) + ' <button type="button" class="link-btn" data-act="unhide" data-id="' + esc(id) + '">Put back</button></li>';
    }).join('');
  }

  function act(e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.getAttribute('data-act') === 'add-all-others') {
      Object.keys(state.others || {}).forEach(function (k) {
        var o = state.others[k];
        if (o.status === 'old' && !o.hidden && !o.added) addOther(k);
      });
      save();
      render();
      return;
    }
    var vk = b.getAttribute('data-variant');
    if (vk) {
      state.variants = state.variants || {};
      state.variants[vk] = { word: b.getAttribute('data-word'), answer: b.getAttribute('data-act') === 'variant-yes' ? 'yes' : 'no', on: Date.now() };
      save();
      render();
      return;
    }
    var dom = b.getAttribute('data-domain');
    if (dom && state.others && state.others[dom]) {
      var kind = b.getAttribute('data-act');
      if (kind === 'add-other') addOther(dom);
      else if (kind === 'hide-other') state.others[dom].hidden = true;
      else if (kind === 'suggest-other') { suggestOther(dom).then(function () { save(); render(); }); return; }
      save();
      render();
      return;
    }
    var s = state.orgs[b.getAttribute('data-id')];
    if (!s) return;
    switch (b.getAttribute('data-act')) {
      case 'ask': s.askedOn = Date.now(); break;
      case 'unask': s.askedOn = null; break;
      case 'done': s.confirmed = { date: Date.now(), auto: false }; break;
      case 'undo-done': s.confirmed = null; break;
      case 'hide': s.hidden = true; markOther(b.getAttribute('data-id'), true); break;
      case 'unhide': s.hidden = false; markOther(b.getAttribute('data-id'), false); break;
      case 'keep': s.kept = true; break;
      case 'remind': remindMe(b.getAttribute('data-id')); break;
    }
    s.isNew = false;
    save();
    render();
  }

  function forget() {
    if (token && window.google && google.accounts && google.accounts.oauth2) {
      try { google.accounts.oauth2.revoke(token, function () {}); } catch (e) { /* ignore */ }
    }
    token = null;
    tokenExpires = 0;
    state = null;
    $('back-wrap').hidden = true;
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    setError('');
    show('intro');
  }

  /* ---------- Start ---------- */

  function init() {
    var connect = $('connect-btn');
    if (!cfg.clientId) {
      connect.disabled = true;
      $('no-client').hidden = false;
    }
    connect.addEventListener('click', function () { startScan(false); });
    $('demo-btn').addEventListener('click', function () { startScan(true); });
    $('cancel-btn').addEventListener('click', function () { if (abort) abort.abort(); });
    $('check-btn').addEventListener('click', checkNow);
    $('forget-btn').addEventListener('click', forget);
    $('rescan-btn').addEventListener('click', function () {
      if (busy) return;
      if (state) {
        $('old-surname').value = state.oldSurname || '';
        $('new-surname').value = state.newSurname || '';
      }
      setError('');
      $('back-wrap').hidden = !state;
      show('intro');
    });
    $('back-btn').addEventListener('click', function () { if (state) { render(); show('tracker'); } });
    $('tracker').addEventListener('click', act);
    $('help-consent').addEventListener('change', renderHelp);
    $('help-send').addEventListener('click', sendHelp);
    var setYears = function (y) {
      var d = new Date(); d.setFullYear(d.getFullYear() - y);
      $('since').value = d.toISOString().slice(0, 10);
    };
    setYears(1);
    $('since').max = new Date().toISOString().slice(0, 10);
    Array.prototype.forEach.call(document.querySelectorAll('[data-years]'), function (b) {
      b.addEventListener('click', function () { setYears(Number(b.getAttribute('data-years'))); });
    });
    $('view-toggle').addEventListener('click', function (e) {
      var b = e.target.closest('[data-view]');
      if (!b) return;
      view = b.getAttribute('data-view');
      render();
    });

    fetch('/scan/catalogue.json').then(function (r) { return r.json(); }).then(function (c) {
      catalogue = c;
      catalogue.phases['6'] = 'Others found in your inbox';
      catalogue.categories.other = 'Found in your inbox';
      state = load();
      rebuildIndex();
      if (state && state.v === 1) { render(); show('tracker'); }
      else { state = null; show('intro'); }
    }).catch(function () {
      show('intro');
      setError('The organisation list did not load. Please refresh the page.');
    });
  }

  if (window.CMNAccount) {
    CMNAccount.mount(document.getElementById('acct-box'), {
      title: 'Save your tracker',
      blurb: 'and see it on your phone or laptop. We\'ll email you a link to sign in. Only the organisations and their status are saved, never your emails.',
      signedIn: function (email) { return 'Your tracker is saved to your account (' + email + '). Your emails are never saved.'; }
    });
    CMNAccount.onChange(function (u) { if (u && state) save(); });
  }

  init();
})();
