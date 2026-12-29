/* Name change questionnaire and personalised checklist.
   Everything runs in the browser. Answers and ticks are kept in this
   device's localStorage, and are only sent to us if the visitor signs in
   to save them to an account (js/account.js), or submits the call or beta
   form after clicking through. */
(function () {
  'use strict';

  var quiz = document.getElementById('quiz');
  /* /deed-poll/checklist/ uses this same script with data-mode="deedpoll" on
     the form: its own questions, its own saved list, and reason "deedpoll". */
  var DEEDPOLL = quiz.getAttribute('data-mode') === 'deedpoll';
  var STORE = DEEDPOLL ? 'cmn-deedpoll-checklist-v1' : 'cmn-checklist-v1';
  var TITLE = document.getElementById('result-title').textContent;
  var result = document.getElementById('result');
  var intro = document.getElementById('intro');
  var steps = Array.prototype.slice.call(quiz.querySelectorAll('fieldset[data-step]'));
  var backBtn = document.getElementById('quiz-back');
  var nextBtn = document.getElementById('quiz-next');
  var errBox = document.getElementById('quiz-error');
  var current = 0;
  var ERR_TEXT = errBox.textContent;
  /* Council, nation and region found from the postcode (the postcode itself
     stays on this device only, in state.postcode). */
  var place = null;
  /* Named organisations' steps (public/check/guidance.json, built from our
     organisation database). Loaded after the page, so lists still work without it. */
  var G = null;
  var state = load() || { answers: null, ticks: {} };
  if (!state.notes) state.notes = {};
  /* For signed-in customers: their paid plan (CMNAccount.myPlan) and the notes
     on their steps from the database (null when signed out or not set up). */
  var plan = null;
  var serverNotes = null;
  var openNotes = {};

  /* ---------- storage (optional, never required) ---------- */
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }

  /* ---------- reading answers ---------- */
  function radio(name) {
    var el = quiz.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : '';
  }
  function checks(name) {
    return Array.prototype.map.call(quiz.querySelectorAll('input[name="' + name + '"]:checked'), function (el) { return el.value; });
  }
  function readAnswers() {
    var reason = radio('reason');
    return {
      reason: reason, name: reason === 'marriage' ? radio('name') : '', order: reason === 'divorce' ? radio('order') : '', prev: reason === 'divorce' ? radio('prev') : '',
      where: reason === 'marriage' || reason === 'divorce' ? radio('where') : '', nation: radio('nation'),
      change: reason === 'deedpoll' ? radio('change') : '', dpstatus: reason === 'deedpoll' ? radio('dpstatus') : '',
      place: place, picks: (state.answers && state.answers.picks) || {},
      stage: radio('stage'), wedding: quiz.wedding ? quiz.wedding.value : '', trip: radio('trip'),
      docs: checks('docs'), life: checks('life'), accts: checks('accts')
    };
  }
  function fillForm(a) {
    ['reason', 'name', 'prev', 'order', 'where', 'change', 'dpstatus', 'nation', 'stage', 'trip'].forEach(function (n) {
      var el = a[n] && quiz.querySelector('input[name="' + n + '"][value="' + a[n] + '"]');
      if (el) el.checked = true;
    });
    ['docs', 'life', 'accts'].forEach(function (n) {
      (a[n] || []).forEach(function (v) {
        var el = quiz.querySelector('input[name="' + n + '"][value="' + v + '"]');
        if (el) el.checked = true;
      });
    });
    /* Lists saved before the "where" question had an "abroad" tick under docs. */
    if (!a.where && has(a.docs, 'abroad') && quiz.querySelector('input[name="where"]')) quiz.querySelector('input[name="where"][value="abroad-tr"]').checked = true;
    if (a.wedding && quiz.wedding) quiz.wedding.value = a.wedding;
    place = a.place || null;
    if (quiz.postcode) quiz.postcode.value = state.postcode || '';
    if (quiz.employer) quiz.employer.value = state.employer || '';
  }

  function needsDeedPoll(a) {
    if (a.reason === 'other' || a.reason === 'deedpoll') return true;
    if (a.reason === 'marriage') return a.name === 'meshed' || a.name === 'first';
    if (a.reason === 'divorce') return a.order === 'no';
    return false;
  }

  /* ---------- conditional display ---------- */
  function test(cond, a) {
    if (!cond) return true;
    if (cond === 'needdp') return needsDeedPoll(a);
    if (cond === 'noplace') return !a.place;
    if (cond === 'employed') return has(a.life, 'employed');
    var parts = cond.split('=');
    return parts[1].split('|').indexOf(a[parts[0]]) !== -1;
  }
  function applyConditions() {
    var a = readAnswers();
    quiz.querySelectorAll('[data-if]').forEach(function (el) {
      if (el.matches('fieldset[data-step]')) return;
      var show = test(el.getAttribute('data-if'), a);
      el.hidden = !show;
      if (!show) el.querySelectorAll('input').forEach(function (i) { i.checked = false; });
    });
    var dateRow = document.getElementById('date-row');
    if (dateRow) dateRow.hidden = radio('stage') !== 'future';
  }
  function activeSteps() {
    var a = readAnswers();
    return steps.filter(function (s) { return test(s.getAttribute('data-if'), a); });
  }

  /* ---------- wizard ---------- */
  function show(i) {
    applyConditions();
    var list = activeSteps();
    current = Math.max(0, Math.min(i, list.length - 1));
    steps.forEach(function (s) { s.hidden = true; });
    list[current].hidden = false;
    errBox.hidden = true;
    errBox.textContent = ERR_TEXT;
    backBtn.hidden = current === 0;
    var last = current === list.length - 1 || isKeep();
    nextBtn.textContent = last ? 'Show my checklist' : 'Next';
    document.getElementById('quiz-count').textContent = 'Question ' + (current + 1) + ' of ' + list.length;
    document.getElementById('quiz-bar').style.width = Math.round(((current + 1) / list.length) * 100) + '%';
  }
  function isKeep() { return radio('reason') === 'marriage' && radio('name') === 'keep'; }
  function stepValid(step) {
    var radios = step.querySelectorAll('input[type="radio"]');
    if (!radios.length) return true;
    return Array.prototype.some.call(radios, function (r) { return r.checked && !r.closest('[hidden]'); });
  }

  quiz.addEventListener('change', function () { applyConditions(); errBox.hidden = true; });
  backBtn.addEventListener('click', function () { show(current - 1); focusStep(); });
  quiz.addEventListener('submit', function (e) {
    e.preventDefault();
    var list = activeSteps();
    var step = list[current];
    if (!stepValid(step)) { errBox.hidden = false; errBox.focus(); return; }
    if (step.getAttribute('data-step') === 'postcode') {
      lookupPostcode(function () { show(current + 1); focusStep(); });
      return;
    }
    if (current < list.length - 1 && !isKeep()) { show(current + 1); focusStep(); return; }
    state.answers = readAnswers();
    /* The employer's name stays on this device only, like the postcode: it is
       kept out of the answers, so it never goes into list links, the
       "Save your list" form or a signed-in customer's saved answers. */
    state.employer = quiz.employer && has(state.answers.life, 'employed') ? quiz.employer.value.trim().slice(0, 120) : '';
    save();
    render(state.answers, true);
  });
  /* Find the council, nation and region for a postcode with postcodes.io
     (free, open data, called from the visitor's browser). Blank skips it. If
     the service can't be reached we carry on and ask where in the UK instead. */
  var NATIONS = { 'England': 'england', 'Wales': 'wales', 'Scotland': 'scotland', 'Northern Ireland': 'ni' };
  function postcodeError(msg) { errBox.textContent = msg; errBox.hidden = false; errBox.focus(); }
  function lookupPostcode(done) {
    var raw = (quiz.postcode.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!raw) { place = null; state.postcode = ''; done(); return; }
    if (!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(raw)) {
      postcodeError('That doesn\'t look like a UK postcode. Check it, or leave the box blank to skip.'); return;
    }
    var label = nextBtn.textContent;
    nextBtn.disabled = true; nextBtn.textContent = 'Looking it up';
    function finish() { nextBtn.disabled = false; nextBtn.textContent = label; }
    fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(raw)).then(function (r) {
      if (r.status === 404) return { notFound: true };
      if (!r.ok) throw new Error('lookup failed');
      return r.json();
    }).then(function (j) {
      finish();
      if (j.notFound || !j.result) { postcodeError('We couldn\'t find that postcode. Check it, or leave the box blank to skip.'); return; }
      var res = j.result;
      place = { district: res.admin_district || '', code: (res.codes && res.codes.admin_district) || '', country: res.country || '', region: res.region || '' };
      state.postcode = res.postcode || raw;
      var nat = NATIONS[place.country];
      var el = nat && quiz.querySelector('input[name="nation"][value="' + nat + '"]');
      if (el) el.checked = true; else place = null;
      done();
    }).catch(function () { finish(); place = null; done(); });
  }

  function focusStep() {
    var s = activeSteps()[current];
    var first = s.querySelector('input:checked') || s.querySelector('input');
    if (first) first.focus({ preventScroll: true });
    /* Keep the page where it is while the question is in view. Only when the
       visitor has scrolled past the top of the question (for example on a long
       list of ticks) go back to the top of the page, rather than jumping down
       past the heading under the sticky header. */
    if (quiz.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }

  /* ---------- helpers for the checklist ---------- */
  function has(list, v) { return (list || []).indexOf(v) !== -1; }
  function fmt(d) { return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function link(href, text) { return ' <a href="' + href + '" rel="noopener">' + text + '</a>'; }
  /* Must match council_key() in the guidance build script. Postcode lookups
     give ONS names such as "Bristol, City of" or "County Durham". */
  function councilKey(name) {
    return String(name).toLowerCase().replace(/,\s*(city|county) of$/, '').replace(/^(royal borough of|london borough of|borough council of|council of the|city of)\s+/, '').replace(/\b(borough|district|city|corporation|council|county|metropolitan)\b/g, '').replace(/[^a-z]/g, '');
  }
  /* An organisation id, only if we've checked its steps (shown under the step). */
  function checked(id) { return G && G.orgs[id] && G.orgs[id].v ? id : ''; }
  var SCAN_TEXT = { yes: 'Accepted', no: 'Not accepted, they need paper documents', not_needed: 'No documents needed' };
  function councilName(d) { return /council|corporation/i.test(d) ? d : (d === 'City of London' ? 'City of London Corporation' : d + ' council'); }
  function councilFor(a) {
    var cid = a.place && G && G.councils[councilKey(a.place.district)];
    return cid && G.orgs[cid] ? G.orgs[cid].n : councilName(a.place.district);
  }
  var NATION_CODE = { england: 'E', wales: 'W', scotland: 'S', ni: 'NI' };
  /* Water companies that usually serve each region, shown first in the picker.
     A guide only: water areas don't follow council boundaries. */
  var WATER_BY_REGION = {
    'London': ['thames-water', 'affinity-water', 'ses-water', 'northumbrian-water'],
    'South East': ['southern-water', 'south-east-water', 'thames-water', 'affinity-water', 'ses-water', 'portsmouth-water'],
    'East of England': ['anglian-water', 'affinity-water', 'northumbrian-water', 'south-staffs-water', 'thames-water'],
    'South West': ['south-west-water', 'wessex-water', 'bristol-water'],
    'West Midlands': ['severn-trent', 'south-staffs-water'],
    'East Midlands': ['severn-trent', 'anglian-water'],
    'North West': ['united-utilities'],
    'North East': ['northumbrian-water', 'anglian-water'],
    'Yorkshire and The Humber': ['yorkshire-water'],
    'Wales': ['welsh-water', 'hafren-dyfrdwy']
  };
  function monthYear(d) {
    var dt = d ? new Date(d + 'T00:00:00') : null;
    return dt && !isNaN(dt) ? dt.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '';
  }
  function extLink(href, text) { return '<a href="' + esc(href) + '" rel="noopener">' + text + '</a>'; }
  /* One organisation's own steps, from the guidance file. */
  function orgBlock(id) {
    var o = G && G.orgs[id];
    if (!o) return '';
    var h = '<div class="org-guide"><p class="org-name"><b>' + esc(o.n) + '</b> ' +
      (o.v ? '<span class="tag">Checked ' + monthYear(o.d) + '</span>' : '<span class="tag">Not confirmed yet</span>') + '</p>';
    if (o.m && o.m.length) {
      o.m.forEach(function (m, i) {
        var rows = [];
        if (m.c && m.c.length) rows.push(['How', m.c.join(', ').replace(/, ([^,]*)$/, ' or $1')]);
        if (m.u) rows.push(['Where', extLink(m.u, 'Their name change page')]);
        if (m.p) rows.push(['Phone', esc(m.p)]);
        if (m.e) rows.push(['Email', '<a href="mailto:' + esc(m.e) + '">' + esc(m.e) + '</a>']);
        if (m.f) rows.push(['Form', /^https?:\/\/\S+$/.test(m.f) ? extLink(m.f, 'Their form') : esc(m.f)]);
        if (m.a) rows.push(['Address', esc(m.a)]);
        if (m.pr) rows.push(['What they accept', esc(m.pr) + (m.orig ? ' (originals)' : m.cert ? ' (certified copies are fine)' : '')]);
        if (m.sc && SCAN_TEXT[m.sc]) rows.push(['Scan or photo', SCAN_TEXT[m.sc]]);
        if (m.fee) rows.push(['Fee', esc(m.fee)]);
        if (m.t) rows.push(['How long', esc(m.t)]);
        h += (i ? '<p class="org-or">Or</p>' : '') + '<dl class="org-facts">' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
      });
    } else {
      h += '<p>We haven\'t confirmed how ' + esc(o.n) + ' handles a name change yet. Most organisations like this do it by chat, phone or an online form after security checks.' + (o.h ? ' ' + extLink(o.h, esc(o.n) + ' website') : '') + '</p>';
    }
    return h + '</div>';
  }
  /* The "Which one?" picker under a general step. */
  function pickerBlock(itemId, a) {
    var pk = G && G.pickers[itemId];
    if (!pk) return '';
    if (itemId === 'water' && (a.nation === 'scotland' || a.nation === 'ni')) return '';
    var nat = NATION_CODE[a.nation];
    var ids = pk.o.filter(function (id) { var o = G.orgs[id]; return o && (!o.nat || !nat || o.nat.indexOf(nat) !== -1); });
    var chosen = (a.picks || {})[itemId] || '';
    function opt(id) { return '<option value="' + id + '"' + (id === chosen ? ' selected' : '') + '>' + esc(G.orgs[id].n) + '</option>'; }
    var opts = '<option value="">Choose to see their exact steps</option>';
    var near = itemId === 'water' && a.place ? (WATER_BY_REGION[a.place.country === 'Wales' ? 'Wales' : a.place.region] || []).filter(function (id) { return ids.indexOf(id) !== -1; }) : [];
    if (near.length) {
      opts += '<optgroup label="Usually in your area">' + near.map(opt).join('') + '</optgroup><optgroup label="All">' + ids.filter(function (id) { return near.indexOf(id) === -1; }).map(opt).join('') + '</optgroup>';
    } else {
      opts += ids.map(opt).join('');
    }
    return '<div class="which"><label class="which-label" for="pick-' + itemId + '">' + esc(pk.q) + '</label>' +
      '<select id="pick-' + itemId + '" data-pick="' + itemId + '">' + opts + '</select>' +
      '<div class="which-out" id="pick-out-' + itemId + '">' + (chosen ? orgBlock(chosen) : '') + '</div></div>';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var PHASES = [
    { title: 'Before you start', blurb: 'Get your proof ready, so you can send things to several places at once.' },
    { title: 'Your passport', blurb: 'Do this first. Your new passport becomes the easiest proof of your new name everywhere else.' },
    { title: 'Government records', blurb: 'Do these while your passport is being processed. HMRC first, so your payroll and pension match.' },
    { title: 'Money and work', blurb: 'Banks accept your certificate, so you don\'t have to wait for your passport.' },
    { title: 'Home, health and insurance', blurb: 'Mostly a quick call, chat or online form. Car insurance is the urgent one.' },
    { title: 'Everything else', blurb: 'Do these when it suits you.' }
  ];

  /* Going back to a previous surname, the passport comes after the money steps. */
  var DIVORCE_BLURBS = {
    2: 'Do these first. HMRC first, so your payroll and pension match.',
    3: 'Banks accept your certificates. Once one letter or document shows your name (see the proof list in step 1), update your passport.'
  };

  /* Changing your name by deed poll, HM Passport Office wants evidence that
     you already use the new name, so the passport also comes after the money steps. */
  var DEEDPOLL_BLURBS = {
    2: 'Do these first. HMRC first, so your payroll and pension match. They also give you the proof of your new name that the passport office asks for.',
    3: 'Most accept your signed deed poll. A few banks and providers only accept an enrolled one, so ask first. Once one letter or document shows your new name (see the proof list in step 1), update your passport.'
  };

  /* Documents HM Passport Office accepts as proof you use a name (GOV.UK
     passport pages, and HMPO guidance Annex A section 4.1). Shown to people
     changing by deed poll and people going back to a previous surname. */
  var PROOF_LIST = '<ul class="proof-list">' +
    '<li>A payslip, or an official letter from your employer</li>' +
    '<li>A letter from HMRC, for example confirming your new details</li>' +
    '<li>A letter from your council, such as a council tax bill</li>' +
    '<li>A letter from another government department, such as DWP about benefits or your pension</li>' +
    '<li>Your updated driving licence</li>' +
    '<li>A letter from your school, college or university, if you\'re studying</li>' +
    '<li>A bank statement</li>' +
    '</ul>';

  /* The channel tag of a step, in words. Tags that aren't a channel (Check,
     Decide, Important) have no "How" line. */
  var HOW_WORDS = {
    'Online': 'Online', 'Post': 'By post', 'Email': 'By email', 'App': 'In their app, or by phone or in a branch',
    'Branch': 'In a branch', 'Branch or post': 'In a branch or by post', 'Post or branch': 'By post or in a branch',
    'Online or phone': 'Online or by phone', 'Online or post': 'Online or by post', 'Chat or phone': 'By chat or phone',
    'Online + post': 'Apply online or by post. Your documents go by post either way.', 'Online or in person': 'Online or in person',
    'Phone': 'By phone', 'Solicitor': 'Through a solicitor', 'Self-service': 'Yourself, in each account',
    'Varies': 'It depends on the company'
  };

  /* Paid plans: who does each step. "us" = we contact the organisation for
     the customer; "you" = only the customer can (original documents, their own
     login, a branch visit, or security checks); "checking" = we don't know yet.
     Named organisations use the rule in the guidance file (w); other steps use
     these lists, then the channel. */
  var WHO_YOU = ['order-check', 'dp-name', 'deedpoll', 'dp-witnesses', 'dp-copies', 'dp-use', 'copies', 'abroad', 'honeymoon', 'travel',
    'divorce-use', 'birth-cert', 'passport', 'own-passport', 'hmrc', 'dvla', 'dva', 'v5c', 'vote', 'benefits', 'slc', 'ukvi',
    'regulator', 'member', 'selfemp', 'will', 'airline', 'subs', 'online', 'gp', 'broadband', 'mobile', 'land'];
  var WHO_US = ['inventory', 'landlord', 'school', 'employer'];
  var WHO_NONE = ['double-note', 'no-passport'];
  var WHO_LABEL = { us: 'We\'re doing this', you: 'You do this', checking: 'We\'re checking who does this' };
  var WE_STATUS = { to_do: 'Not started yet', asked: 'We\'ve contacted them', done: 'Done', confirmed: 'Done and confirmed' };
  var NOTE_BY = { customer: 'You', bot: 'Juliet, our assistant', staff: 'Change My Name UK' };

  /* ---------- free letter to HR ---------- */
  /* The email to the customer's employer. Square brackets are the parts only
     the customer can fill in; we don't ask for their names. */
  function hrLetter(a, proof, dp) {
    var who = state.employer ? 'HR team at ' + state.employer : 'HR team';
    var why;
    if (a.reason === 'divorce' && !dp) why = 'I\'ve gone back to my previous surname after my divorce or the end of my civil partnership';
    else if (dp) why = 'I\'ve changed my name by deed poll';
    else why = 'I\'ve married or formed a civil partnership and changed my surname';
    return [
      'Subject: Change of name: please update my records',
      '',
      'Dear ' + who + ',',
      '',
      'I\'m writing to let you know that my name has changed. ' + why + '.',
      '',
      'My old name: [your old full name]',
      'My new name: [your new full name]',
      'Employee or payroll number: [if you know it]',
      '',
      'I\'ve attached a copy of ' + proof.replace(/\byour\b/g, 'my') + '. I can bring the originals in if you need to see them.',
      '',
      'I\'ve already told HMRC, so my tax record should match what payroll sends them. Please could you update my name on:',
      '- payroll and my payslips',
      '- my workplace pension',
      '- my employee record and right to work record',
      '- my work email, ID badge and any systems I sign in to',
      '- workplace benefits, such as health cover, life cover or share schemes',
      '',
      'If you use a self-service HR system where I should make the change myself, please let me know.',
      '',
      'Kind regards,',
      '[your new full name]'
    ].join('\n');
  }
  function letterBlock(it) {
    if (!it.letter) return '';
    return '<details class="hr-letter"><summary>Your email to HR, ready to send (free)</summary>' +
      '<p class="hr-letter-hint">Fill in the parts in square brackets, then copy it into an email to your HR or payroll team. Attach a scan or photo of your document. If your employer has a self-service HR system, you may be able to make the change there instead.</p>' +
      '<label class="sr" for="hr-letter-text">Email to HR</label>' +
      '<textarea id="hr-letter-text" class="hr-letter-text" rows="18" spellcheck="true">' + esc(it.letter) + '</textarea>' +
      '<p class="hr-letter-tools"><button type="button" class="ghost-btn" data-letter="copy">Copy the email</button> ' +
      '<button type="button" class="ghost-btn" data-letter="mail">Open in my email app</button> ' +
      '<span class="fine hr-letter-done" role="status"></span></p></details>';
  }
  function letterParts(text) {
    var lines = text.split('\n');
    var subject = '';
    if (/^Subject:/i.test(lines[0] || '')) { subject = lines.shift().replace(/^Subject:\s*/i, ''); while (lines.length && !lines[0].trim()) lines.shift(); }
    return { subject: subject, body: lines.join('\n') };
  }
  document.getElementById('result-list').addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-letter]');
    if (!btn) return;
    var box = btn.closest('.hr-letter');
    var ta = box.querySelector('textarea');
    var note = box.querySelector('.hr-letter-done');
    if (btn.getAttribute('data-letter') === 'mail') {
      var p = letterParts(ta.value);
      location.href = 'mailto:?subject=' + encodeURIComponent(p.subject) + '&body=' + encodeURIComponent(p.body);
      return;
    }
    function done() { note.textContent = 'Copied.'; }
    function fallback() { ta.focus(); ta.select(); try { document.execCommand('copy'); done(); } catch (err) { note.textContent = 'Select the text and copy it.'; } }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, fallback);
    else fallback();
  });

  /* Build the list of items. Each item: phase, id, title, text, tag, urgent,
     org, and (added at the end) how and need. */
  function buildItems(a) {
    var items = [];
    var dp = needsDeedPoll(a);
    var hasPass = has(a.docs, 'passport');
    var hasLic = has(a.docs, 'licence');
    var ew = a.nation === 'england' || a.nation === 'wales';
    /* Married or formed a civil partnership outside the UK. Older saved lists
       used an "abroad" tick under docs, which we read as needing a translation. */
    var abroad = a.where ? a.where !== 'uk' : has(a.docs, 'abroad');
    var trans = a.where ? a.where === 'abroad-tr' : has(a.docs, 'abroad');
    var proof;
    if (dp) proof = a.reason === 'marriage' ? 'your deed poll and marriage or civil partnership certificate' + (trans ? ' (with its certified translation)' : '') : 'your signed deed poll';
    else if (a.reason === 'divorce') proof = 'your marriage or civil partnership certificate' + (trans ? ', its certified translation,' : '') + ' and your final order';
    else proof = 'your marriage or civil partnership certificate' + (trans ? ' and its certified translation' : '');
    var proofShort = dp ? 'deed poll' : (a.reason === 'divorce' ? 'marriage certificate' + (trans ? ', its translation' : '') + ' and final order' : 'certificate' + (trans ? ' and its translation' : ''));
    function add(phase, id, title, text, tag, urgent, org) {
      items.push({ phase: phase, id: id, title: title, text: text, tag: tag || '', urgent: !!urgent, org: org || '' });
    }

    /* The deed poll checklist's own first steps: the document itself. */
    function addDeedPollSteps() {
      var signed = a.dpstatus === 'signed';
      var scot = a.nation === 'scotland';
      if (!signed) {
        var nameText = 'Write out your full new name exactly as you\'ll use it: every first and middle name, in order, and your surname. This is the spelling every organisation will copy, so check it now. A new name needs at least one first name and a surname, can use letters, hyphens and apostrophes but not numbers or symbols, and mustn\'t be offensive or suggest a title you don\'t hold. A deed poll can\'t change a title (such as Mr or Dr) or just the capital letters in your name.';
        if (a.change === 'surname-to-middle') nameText += ' Moving your surname into your middle names is fine: write it where it will go, for example Jane Smith Taylor.';
        add(0, 'dp-name', 'Settle your new name, letter by letter', nameText, 'Decide');
      }
      if (signed) {
        add(0, 'deedpoll', 'Check your deed poll',
          'Check every name is spelt the way you\'ll use it, and that it\'s signed by you in your old and new names and by ' + (scot ? 'your witness' : 'two witnesses aged 18 or over, with their names, addresses and occupations') + '. Some organisations won\'t accept a witness who is a close relative or lives with you, or a handwritten deed poll.' + link('/guides/do-i-need-a-deed-poll/', 'Deed poll guide'), 'Check');
      } else if (scot) {
        add(0, 'deedpoll', 'Make your deed of change of name',
          'Scotland doesn\'t use deed polls in the same way. You can use a deed of change of name, signed in front of one witness, or a statutory declaration, made in front of a solicitor, notary or justice of the peace. If you were born or adopted in Scotland you can also record the change with' + link('https://www.nrscotland.gov.uk/', 'National Records of Scotland') + ', which gives you an updated birth certificate.', 'First');
      } else {
        add(0, 'deedpoll', 'Make your deed poll',
          'You can' + link('https://www.gov.uk/change-name-deed-poll', 'write one yourself for free') + ' using the wording on GOV.UK, or' + link('/deed-poll/', 'register interest in ours') + '. It needs three declarations: that you give up your old name, that you\'ll use your new name at all times, and that everyone should call you by it. Print it clearly rather than writing it by hand, as handwritten ones are more likely to be questioned. You don\'t have to enrol it with the court' + (a.nation === 'ni' ? ' (in Northern Ireland, the Royal Courts of Justice)' : '') + ', but a few banks and providers only accept an enrolled one, so ask your bank first if you\'re unsure.', 'First');
        add(0, 'dp-witnesses', 'Sign it with two witnesses',
          'Sign in your old name and your new name, in front of two adults aged 18 or over who know you. Choose people who aren\'t relatives, your partner or someone you live with, as some organisations refuse those. Each witness watches you sign, then signs and adds their full name, address and occupation.', 'Sign');
      }
      add(0, 'dp-copies', 'Make several signed originals',
        'Most organisations want to see an original, not a photocopy, and post it back. Print 3 or 4 copies and sign each one with your witnesses at the same time: every signed copy is an original, so you can send to several places at once. Keep one safe at home.', 'Sign');
      add(0, 'dp-use', 'Start using your new name straight away',
        'Your passport comes after the other steps. Before you apply, HM Passport Office wants to see at least one letter or document that already shows your new name, as well as your deed poll. So from the day you sign, use your new name everywhere, and keep the first letters that arrive in it. Any one of these will do:</p>' +
        PROOF_LIST + '<p>' +
        'The steps below are in the order that gets you one of these quickly. If you\'re changing only a small part of your name, such as a spelling, the passport office may ask for two.' + link('https://www.gov.uk/changing-passport-information/names-dont-match-official-documents', 'GOV.UK: other name changes'), 'Important', true);
    }

    /* Phase 0: before you start */
    if (a.reason === 'divorce' && a.order === 'unsure') {
      add(0, 'order-check', 'Check whether you have your final order',
        'If you have your final order (called a decree absolute before April 2022), you can usually use it with your marriage certificate instead of a deed poll. If not, you can still change your name now with a deed poll.', 'Check');
    }
    if (a.reason === 'deedpoll') {
      addDeedPollSteps();
    } else if (dp) {
      var dpText;
      if (has(a.docs, 'deedpoll')) {
        dpText = 'You already have one. Check it\'s signed by you and two witnesses aged 18 or over, and keep a few copies. Some organisations won\'t accept a witness who is a close relative or lives with you. Some organisations, including DVLA, also ask for a recent document that shows your new name, such as a bank letter or payslip.';
      } else if (a.nation === 'scotland') {
        dpText = 'In Scotland you can use a deed of change of name or a statutory declaration. If you were born in Scotland you can also record the change with National Records of Scotland. Make a few copies once it\'s signed.';
      } else {
        dpText = 'A deed poll is a statement that you\'ve changed your name, signed by you and two witnesses aged 18 or over (ideally not close relatives or people you live with). You can' + link('https://www.gov.uk/change-name-deed-poll', 'write one yourself for free') + ', or enrol it with the court if you want an official record' + (a.nation === 'ni' ? ' (in Northern Ireland, at the Royal Courts of Justice)' : '') + '. Make a few signed copies.';
        dpText += ' Some organisations, including DVLA, also ask for a recent document showing your new name.';
      }
      if (a.reason === 'divorce') dpText = 'You may not need one. HM Passport Office lets you go back to a previous surname without a final order, using your birth certificate and marriage certificate. Banks and most others ask for a final order or a deed poll, so until your final order arrives a deed poll is the simplest way to cover everyone. ' + dpText;
      if (a.reason === 'marriage') dpText = (a.name === 'meshed' ? 'A new combined surname' : 'A change to your first or middle name') + ' isn\'t covered by your marriage certificate, so you\'ll need a deed poll. ' + dpText;
      add(0, 'deedpoll', has(a.docs, 'deedpoll') ? 'Check your deed poll' : 'Make your deed poll', dpText + link('/guides/do-i-need-a-deed-poll/', 'Deed poll guide'), 'First');
    } else if (a.reason === 'marriage' && a.name === 'double') {
      add(0, 'double-note', 'You don\'t need a deed poll',
        'Your certificate is enough for a double-barrelled name made from both your surnames as they appear on it.' + link('/guides/double-barrelled-surnames/', 'Read more'), 'Good news');
    }
    if (abroad && a.reason !== 'deedpoll') {
      var future = a.stage === 'future';
      add(0, 'abroad', future ? 'Make sure you\'ll get an official certificate' : 'Check your certificate from abroad',
        'Organisations here need the civil marriage or civil partnership certificate issued by the authorities in the country where you ' + (future ? 'marry' : 'married') + '. A certificate from a religious ceremony counts only if that ceremony is legal in that country, and a souvenir certificate from a wedding planner or tour operator won\'t be accepted. Check your names are spelt the same as on your passport, as differences cause delays.</p><p>' +
        'The UK doesn\'t register marriages that take place abroad, so you can\'t swap it for a UK certificate, but it\'s just as valid here. Most organisations won\'t ask for an apostille (a stamp from the issuing country that confirms the certificate is genuine), but now and then one does. It can only come from the country that issued the certificate, so if you\'re ordering copies from there anyway, ask about one at the same time.' +
        (a.reason === 'divorce' ? ' If your divorce was also granted outside the UK, use that document as your final order, with a certified translation if it isn\'t in English. If you\'re unsure whether a divorce from abroad is recognised here, ask a solicitor.' : '') +
        (dp ? '' : ' If an organisation won\'t accept your certificate, a deed poll is a simple backup that you can use alongside it.') +
        link('/guides/married-abroad/', 'Married abroad guide'), 'Check');
      if (trans) {
        add(0, 'translation', 'Get a certified English translation',
          'HM Passport Office and most other organisations ask for a certified translation alongside the original certificate. Any professional translator can do it. The translation must say it\'s a true and accurate translation of the original, and show the date and the translator\'s full name and contact details. Ask for a few signed copies, so you can send one with each original.' + link('https://www.gov.uk/certifying-a-document/certifying-a-translation', 'GOV.UK: certifying a translation'), 'First');
      }
    }
    if ((a.reason === 'marriage' || a.reason === 'divorce') && !has(a.docs, 'copies') && abroad) {
      add(0, 'copies', a.reason === 'divorce' ? 'Order extra copies of your marriage certificate and final order' : 'Order extra copies of your certificate',
        (a.reason === 'divorce' ? 'Ask the court for an extra copy of your final order. ' : '') +
        'Order 2 or 3 extra official copies of your marriage or civil partnership certificate from the civil registry in the country where you ' + (a.stage === 'future' ? 'marry' : 'married') + ', so you can post to several places at once and never risk your only one. You can\'t order copies from the General Register Office here, because marriages abroad aren\'t registered in the UK. Photocopies aren\'t accepted by DVLA or the passport office.', 'Varies');
    } else if ((a.reason === 'marriage' || a.reason === 'divorce') && !has(a.docs, 'copies')) {
      var copyText = a.reason === 'marriage'
        ? 'Order 2 or 3 extra official copies of your certificate, so you can post to several places at once and never risk your only one. ' + (a.nation === 'scotland' ? 'Order them from National Records of Scotland or your local registrar.' : a.nation === 'ni' ? 'Order them from the General Register Office for Northern Ireland.' : 'Order them from the register office where you married, or' + link('https://www.gov.uk/order-copy-birth-death-marriage-certificate', 'from the General Register Office') + ' (£12.50 each).') + ' Photocopies aren\'t accepted by DVLA or the passport office.'
        : 'Ask the court for an extra copy of your final order, and order an extra copy of your marriage certificate' + link('https://www.gov.uk/order-copy-birth-death-marriage-certificate', 'from the General Register Office') + ', so you can post to several places at once.';
      add(0, 'copies', a.reason === 'divorce' ? 'Order extra copies of your marriage certificate and final order' : 'Order extra copies of your certificate', copyText, 'Online');
    }
    var today = new Date(); today.setHours(0, 0, 0, 0);
    if (a.stage === 'future' && hasPass && a.trip !== 'no') {
      var wd = a.wedding ? new Date(a.wedding + 'T00:00:00') : null;
      var when = '';
      if (wd && wd > today) {
        var opens = new Date(wd); opens.setMonth(opens.getMonth() - 3);
        when = opens <= today ? ' You can already apply for option B.' : ' For option B you can apply from about ' + fmt(opens) + '.';
      }
      add(0, 'honeymoon', 'Decide which name to travel in',
        'The name on your tickets must match your passport. <b>Option A</b> (most people): book in your current name, travel on your current passport, and change it when you\'re back. <b>Option B</b>: get a passport in your new name before the wedding, using form PD2 signed by your registrar or minister (councils often charge a fee, such as £30). Your old passport is cancelled and the new one can\'t be used until the wedding day, so you can\'t travel abroad in between.' + when + link('/guides/honeymoon-passport/', 'Honeymoon passport guide'), 'Decide', true);
    } else if (a.stage !== 'future' && hasPass && a.trip !== 'no') {
      add(0, 'travel', 'Hold off on your passport until after your trip',
        'Travel on your current passport, with tickets in the same name. Send it off for a new one when you\'re back, as you won\'t have it while it\'s being processed.', 'Timing', true);
    }
    if (a.reason === 'divorce' && !dp) {
      add(0, 'divorce-use', 'Start using the name you\'re going back to',
        'Your passport is the last thing to change. Before you apply, HM Passport Office wants to see at least one letter or document that already shows the name you\'re going back to. So from today, use that name everywhere, and keep the first letters that arrive in it. Any one of these will do:</p>' +
        PROOF_LIST + '<p>' +
        'The steps below are in the order that gets you one of these quickly.' + link('https://www.gov.uk/changing-passport-information', 'GOV.UK: passport name change'), 'Important', true);
    }
    if (a.reason === 'divorce' && !dp && hasPass) {
      var earlier = a.prev === 'earlier';
      var orderFrom = a.nation === 'scotland' ? ' from' + link('https://www.nrscotland.gov.uk/', 'National Records of Scotland') : a.nation === 'ni' ? ' from' + link('https://www.nidirect.gov.uk/services/order-birth-certificate-online', 'GRO Northern Ireland') : ' from' + link('https://www.gov.uk/order-copy-birth-death-marriage-certificate', 'the General Register Office');
      add(0, 'birth-cert', earlier ? 'Find your birth certificate and your earlier marriage certificate' : 'Find your birth certificate',
        (earlier
          ? 'You need these for your passport. Going back to a surname from an earlier marriage, HM Passport Office wants to see how each name links to the next: your birth certificate, the certificate from your earlier marriage or civil partnership (which shows the name you\'re going back to), and your most recent marriage certificate. Almost everywhere else, your most recent marriage certificate and final order are enough, because that certificate shows the surname you used before. We say below where a birth certificate is also asked for. If you can\'t find one, order a copy now, as it can take a few weeks'
          : 'You need it for your passport: HM Passport Office asks for it when you go back to a previous surname. Almost everywhere else, your marriage certificate and final order are enough, and we say below where it\'s also asked for. If you can\'t find it, order a copy now, as it can take a few weeks') +
        orderFrom + '.', 'Check');
    }
    add(0, 'inventory', 'Make a list of everywhere that has your name',
      'This checklist covers the main ones. To catch the rest, look through a few months of bank statements and search your email for "account", "policy" and "membership". Keep a note of what you send, where and when.', 'List');

    /* Phase 1: passport. Going back to a previous surname, HM Passport Office
       wants proof you already use the name, so it moves after the money steps. */
    var passPhase = (a.reason === 'divorce' && !dp) || a.reason === 'deedpoll' ? 3 : 1;
    if (hasPass) {
      var pText;
      if (a.reason === 'deedpoll') {
        pText = 'Do this once a few of the steps above are done. Apply online (£102) or by post (£115.50). Send an original signed ' + (a.nation === 'scotland' ? 'deed of change of name or statutory declaration' : 'deed poll') + ', proof of any earlier name changes (such as your marriage certificate), and at least one document showing you\'re using your new name, such as a payslip, a letter from HMRC, your employer or your council, or your updated driving licence. Don\'t book travel in your new name until the new passport arrives, as its number will be different.';
        if (has(a.life, 'visa')) pText += ' A visa in your old passport may stop being valid, so check with whoever issued it first.';
      } else if (a.reason === 'divorce' && !dp) {
        pText = 'Do this once a few of the steps above are done. Going back to a previous surname, HM Passport Office wants a document showing you already use the name, such as a payslip, a letter from HMRC, your employer or your council, or your updated driving licence (see the proof list in step 1). Apply online (£102) or by post (£115.50) and send your birth certificate, ' + (a.prev === 'earlier' ? 'the certificate from your earlier marriage (it links your birth surname to the name you\'re going back to), your most recent marriage certificate showing both names,' : 'your marriage certificate showing both names,') + ' a signed statement that you\'ve gone back to your previous name for all purposes, and that document.';
        if (trans) pText += ' Include the certified translation of your marriage certificate from abroad.';
      } else {
        pText = 'Apply online (£102) or by post (£115.50) with ' + proof + ' and your current passport. Either way, your documents go by post and are sent back to you.';
        if (abroad) pText += ' Send the original certificate from abroad, not a copy. Once your new passport arrives, use it as your proof of name wherever it\'s accepted, so your certificate spends less time in the post.';
      }
      if (a.stage === 'future') pText += ' If you\'re keeping your current passport for the honeymoon, apply when you\'re back.';
      add(passPhase, 'passport', 'Update your passport', pText + link('https://www.gov.uk/changing-passport-information', 'GOV.UK: passport name change'), 'Online + post', false, a.reason === 'marriage' ? checked('hm-passport-office') : '');
    } else if (has(a.life, 'visa')) {
      add(1, 'own-passport', 'Update your passport with your own country',
        'If you have a non-UK passport, ask your country\'s embassy or consulate how to change your name on it. Your new passport then helps with UKVI and everything else.', 'Varies');
    } else {
      add(1, 'no-passport', 'No UK passport? You can skip this step',
        'Use ' + proof + ' as your proof instead. Your driving licence, once updated, will help as photo ID.', 'Skip');
    }

    /* Phase 2: government */
    add(2, 'hmrc', 'Tell HMRC',
      'Online with your Government Gateway login or the HMRC app. No documents needed. Your National Insurance number stays the same. Do this before telling your employer.' + link('https://www.gov.uk/tell-hmrc-change-of-details', 'GOV.UK: tell HMRC'), 'Online', false, checked('hmrc'));
    if (hasLic && a.nation === 'ni') {
      add(2, 'dva', 'Update your driving licence with DVA',
        'In Northern Ireland you can\'t do this online. Fill in form DL1 and post it to DVA with your licence and ' + proof + '.' + link('https://www.nidirect.gov.uk/articles/keeping-your-driving-licence-date', 'nidirect: driving licence changes'), 'Post', true, checked('dva-licence'));
    } else if (hasLic) {
      add(2, 'dvla', 'Update your driving licence with DVLA',
        'Free, by post only. Fill in form D1 (from a Post Office or DVLA\'s website) and send it with your licence and your original ' + proofShort + (dp ? '' : ', or just write your new passport number on the form if you\'ve already got it') + '. The law says you must update it. You can keep driving while you wait.' + link('https://www.gov.uk/change-name-driving-licence', 'GOV.UK: driving licence'), 'Post', true, checked('dvla-licence'));
    }
    if (has(a.life, 'car')) {
      add(2, 'v5c', 'Update your car\'s log book (V5C)',
        'Free, by post. Write your new name in the change of details section of your V5C and post it to DVLA, Swansea SA99 1BA, with a short covering letter. You can be fined up to £1,000 if it\'s out of date.' + link('/guides/driving-licence-name-change/', 'How to do it'), 'Post', true, checked('dvla-v5c'));
    }
    if (a.nation === 'ni') {
      add(2, 'vote', 'Update the electoral register', 'In Northern Ireland the electoral register is run by the Electoral Office.', 'Online', false, 'eoni');
    } else {
      add(2, 'vote', 'Update the electoral register',
        'Register to vote again with your new name. It takes about 5 minutes and you\'ll need your National Insurance number.' + (a.place && a.place.district ? ' Your application goes to ' + esc(councilFor(a)) + '\'s electoral services team, who may write to you to confirm.' : '') + link('https://www.gov.uk/register-to-vote', 'GOV.UK: register to vote'), 'Online');
    }
    if (has(a.life, 'benefits')) {
      add(2, 'benefits', 'Tell the benefits you get',
        'Universal Credit: report it in your online journal. Child Benefit: online, by phone or letter. State Pension: call or write to the Pension Service. Some may ask to see ' + proof + '.' + link('https://www.gov.uk/report-benefits-change-circumstances', 'GOV.UK: report a change'), 'Online or phone');
    }
    if (has(a.life, 'studentloan')) {
      var sf = { england: ['Student Finance England', 'student-finance-england'], wales: ['Student Finance Wales', 'student-finance-wales'], scotland: ['SAAS (Student Awards Agency Scotland)', 'saas'], ni: ['Student Finance NI', 'student-finance-ni'] }[a.nation] || ['the Student Loans Company', 'slc'];
      add(2, 'slc', 'Tell ' + sf[0],
        'Your loan is repaid through the Student Loans Company. Update your details in your online account or call them. They may ask for a copy of ' + proof + '.', 'Online or phone', false, sf[1] || 'slc');
    }
    if (has(a.life, 'visa')) {
      add(2, 'ukvi', 'Update your UKVI account',
        'If you have an eVisa, update your name in your UKVI account, usually once you have a passport in your new name. We can\'t give immigration advice, so speak to a regulated immigration adviser if you\'re unsure about anything.' + link('https://www.gov.uk/evisa/update-ukvi-account', 'GOV.UK: update your UKVI account'), 'Online', false, checked('ukvi-evisa'));
    }

    /* Phase 3: money and work */
    var banks = {
      lloyds: ['Lloyds, Halifax or Bank of Scotland', 'Fill in their change of name form, signed in your old and new names, and take it to a branch or post it by recorded delivery with your original or certified ' + proofShort + '. One change covers all their brands, including MBNA.', 'Branch or post'],
      hsbc: ['HSBC', 'Visit a branch with photo ID in your previous name and ' + proof + '.', 'Branch'],
      natwest: ['NatWest or RBS', 'Use the change of name form in the app, then email a photo of ' + proof + (a.reason === 'divorce' && !dp ? '. Going back to a previous name, they also ask for your birth certificate' : '') + '. Or phone or visit a branch. Takes 2 to 4 working days.', 'App'],
      barclays: ['Barclays', 'Visit a branch, or post their change of name form with ' + proof + '. Barclaycard is separate: send clear copies (not originals) by letter.', 'Branch or post'],
      nationwide: ['Nationwide', 'Visit a branch, or post their form with a certified copy of ' + proof + '. Don\'t post originals. Virgin Money accounts need a separate request.', 'Branch or post'],
      santander: ['Santander', 'Check their website for how they want to be told. Most high street banks want to see ' + proof + ' in a branch or by post.', 'Varies'],
      appbank: ['Your app bank', 'Usually done in the in-app chat with a photo of your new ID or ' + proof + '.', 'App'],
      otherbank: ['Other banks and building societies', 'Ask each one how they want to be told. Most accept ' + proof + '. Keep one card in your old name until your passport matches.', 'Varies']
    };
    /* Each named bank's own checked steps (guidance file), under the general advice. */
    var BANK_ORG = { lloyds: 'lloyds', hsbc: 'hsbc', natwest: 'natwest', barclays: 'barclays', nationwide: 'nationwide', santander: 'santander' };
    Object.keys(banks).forEach(function (k) {
      if (has(a.accts, k)) add(3, 'bank-' + k, banks[k][0], banks[k][1], banks[k][2], false, BANK_ORG[k]);
    });
    if (has(a.accts, 'cards')) add(3, 'cards', 'Credit cards and loans', 'Usually an online upload, a call or a letter with a copy of ' + proof + '. Car finance too.', 'Varies');
    if (has(a.accts, 'mortgage') || has(a.life, 'home')) add(3, 'mortgage', 'Your mortgage lender', 'Usually by post or in a branch with ' + proof + '. A joint mortgage may need both your signatures.', 'Post or branch');
    if (has(a.life, 'employed')) {
      add(3, 'employer', 'Your employer and payroll', 'Email ' + (state.employer ? 'HR or payroll at ' + esc(state.employer) : 'your HR or payroll team') + ' with a copy of ' + proof + ', after you\'ve told HMRC. Ask them to update workplace benefits like health and life cover too. We\'ve written the email for you below.', 'Email');
      items[items.length - 1].letter = hrLetter(a, proof, dp);
    }
    if (has(a.life, 'director')) add(3, 'companies-house', 'Tell Companies House', 'Directors must report a name change within 14 days. It\'s free online, or by post with form CH01. Update the company\'s own records too.' + link('https://www.gov.uk/file-changes-to-a-company-with-companies-house', 'GOV.UK: Companies House'), 'Online', true, checked('companies-house'));
    if (has(a.accts, 'wpension')) add(3, 'wpension', 'Your workplace pension', 'Often updated through payroll. If not, use the provider\'s online account, which may ask for a certified copy of ' + proof + '.', 'Online');
    if (has(a.accts, 'ppension')) add(3, 'ppension', 'Personal and old workplace pensions', 'Mostly by post, with a signed letter or form and a certified copy of ' + proof + '. Old pensions are easy to forget, so check old payslips. To find the contact details of a pension from an old job, use the free government Pension Tracing Service.' + link('https://www.gov.uk/find-pension-contact-details', 'GOV.UK: find pension contact details'), 'Post');
    if (has(a.accts, 'invest')) add(3, 'invest', 'ISAs and investments', 'Usually an online upload or post with a certified copy of ' + proof + '.', 'Online or post');
    if (has(a.accts, 'bonds')) add(3, 'bonds', 'Premium Bonds (NS&I)', 'In your NS&I online account or by post, with ' + proof + '.', 'Online or post', false, checked('nsi'));
    if (has(a.accts, 'paypal')) add(3, 'paypal', 'PayPal, Wise and similar', 'In your account settings, usually with an upload of your new ID or ' + proof + '.', 'Online');

    /* Phase 4: home, health, insurance */
    if (has(a.accts, 'carins') || has(a.life, 'car')) add(4, 'carins', 'Car insurance', 'Tell your insurer as soon as possible, online or by phone. Out-of-date details can put your cover at risk.', 'Online or phone', true);
    if (has(a.accts, 'travelins')) add(4, 'travelins', 'Travel insurance', 'The name on your policy should match the passport you travel on. Update it before your next trip.', 'Online or phone');
    add(4, 'gp', 'Your GP surgery', 'This updates your NHS record, so hospitals and the NHS App pick up your new name. Use the surgery\'s online form or ask at reception. Some want to see ' + proof + ' in person.', 'Online or in person', false, a.nation === 'england' ? checked('gp-nhs') : '');
    if (has(a.accts, 'dentist')) add(4, 'dentist', 'Dentist and optician', 'They keep their own records. Tell them by phone or at your next visit.', 'Phone');
    if (has(a.accts, 'healthins')) add(4, 'healthins', 'Private health insurance', 'In your online account or by phone. They may ask for a copy of ' + proof + '.', 'Online or phone');
    if (has(a.accts, 'homeins')) add(4, 'homeins', 'Home and contents insurance', 'Online or by phone with your policy number. Pet and gadget cover too.', 'Online or phone');
    if (has(a.accts, 'lifeins')) add(4, 'lifeins', 'Life cover', 'Usually a signed letter and a certified copy of ' + proof + ', by post or secure upload.', 'Post');
    var cPhase = passPhase === 3 ? 3 : 4;
    var scotWater = a.nation === 'scotland' ? ' In Scotland your water charges are on the same bill, so this covers water too.' : '';
    if (a.nation === 'ni') {
      add(cPhase, 'council', 'Rates', 'Northern Ireland has rates instead of council tax, collected by Land and Property Services.', 'Online', false, 'ni-rates');
    } else if (a.place && a.place.district) {
      var cName = councilName(a.place.district);
      var cid = G && G.councils[councilKey(a.place.district)];
      var co = cid && G.orgs[cid];
      if (co && co.v) add(cPhase, 'council', 'Council tax: ' + co.n, 'Your council\'s own steps:' + scotWater, 'Online', false, cid);
      else add(cPhase, 'council', 'Council tax: ' + (co ? co.n : cName), 'We haven\'t checked ' + esc(cName) + '\'s process yet. Most councils have a change of details or change of name form on their website, in the council tax section. Some ask for a copy of ' + proof + '.' + scotWater + (co && co.h ? ' ' + extLink(co.h, esc(cName) + ' website') : link('https://www.gov.uk/find-local-council', 'Find your council\'s website')), 'Online');
    } else {
      add(cPhase, 'council', 'Council tax', 'Use the online form on your council\'s website. Some councils ask for a copy of ' + proof + '.' + scotWater + link('https://www.gov.uk/find-local-council', 'Find your council\'s website'), 'Online');
    }
    if (has(a.life, 'rent')) add(4, 'landlord', 'Your landlord or letting agent', 'Email them a copy of ' + proof + '.', 'Email');
    if (has(a.accts, 'energy')) add(4, 'energy', 'Gas and electricity', 'Usually by chat, email or phone, not in the app. They may ask for a copy of ' + proof + '.', 'Chat or phone');
    if (has(a.accts, 'water')) {
      if (a.nation === 'scotland') add(4, 'water', 'Water', 'Your water charges are on your council tax bill, so updating your council tax covers it.', 'Covered');
      else if (a.nation === 'ni') add(4, 'water', 'Water', 'Homes in Northern Ireland don\'t get water bills, so there\'s usually nothing to update.', 'Skip');
      else add(4, 'water', 'Water', 'Online form or phone, with your account number.', 'Online or phone');
    }
    if (has(a.accts, 'broadband')) add(4, 'broadband', 'Broadband and TV', 'By chat or phone after security checks.', 'Chat or phone');
    if (has(a.accts, 'mobile')) add(4, 'mobile', 'Mobile phone', 'By chat, phone or in store. Some ask to see your new ID.', 'Chat or phone');
    if (has(a.accts, 'tv')) add(4, 'tv', 'TV Licence', 'Online with your licence number, your old surname and postcode. No documents needed.' + link('https://www.tvlicensing.co.uk/', 'TV Licensing'), 'Online', false, checked('tv-licensing'));
    if (has(a.life, 'kids')) add(4, 'school', 'School or nursery', 'Email the office so letters and emergency contacts match.', 'Email');

    /* Phase 5: everything else */
    if (has(a.life, 'home')) {
      if (ew) add(5, 'land', 'HM Land Registry', 'Free, by post. Send form AP1 with an identity form (ID1 or ID3), ' + proof + ' (original or certified copy) and a document in your former name. Originals are sent back.', 'Post', false, checked('hm-land-registry'));
      else if (a.nation === 'scotland') add(5, 'land', 'Registers of Scotland', 'Ask Registers of Scotland how to update your name on your property\'s title. It\'s optional but makes selling easier.', 'Varies', false, checked('registers-scotland'));
      else add(5, 'land', 'Land and Property Services', 'Ask Land and Property Services how to update your name on your property\'s title. It\'s optional but makes selling easier.', 'Varies', false, checked('lps-ni-land'));
    }
    if (has(a.life, 'regulated')) add(5, 'regulator', 'Your professional register', 'Bodies like the NMC, GMC, HCPC, SRA or Teaching Regulation Agency usually take an upload of a certified copy of ' + proof + ' in your online account.' + (a.reason === 'divorce' && !dp ? ' The Teaching Regulation Agency also asks for your birth certificate.' : ''), 'Online');
    if (has(a.life, 'member')) add(5, 'member', 'Professional bodies and trade unions', 'Update your name in your member account (for example CIPD, ACCA, ICAEW, CIMA, RICS, CIOB, BACP or your union). Some ask for ' + proof + ', especially if they reissue your membership certificate.', 'Online');
    if (has(a.life, 'selfemp')) add(5, 'selfemp', 'Clients and invoices', 'Update your invoices, email signature and the bank details your clients hold.', 'Self-service');
    if (has(a.life, 'will')) add(5, 'will', 'Your will and lasting power of attorney', (a.reason === 'marriage' && a.nation !== 'scotland' ? 'In England, Wales and Northern Ireland, getting married usually cancels an earlier will, so you may need a new one anyway. ' : '') + 'Speak to a solicitor about updating them.', 'Solicitor');
    if (has(a.accts, 'airline')) add(5, 'airline', 'Airline and rail accounts', 'Update frequent flyer accounts once your new passport arrives. Railcards may need reissuing.', 'Online');
    if (has(a.accts, 'subs')) add(5, 'subs', 'Gym, subscriptions and loyalty cards', 'Usually in your account settings. No documents needed.', 'Online');
    add(5, 'online', 'Email, social media and online shopping', 'Change your display names, email signature and delivery names when it suits you.', 'Self-service');

    /* Divorce: the passport goes last in its phase, after the banks. */
    if (passPhase === 3) {
      var pi = items.filter(function (i) { return i.id === 'passport'; });
      items = items.filter(function (i) { return i.id !== 'passport'; }).concat(pi);
    }

    /* How each step is done and what you'll need, shown as two short lines
       above the step's own explanation. */
    var passNeed = a.reason === 'deedpoll'
      ? 'Your original signed ' + (a.nation === 'scotland' ? 'deed of change of name or statutory declaration' : 'deed poll') + ', proof of any earlier name change, one document showing your new name in use, and a new photo'
      : (a.reason === 'divorce' && !dp)
        ? 'Your birth certificate, ' + (a.prev === 'earlier' ? 'your earlier and most recent marriage certificates' : 'your marriage certificate') + ', a signed statement that you\'ve gone back to your previous name, one document already in that name, and a new photo'
        : 'Your current passport, ' + proof + ', and a new photo';
    var NEED = {
      copies: 'A debit or credit card to order them',
      'divorce-use': 'Nothing to send. Keep the first letters that arrive in the name you\'re going back to.',
      'dp-use': 'Nothing to send. Keep the first letters that arrive in your new name.',
      'dp-witnesses': 'Two adult witnesses who aren\'t relatives, your partner or someone you live with',
      'dp-copies': 'A printer, and your witnesses at the same time',
      'birth-cert': a.prev === 'earlier' ? 'Your birth certificate and the certificate from your earlier marriage or civil partnership' : 'Your birth certificate',
      inventory: 'Your bank statements and your email inbox',
      passport: passNeed,
      hmrc: 'Your Government Gateway login or the HMRC app. No documents.',
      dvla: 'Form D1, your driving licence and your original ' + proofShort,
      dva: 'Form DL1, your driving licence and ' + proof,
      v5c: 'Your log book (V5C) and a short covering letter',
      vote: 'Your National Insurance number',
      slc: 'Your online account login. They may ask for a copy of ' + proof,
      ukvi: 'Your UKVI account login and your new passport',
      'bank-lloyds': 'Their change of name form, signed in your old and new names, and your original or certified ' + proofShort,
      'bank-hsbc': 'Photo ID in your previous name and ' + proof,
      'bank-natwest': 'A photo of ' + proof + (a.reason === 'divorce' && !dp ? ', and your birth certificate' : ''),
      'bank-barclays': 'Their change of name form and ' + proof,
      'bank-nationwide': 'Their form and a certified copy of ' + proof,
      council: 'Your council tax account number. Some councils ask for a copy of ' + proof,
      water: 'Your account number',
      broadband: 'Your account details, to get through security checks',
      mobile: 'Your account details. Some ask to see your new ID.',
      tv: 'Your licence number, your old surname and your postcode. No documents.',
      school: 'Nothing, just an email',
      land: 'Form AP1, an identity form (ID1 or ID3), ' + proof + ' and a document in your former name',
      airline: 'Your new passport',
      will: 'Your current will',
      selfemp: 'No documents', online: 'No documents', subs: 'No documents'
    };
    items.forEach(function (it) {
      it.how = HOW_WORDS[it.tag] || '';
      var need = NEED[it.id];
      if (need === undefined) {
        var plain = it.text.replace(/<[^>]+>/g, '');
        if (/No documents/.test(plain)) need = 'No documents';
        else if (plain.indexOf(proof) !== -1) need = (/certified copy of/.test(plain) ? 'A certified copy of ' : 'A copy of ') + proof;
      }
      it.need = need || '';
    });

    return items;
  }

  /* ---------- rendering ---------- */
  function render(a, scroll) {
    var resultList = document.getElementById('result-list');
    var summary = document.getElementById('result-summary');
    quiz.hidden = true;
    intro.hidden = true;
    result.hidden = false;

    if (a.reason === 'marriage' && a.name === 'keep') {
      document.getElementById('result-title').textContent = 'You don\'t need to change anything';
      summary.textContent = 'Keeping your name is your choice and nothing changes in law. You can still use your partner\'s surname socially. If your partner is changing their name, this checklist can help them too.';
      resultList.innerHTML = '';
      document.getElementById('result-progress').textContent = '';
      document.querySelector('.result-meter').hidden = true;
      saveBox.hidden = true;
      if (scroll) document.getElementById('result-title').focus();
      return;
    }
    document.querySelector('.result-meter').hidden = false;
    saveBox.hidden = false;
    document.getElementById('result-title').textContent = TITLE;
    var remText = document.getElementById('reminders-text');
    if (remText) remText.textContent = a.reason === 'marriage' && a.wedding
      ? 'Also send me a few reminders, timed around my wedding date, about the steps that are left.'
      : 'Also send me a few reminders about the steps that are left.';

    var items = buildItems(a);
    var post = items.filter(function (i) { return /Post|Branch/.test(i.tag); }).length;
    summary.innerHTML = 'You have <b>' + items.length + ' steps</b>' + (post ? ', and <b>' + post + '</b> of them need a letter, a form in the post or a branch visit' : '') + '. Work through them in this order. Tick each one when it\'s confirmed, not when you send it.';

    var html = '';
    var shown = 0;
    /* Paid plan: who does each step. */
    var whoOf = {};
    if (planOn()) items.forEach(function (it) { whoOf[it.id] = whoFor(it, a); });
    if (plan) html += planPanel(items, whoOf);
    /* "Do soon" round-up at the top. Each item also stays in its own step below;
       both boxes share data-id, so ticking either one ticks both. */
    var soon = items.filter(function (i) { return i.urgent; });
    var stepNo = {}, n = 0;
    PHASES.forEach(function (p, idx) { if (items.some(function (i) { return i.phase === idx; })) stepNo[idx] = ++n; });
    if (soon.length) {
      html += '<section class="phase soon-phase" aria-labelledby="soon-h"><h3 id="soon-h"><span class="tag urgent">Do soon</span> Start with these</h3>' +
        '<p class="phase-blurb">These ' + (soon.length === 1 ? 'step is' : soon.length + ' steps are') + ' time-sensitive. ' + (soon.length === 1 ? 'It also sits' : 'Each one also sits') + ' in its step below, with the details, and ticking it here ticks it there too.</p><ul class="soon-list">';
      soon.forEach(function (it) {
        var done = !!state.ticks[it.id];
        html += '<li class="soon-item' + (done ? ' done' : '') + '">' +
          '<input type="checkbox" id="s-' + it.id + '" data-id="' + it.id + '"' + (done ? ' checked' : '') + '>' +
          '<label for="s-' + it.id + '"><b>' + esc(it.title) + '</b></label>' +
          '<a class="soon-jump" href="#item-' + it.id + '">Details in step ' + ('0' + stepNo[it.phase]).slice(-2) + '</a></li>';
      });
      html += '</ul></section>';
    }
    PHASES.forEach(function (p, idx) {
      var group = items.filter(function (i) { return i.phase === idx; });
      if (!group.length) return;
      var blurb = (a.reason === 'deedpoll' && DEEDPOLL_BLURBS[idx]) || (a.reason === 'divorce' && !needsDeedPoll(a) && DIVORCE_BLURBS[idx]) || p.blurb;
      shown += 1;
      html += '<section class="phase"><h3><span class="phase-n">' + ('0' + shown).slice(-2) + '</span>' + p.title + '</h3><p class="phase-blurb">' + blurb + '</p><ul class="todo-list">';
      group.forEach(function (it) {
        var done = !!state.ticks[it.id];
        var w = whoOf[it.id];
        /* A named organisation with checked steps shows its own How and proof. */
        var orgFacts = it.org && G && G.orgs[it.org] && G.orgs[it.org].m;
        var facts = !orgFacts && (it.how || it.need)
          ? '<dl class="step-facts">' + (it.how ? '<dt>How</dt><dd>' + esc(it.how) + '</dd>' : '') + (it.need ? '<dt>You\'ll need</dt><dd>' + esc(it.need) + '</dd>' : '') + '</dl>'
          : '';
        html += '<li class="todo-item' + (done ? ' done' : '') + (w ? ' who-' + w + '-item' : '') + '" id="item-' + it.id + '">' +
          '<input type="checkbox" id="t-' + it.id + '" data-id="' + it.id + '"' + (done ? ' checked' : '') + '>' +
          '<div><label for="t-' + it.id + '"><b>' + esc(it.title) + '</b></label>' +
          (it.tag ? ' <span class="tag">' + esc(it.tag) + '</span>' : '') +
          (it.urgent ? ' <span class="tag urgent">Do soon</span>' : '') +
          whoLine(w, it.id) + facts +
          '<p>' + it.text + '</p>' + (it.org ? orgBlock(it.org) : '') + pickerBlock(it.id, a) + letterBlock(it) +
          '<div class="step-notes" data-notes="' + it.id + '"></div></div></li>';
      });
      html += '</ul></section>';
    });
    resultList.innerHTML = html;
    /* The save box goes after the "Do soon" round-up, before the steps. */
    resultList.insertBefore(saveBox, resultList.querySelector('.phase:not(.soon-phase):not(.plan-panel)'));
    applyAccountUI();
    drawNotes();
    if (showFilter !== 'all') filterSteps(showFilter);
    showInbox(items);
    showWebFinds(items);
    updateProgress();
    pushSoon();
    if (scroll) { document.getElementById('result-title').focus({ preventScroll: true }); result.scrollIntoView({ block: 'start' }); }
  }

  /* ---------- paid plan: who does each step ---------- */
  function planOn() {
    return !!(plan && (has(plan.products, 'wedding') || has(plan.products, 'divorce')));
  }
  function whoFor(it, a) {
    if (WHO_NONE.indexOf(it.id) !== -1 || /^(Skip|Covered|Good news)$/.test(it.tag)) return '';
    if (WHO_US.indexOf(it.id) !== -1) return 'us';
    if (WHO_YOU.indexOf(it.id) !== -1) return 'you';
    var org = it.org || (a.picks || {})[it.id];
    var o = org && G && G.orgs[org];
    if (o && o.w) return o.w === 'customer' ? 'you' : o.w;
    if (/^(Post|Email)$/.test(it.tag)) return 'us';
    if (/^(Online|App|Branch|Chat or phone|Self-service|Online or in person)$/.test(it.tag)) return 'you';
    return 'checking';
  }
  function whoLine(w, id) {
    if (!w) return '';
    var st = w === 'us' && state.status ? WE_STATUS[state.status[id]] : '';
    return '<p class="who-line"><span class="who who-' + w + '">' + WHO_LABEL[w] + '</span>' + (st ? ' <span class="who-status">' + esc(st) + '</span>' : '') + '</p>';
  }
  function planPanel(items, whoOf) {
    var p = plan.products || [];
    var name = has(p, 'divorce') ? 'Going back to your name' : has(p, 'wedding') ? 'Your name change after your wedding' : 'Your Deed Poll';
    var h = '<section class="phase plan-panel" aria-labelledby="plan-h"><p class="plan-eyebrow">Your plan</p><h3 id="plan-h">' + name +
      (has(p, 'deed_poll') && planOn() ? ', with a Deed Poll' : '') + '</h3>';
    if (!planOn()) {
      return h + '<p>We\'re making your Deed Poll. We\'ll email you when it\'s checked and posted. The list below is free to use alongside it.</p></section>';
    }
    var n = { us: 0, you: 0, checking: 0 };
    items.forEach(function (it) { if (whoOf[it.id]) n[whoOf[it.id]] += 1; });
    h += '<ul class="plan-counts">' +
      '<li><b>' + n.us + '</b> ' + (n.us === 1 ? 'step' : 'steps') + ' we\'re doing for you</li>' +
      '<li><b>' + n.you + '</b> ' + (n.you === 1 ? 'step' : 'steps') + ' only you can do, each with how and what you\'ll need</li>' +
      (n.checking ? '<li><b>' + n.checking + '</b> we\'re still checking</li>' : '') + '</ul>' +
      '<p>Each step is marked <span class="who who-us">' + WHO_LABEL.us + '</span> or <span class="who who-you">' + WHO_LABEL.you + '</span>. We update ours as we go. To tell us something about a step, add a note on it. Questions? Email <a href="mailto:hello@changemynameuk.com">hello@changemynameuk.com</a>.</p>' +
      (has(p, 'deed_poll') ? '<p>We\'re also making your Deed Poll, and we\'ll email you when it\'s posted.</p>' : '') +
      '<p class="plan-filter" role="group" aria-label="Which steps to show">' +
      ['all', 'you', 'us'].map(function (k) {
        return '<button type="button" class="ghost-btn' + (showFilter === k ? ' is-on' : '') + '" data-show="' + k + '" aria-pressed="' + (showFilter === k) + '">' +
          { all: 'All steps', you: 'Steps for me', us: 'Steps you\'re doing' }[k] + '</button>';
      }).join('') + '</p></section>';
    return h;
  }
  var showFilter = 'all';
  function filterSteps(k) {
    showFilter = k;
    var rl = document.getElementById('result-list');
    Array.prototype.forEach.call(rl.querySelectorAll('.phase:not(.soon-phase):not(.plan-panel):not(.web-finds):not(.inbox-rest)'), function (sec) {
      var any = false;
      Array.prototype.forEach.call(sec.querySelectorAll('.todo-item'), function (li) {
        var show = k === 'all' || li.classList.contains('who-' + k + '-item') || (k === 'us' && li.classList.contains('who-checking-item'));
        li.hidden = !show;
        if (show) any = true;
      });
      sec.hidden = !any;
    });
    Array.prototype.forEach.call(rl.querySelectorAll('[data-show]'), function (b) {
      var on = b.getAttribute('data-show') === k;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  /* ---------- notes on each step ----------
     Signed out: kept on this device (state.notes). Signed in: in the database
     (progress_notes), where Juliet, our assistant, and our team can add notes too. */
  function fmtShort(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function notesFor(id) {
    if (serverNotes) return serverNotes.filter(function (n) { return n.item_key === id; }).map(function (n) {
      return { id: n.id, by: n.author, body: n.body, at: n.created_at };
    });
    return (state.notes[id] || []).map(function (n, i) { return { local: i, by: 'customer', body: n.body, at: n.at }; });
  }
  function drawNotes() {
    var online = !!serverNotes;
    Array.prototype.forEach.call(document.querySelectorAll('#result-list [data-notes]'), function (box) {
      var id = box.getAttribute('data-notes');
      var list = notesFor(id);
      var typed = box.querySelector('textarea');
      var draft = typed ? typed.value : '';
      box.innerHTML = '<details class="notes"' + (openNotes[id] ? ' open' : '') + '><summary>' + (list.length ? 'Notes (' + list.length + ')' : 'Add a note') + '</summary>' +
        (list.length ? '<ul class="note-list">' + list.map(function (n) {
          return '<li class="note note-' + esc(n.by) + '"><p class="note-meta"><b>' + esc(NOTE_BY[n.by] || n.by) + '</b> <time>' + esc(fmtShort(n.at)) + '</time>' +
            (n.by === 'customer' ? ' <button type="button" class="link-btn" data-note-del="' + (n.id !== undefined ? 'db:' + n.id : 'local:' + n.local) + '" data-note-step="' + esc(id) + '">Delete</button>' : '') + '</p>' +
            '<p class="note-body">' + esc(n.body) + '</p></li>';
        }).join('') + '</ul>' : '') +
        '<form class="note-form" data-note-form="' + esc(id) + '"><label class="sr" for="note-' + esc(id) + '">Add a note</label>' +
        '<textarea id="note-' + esc(id) + '" rows="2" maxlength="2000" placeholder="For example: phoned them on 3 January, they\'re posting a form"></textarea>' +
        '<button type="submit" class="ghost-btn">Add note</button></form>' +
        '<p class="fine">' + (online ? 'Saved to your account. Juliet, our assistant, and our team can read and add notes here too.' : 'Saved on this device. Save your list to keep your notes on any device.') + '</p></details>';
      if (draft) box.querySelector('textarea').value = draft;
    });
  }
  document.getElementById('result-list').addEventListener('toggle', function (e) {
    var box = e.target.closest && e.target.closest('[data-notes]');
    if (box && e.target.tagName === 'DETAILS') openNotes[box.getAttribute('data-notes')] = e.target.open;
  }, true);
  document.getElementById('result-list').addEventListener('submit', function (e) {
    var id = e.target.getAttribute('data-note-form');
    if (!id) return;
    e.preventDefault();
    var ta = e.target.querySelector('textarea');
    var body = (ta.value || '').trim().slice(0, 2000);
    if (!body) { ta.focus(); return; }
    openNotes[id] = true;
    var btn = e.target.querySelector('button');
    btn.disabled = true;
    if (serverNotes && signedIn()) {
      acct.addNote(id, body).then(function () { return acct.loadNotes(); }).then(function (n) {
        if (n) serverNotes = n;
        ta.value = '';
        drawNotes();
      }, function () {
        btn.disabled = false;
        var err = e.target.querySelector('.error') || e.target.appendChild(document.createElement('p'));
        err.className = 'error';
        err.textContent = 'Sorry, that note didn\'t save. Please try again.';
      });
      return;
    }
    (state.notes[id] = state.notes[id] || []).push({ body: body, at: new Date().toISOString() });
    save();
    ta.value = '';
    drawNotes();
  });
  document.getElementById('result-list').addEventListener('click', function (e) {
    var del = e.target.getAttribute && e.target.getAttribute('data-note-del');
    if (del) {
      var step = e.target.getAttribute('data-note-step');
      if (/^db:/.test(del)) {
        e.target.disabled = true;
        acct.deleteNote(del.slice(3)).then(function () { return acct.loadNotes(); }).then(function (n) { if (n) serverNotes = n; drawNotes(); }, function () { e.target.disabled = false; });
      } else {
        (state.notes[step] || []).splice(+del.slice(6), 1);
        save();
        drawNotes();
      }
      return;
    }
    var show = e.target.getAttribute && e.target.getAttribute('data-show');
    if (show) filterSteps(show);
  });

  /* ---------- organisations found by the inbox scanner ----------
     The scanner (/scan/) keeps its findings in this browser under cmn-scan-v1.
     If this browser never ran the scan but the visitor is signed in, we use the
     tracker saved to their account instead (CMNAccount.loadScan).
     Its catalogue says which checklist step each organisation belongs to
     (organisation.item, in order of preference), so we list them under that step. */
  var inboxRun = 0;
  function findScan() {
    var scan;
    try { scan = JSON.parse(localStorage.getItem('cmn-scan-v1')); } catch (e) { scan = null; }
    if (scan && scan.orgs && Object.keys(scan.orgs).length) return Promise.resolve(scan);
    if (!window.CMNAccount) return Promise.resolve(null);
    return CMNAccount.ready.then(function (u) { return u ? CMNAccount.loadScan() : null; });
  }
  function showInbox(items) {
    var run = ++inboxRun;
    Promise.all([findScan(), fetch('/scan/catalogue.json').then(function (r) { return r.ok ? r.json() : null; })]).then(function (got) {
      var scan = got[0], cat = got[1];
      /* A newer render has replaced the list since we started. */
      if (run !== inboxRun || !cat || !scan || !scan.orgs) return;
      var ids = Object.keys(scan.orgs).filter(function (id) { var s = scan.orgs[id]; return s.kept && !s.hidden; });
      if (!ids.length) return;
      var byId = {};
      (cat.organisations || []).forEach(function (o) { byId[o.id] = o; });
      Object.keys(scan.custom || {}).forEach(function (k) { byId[k] = scan.custom[k]; });
      var onList = {};
      items.forEach(function (it) { onList[it.id] = true; });
      var under = {}, rest = [];
      ids.forEach(function (id) {
        var o = byId[id];
        if (!o) return;
        var key = (o.item || []).filter(function (k) { return onList[k]; })[0];
        var row = { name: o.name, s: scan.orgs[id] };
        if (key) (under[key] = under[key] || []).push(row); else rest.push(row);
      });
      function status(s) {
        if (s.confirmed) return '<span class="inbox-st ok">Confirmed</span>';
        if (s.body && s.body.status === 'new') return '<span class="inbox-st ok">New name seen</span>';
        if (s.body && s.body.status === 'old') return '<span class="inbox-st old">Still your old name</span>';
        return '';
      }
      function list(rows) {
        rows.sort(function (a, b) { return a.name.localeCompare(b.name); });
        return '<ul class="inbox-orgs">' + rows.map(function (r) { return '<li>' + esc(r.name) + ' ' + status(r.s) + '</li>'; }).join('') + '</ul>';
      }
      Object.keys(under).forEach(function (key) {
        var box = document.getElementById('t-' + key);
        if (!box) return;
        var div = document.createElement('div');
        div.className = 'inbox-found';
        div.innerHTML = '<p class="inbox-label">From your inbox:</p>' + list(under[key]);
        var host = box.parentNode.querySelector('div'); host.insertBefore(div, host.querySelector('.step-notes'));
      });
      if (rest.length) {
        var sec = document.createElement('section');
        sec.className = 'phase inbox-rest';
        sec.innerHTML = '<h3>Also found in your inbox</h3><p class="phase-blurb">These don\'t fit a step above. Update your name with each of them too, or manage them in the <a href="/scan/">inbox scanner</a>.</p>' + list(rest);
        document.getElementById('result-list').appendChild(sec);
      }
    }).catch(function () { /* the checklist works without it */ });
  }

  /* ---------- your old name online (public scan) ----------
     Organisations where the public scan found the customer's old name. We add
     them to her account after opening and confirming each page, so they only
     show when signed in. Grouped by who acts: us, her, or nobody can remove it.
     A page that may show something private waits (status held) until she says
     yes. An organisation also on her checklist says so, and its step says it
     was found online too. */
  var WEB_GROUPS = [
    ['we', 'We\'ll do these for you', 'We\'ll send each request and chase it. You don\'t need to do anything unless we ask.'],
    ['you', 'Only you can do these', 'These need your own login or your own form. Tick each one when it\'s done.'],
    ['cant', 'Can\'t be removed, but this helps', 'These usually stay online. Tick each one once you\'ve done what you can.']
  ];
  var WEB_ACTION = {
    broker: 'We\'ll ask them to remove your details, with their opt-out form or a UK GDPR erasure request.',
    wedding: 'We\'ll ask the site to update the page or take it down.',
    work: 'We\'ll ask the organisation to update your name or remove it.',
    other: 'We\'ll ask the site to update the page or take it down.',
    social: 'Change the name on your profile, and check your relationship status and old photo albums. This needs your login.',
    regulator: 'Use the register\'s own name change form. We can prepare it for you.',
    companies_house: 'If you\'re still a director or officer, the company tells Companies House your new name. Old filings stay on the public record.',
    reviews: 'Change the display name in your account. If you can\'t, tell us and we\'ll ask the site.',
    news: 'News pages usually stay as they are. We can ask Google to stop showing the result in searches for your name.'
  };
  var WEB_STATUS = { to_do: 'Not started yet', asked: 'Asked, waiting for a reply', done: 'Done', confirmed: 'Done' };
  var webRun = 0, webItems = [];
  function webPages(r) {
    var pages = (r.detail.pages || []).filter(function (p) { return /^https?:\/\//i.test(p.url || ''); });
    return '<ul class="web-pages">' + pages.map(function (p) {
      return '<li><a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(p.url.replace(/^https:\/\//, '')) + '</a>' +
        (p.shows ? ' <span class="web-shows">shows your ' + esc(p.shows) + '</span>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function showWebFinds(items) {
    if (items) webItems = items;
    var run = ++webRun;
    if (!window.CMNAccount) return;
    Promise.all([
      CMNAccount.ready.then(function (u) { return u ? CMNAccount.loadWebFinds() : []; }),
      fetch('/scan/catalogue.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    ]).then(function (got) {
      if (run !== webRun) return;
      var rows = got[0] || [], cat = got[1];
      var old = document.getElementById('web-finds');
      if (old) old.parentNode.removeChild(old);
      Array.prototype.forEach.call(document.querySelectorAll('#result-list .web-also'), function (el) { el.parentNode.removeChild(el); });
      rows = rows.filter(function (r) { return r.detail && (r.detail.pages || []).length; });
      if (!rows.length) return;
      /* Which checklist step each organisation belongs to (catalogue item, best first). */
      var stepOf = {}, onList = {}, stepNo = {}, n = 0;
      webItems.forEach(function (it) { onList[it.id] = it; });
      PHASES.forEach(function (p, idx) { if (webItems.some(function (i) { return i.phase === idx; })) stepNo[idx] = ++n; });
      ((cat && cat.organisations) || []).forEach(function (o) {
        var k = (o.item || []).filter(function (x) { return onList[x]; })[0];
        if (k) stepOf[o.id] = k;
      });
      var held = rows.filter(function (r) { return r.status === 'held'; });
      var mine = rows.filter(function (r) { return r.status !== 'not_needed' && r.status !== 'held'; });
      var notMe = rows.filter(function (r) { return r.status === 'not_needed'; });
      var dates = rows.map(function (r) { return r.detail.last_scan_on || r.detail.found_on || ''; }).sort();
      var last = dates[dates.length - 1];
      var html = '<h3>Your old name online</h3><p class="phase-blurb">From your public scan' +
        (last ? ' on ' + esc(new Date(last).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })) : '') +
        '. We opened each page and checked it\'s you. If one isn\'t, press "Not me" and we\'ll leave it.</p>';
      if (held.length) {
        html += '<div class="web-held"><h4 class="web-h">Before we do anything</h4><p class="phase-blurb">' +
          (held.length === 1 ? 'This page may show' : 'These pages may show') + ' something private about you. We won\'t contact anyone about ' + (held.length === 1 ? 'it' : 'them') + ' unless you say so.</p><ul class="web-list">' +
          held.map(function (r) {
            var k = esc(r.item_key);
            return '<li class="todo-item web-item ours"><div><b>' + esc(r.title) + '</b>' + webPages(r) +
              '<p><button type="button" class="ghost-btn" data-web-yes="' + k + '">Yes, go ahead</button> <button type="button" class="link-btn" data-web-no="' + k + '">No, leave it</button></p></div></li>';
          }).join('') + '</ul></div>';
      }
      WEB_GROUPS.forEach(function (g) {
        var list = mine.filter(function (r) { return r.detail.who === g[0]; });
        if (!list.length) return;
        list.sort(function (a, b) { return a.title.localeCompare(b.title); });
        html += '<h4 class="web-h">' + g[1] + '</h4><p class="phase-blurb">' + g[2] + '</p><ul class="web-list">' + list.map(function (r) {
          var d = r.detail, done = r.status === 'done' || r.status === 'confirmed', k = esc(r.item_key);
          var step = r.org_id && stepOf[r.org_id];
          var box = g[0] === 'we'
            ? '<span class="web-st' + (done ? ' ok' : '') + '">' + esc(WEB_STATUS[r.status] || '') + '</span>'
            : '<input type="checkbox" id="w-' + k + '" data-web="' + k + '"' + (done ? ' checked' : '') + '>';
          return '<li class="todo-item web-item' + (done ? ' done' : '') + (g[0] === 'we' ? ' ours' : '') + '">' + (g[0] === 'we' ? '' : box) +
            '<div>' + (g[0] === 'we' ? '<b>' + esc(r.title) + '</b> ' + box : '<label for="w-' + k + '"><b>' + esc(r.title) + '</b></label>') +
            ' <span class="tag">Public scan</span>' +
            (step ? ' <a class="tag web-step" href="#item-' + esc(step) + '">Also on your checklist, step ' + ('0' + stepNo[onList[step].phase]).slice(-2) + '</a>' : '') +
            webPages(r) + '<p>' + esc(WEB_ACTION[d.category] || r.next_step || '') + '</p>' +
            (done ? '' : '<button type="button" class="link-btn" data-web-notme="' + k + '">Not me</button>') + '</div></li>';
        }).join('') + '</ul>';
      });
      if (notMe.length) {
        html += '<details class="web-notme"><summary>' + notMe.length + ' marked as not you or left alone</summary><ul>' + notMe.map(function (r) {
          return '<li>' + esc(r.title) + ' <button type="button" class="link-btn" data-web-undo="' + esc(r.item_key) + '">Put it back</button></li>';
        }).join('') + '</ul></details>';
      }
      var sec = document.createElement('section');
      sec.className = 'phase web-finds';
      sec.id = 'web-finds';
      sec.innerHTML = html;
      /* Near the top, after the "Do soon" round-up, so a paid customer sees
         what we're doing about their old name online straight away. */
      var rl = document.getElementById('result-list');
      rl.insertBefore(sec, saveBox.parentNode === rl ? saveBox : rl.querySelector('.phase:not(.soon-phase):not(.plan-panel)'));
      /* On the checklist step: "Also found online". */
      var under = {};
      mine.forEach(function (r) { var k = r.org_id && stepOf[r.org_id]; if (k) (under[k] = under[k] || []).push(r.title); });
      Object.keys(under).forEach(function (k) {
        var box = document.getElementById('t-' + k);
        if (!box) return;
        var div = document.createElement('div');
        div.className = 'inbox-found web-also';
        div.innerHTML = '<p class="inbox-label">Also found online by your public scan:</p><ul class="inbox-orgs">' +
          under[k].map(function (t) { return '<li><a href="#web-finds">' + esc(t) + '</a></li>'; }).join('') + '</ul>';
        var host = box.parentNode.querySelector('div'); host.insertBefore(div, host.querySelector('.step-notes'));
      });
    }).catch(function () { /* the checklist works without it */ });
  }
  function setWeb(key, fields) {
    CMNAccount.setItem(key, fields).then(function () { showWebFinds(); }, function () { showWebFinds(); });
  }
  document.getElementById('result-list').addEventListener('click', function (e) {
    var t = e.target;
    if (!t.getAttribute) return;
    var k = t.getAttribute('data-web-notme') || t.getAttribute('data-web-undo') || t.getAttribute('data-web-no') || t.getAttribute('data-web-yes');
    if (!k) return;
    t.disabled = true;
    var back = t.hasAttribute('data-web-undo') && /:held$/.test(k) ? 'held' : 'to_do';
    setWeb(k, t.hasAttribute('data-web-notme') || t.hasAttribute('data-web-no') ? { status: 'not_needed' } : { status: back, confirmed_how: null });
  });

  document.getElementById('result-list').addEventListener('change', function (e) {
    var web = e.target.getAttribute('data-web');
    if (web) {
      e.target.closest('.web-item').classList.toggle('done', e.target.checked);
      setWeb(web, e.target.checked ? { status: 'done', confirmed_how: 'ticked' } : { status: 'to_do', confirmed_how: null });
      return;
    }
    var pick = e.target.getAttribute('data-pick');
    if (pick && state.answers) {
      state.answers.picks = state.answers.picks || {};
      if (e.target.value) state.answers.picks[pick] = e.target.value; else delete state.answers.picks[pick];
      document.getElementById('pick-out-' + pick).innerHTML = e.target.value ? orgBlock(e.target.value) : '';
      save();
      pushSoon();
      /* A paid plan's "who does it" depends on the company chosen. */
      if (planOn()) { render(state.answers, false); var sel = document.getElementById('pick-' + pick); if (sel) sel.focus(); }
      return;
    }
    var id = e.target.getAttribute('data-id');
    if (!id) return;
    var on = e.target.checked;
    if (on) state.ticks[id] = 1; else delete state.ticks[id];
    Array.prototype.forEach.call(document.querySelectorAll('#result-list input[data-id="' + id + '"]'), function (b) {
      b.checked = on;
      b.closest('.todo-item, .soon-item').classList.toggle('done', on);
    });
    save();
    updateProgress();
    pushSoon();
  });
  function updateProgress() {
    var boxes = document.querySelectorAll('#result-list .todo-item:not(.web-item) > input[type="checkbox"]');
    var done = Array.prototype.filter.call(boxes, function (b) { return b.checked; }).length;
    document.getElementById('result-progress').textContent = done + ' of ' + boxes.length + ' done';
    document.getElementById('result-bar').style.width = (boxes.length ? Math.round(done / boxes.length * 100) : 0) + '%';
  }

  /* Short, human-readable summary for the contact and beta forms. */
  function describe(a) {
    var parts = ['reason: ' + a.reason];
    if (a.name) parts.push('name: ' + a.name);
    if (a.prev) parts.push('going back to: ' + a.prev);
    if (a.order) parts.push('final order: ' + a.order);
    if (a.where) parts.push('married: ' + a.where);
    if (a.change) parts.push('changing: ' + a.change);
    if (a.dpstatus) parts.push('deed poll: ' + a.dpstatus);
    parts.push('nation: ' + a.nation, 'stage: ' + a.stage, 'trip: ' + a.trip);
    if (a.place && a.place.district) parts.push('council: ' + a.place.district);
    var pk = Object.keys(a.picks || {}).map(function (k) { return a.picks[k]; });
    if (pk.length) parts.push('providers: ' + pk.join(' '));
    if (a.docs.length) parts.push('has: ' + a.docs.join(' '));
    if (a.life.length) parts.push('life: ' + a.life.join(' '));
    if (a.accts.length) parts.push('accounts: ' + a.accts.join(' '));
    return parts.join('; ');
  }
  /* ---------- result tools ---------- */
  document.getElementById('print-btn').addEventListener('click', function () { window.print(); });
  document.getElementById('edit-btn').addEventListener('click', function () {
    result.hidden = true; quiz.hidden = false; intro.hidden = false;
    if (state.answers) fillForm(state.answers);
    show(0); focusStep();
  });
  document.getElementById('link-btn').addEventListener('click', function () {
    var url = listLink();
    var note = document.getElementById('link-note');
    function done() { note.hidden = false; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { prompt('Copy this link:', url); });
    } else { prompt('Copy this link:', url); }
  });

  /* Base64 that copes with names like "Ynys Môn" (plain btoa throws on them). */
  function enc(o) { return btoa(unescape(encodeURIComponent(JSON.stringify(o)))); }
  function dec(t) { return JSON.parse(decodeURIComponent(escape(atob(t)))); }
  function listLink() {
    return location.origin + location.pathname + '#a=' + encodeURIComponent(enc(state.answers));
  }
  /* Where the emailed sign-in link opens: this page, carrying the list and
     ticks, so a phone that has never seen the list can show it and save it. */
  function signInLink() {
    return location.origin + location.pathname + '?l=' + encodeURIComponent(enc({ a: state.answers, t: state.ticks }));
  }

  /* "Save your list": a Netlify form, sent without leaving the page. With
     accounts on, it also emails a sign-in link (and tells the email function
     not to send its own email, signin=yes), so ticks follow them. */
  var emailForm = document.getElementById('email-list');
  var saveBox = document.getElementById('save-box');
  function emailSent() { return !!state.emailSent; }
  emailForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var a = state.answers || readAnswers();
    var email = (emailForm.email.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { emailForm.email.focus(); return; }
    var useSignIn = !!(acct && acct.signInShown && !signedIn());
    emailForm.checklist_answers.value = describe(a);
    emailForm.reason.value = a.reason || '';
    emailForm.stage.value = a.stage || '';
    emailForm.nation.value = a.nation || '';
    emailForm.wedding_date.value = a.wedding || '';
    emailForm.list_date.value = new Date().toISOString().slice(0, 10);
    emailForm.item_count.value = document.querySelectorAll('#result-list .todo-item:not(.web-item)').length;
    emailForm.list_link.value = listLink();
    var btn = emailForm.querySelector('button[type="submit"]');
    btn.disabled = true;
    var link = useSignIn ? acct.sendLink(email, signInLink()).then(function () { return true; }, function () { return false; }) : Promise.resolve(false);
    link.then(function (sentLink) {
      emailForm.signin.value = sentLink ? 'yes' : '';
      return fetch('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(new FormData(emailForm)).toString()
      }).then(function (r) { if (!r.ok && !sentLink) throw new Error('bad status'); return sentLink; },
        function (err) { if (sentLink) return true; throw err; });
    }).then(function (sentLink) {
      state.emailSent = sentLink ? 'signin' : true; save();
      emailForm.hidden = true;
      var done = document.getElementById('email-list-done');
      if (sentLink) done.innerHTML = '<b>Check your email.</b> We\'ve sent a link to ' + esc(email) + '. Open it on any device to see your list with your ticks. No password needed. Until then, your ticks are saved on this device.';
      done.hidden = false;
      done.setAttribute('tabindex', '-1');
      done.focus();
    }).catch(function () {
      btn.disabled = false;
      alertBox();
    });
  });
  function alertBox() {
    var p = emailForm.querySelector('.email-list-error');
    if (!p) {
      p = document.createElement('p');
      p.className = 'error email-list-error';
      p.setAttribute('role', 'alert');
      p.textContent = 'Sorry, that didn\'t send. Please try again, or use "Copy a link to this list" at the top.';
      emailForm.appendChild(p);
    }
  }

  /* Carry answers to the call and beta pages (this browser tab only). */
  function carry() {
    var a = state.answers || readAnswers();
    try {
      sessionStorage.setItem('cmn-from-checklist', JSON.stringify({
        answers: describe(a), reason: a.reason || '', nation: a.nation || '', stage: a.stage || '',
        wedding: a.wedding || '', items: document.querySelectorAll('#result-list .todo-item:not(.web-item)').length
      }));
    } catch (err) { /* ignore */ }
  }
  document.querySelectorAll('.call-link, #beta-link').forEach(function (el) { el.addEventListener('click', carry); });

  /* ---------- account (optional): save to the database when signed in ---------- */
  var acct = window.CMNAccount;
  var pushTimer = null;
  function signedIn() { return acct && acct.user(); }
  function pushSoon() {
    if (!signedIn() || !state.answers || !state.answers.reason) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      var a = state.answers;
      var items = a.reason === 'marriage' && a.name === 'keep' ? [] : buildItems(a);
      acct.saveChecklist(a, items, state.ticks).catch(function () { /* kept on this device; saved next time */ });
    }, 800);
  }

  /* What the save box, the call and beta cards and the sign-in line show:
     signed in, the list is already saved, so only a short "saved" line;
     paying customers don't see the research and beta asks. */
  function applyAccountUI() {
    var u = signedIn();
    var box = document.getElementById('acct-box');
    var done = document.getElementById('email-list-done');
    if (u) {
      box.hidden = false;
      box.innerHTML = '<p class="acct-in"><span class="acct-dot" aria-hidden="true"></span>Your list, ticks and notes are saved to your account (' + esc(u.email) + '). ' +
        '<button type="button" class="link-btn" data-acct-out>Sign out</button></p>';
      emailForm.hidden = true;
      done.hidden = true;
    } else {
      box.hidden = true;
      box.innerHTML = '';
      emailForm.hidden = emailSent();
      done.hidden = !emailSent();
    }
    var accounts = !!(acct && acct.signInShown);
    var blurb = document.getElementById('save-blurb');
    if (blurb) blurb.textContent = accounts ? 'and pick it up on your phone or laptop, ticks and all.' : 'so you can come back to it on any device.';
    var fine = document.getElementById('save-fine');
    if (fine && accounts) fine.innerHTML = 'We\'ll email you a link. Open it on any device to sign in and see your list. No password needed. Each box is optional and you can unsubscribe at any time. See our <a href="/privacy.html#accounts">privacy notice</a>.';
    var cards = document.getElementById('help-cards');
    if (cards) cards.hidden = !!plan;
    var offers = document.getElementById('offers-consent');
    if (offers) offers.hidden = !!plan;
    var intro = document.getElementById('intro-signin');
    if (intro) intro.hidden = !accounts || !!u;
  }
  document.getElementById('acct-box').addEventListener('click', function (e) {
    if (e.target.hasAttribute && e.target.hasAttribute('data-acct-out')) acct.signOut();
  });

  /* "Already saved your list? Sign in" on the questions page. */
  function openIntroSignIn() {
    var p = document.getElementById('intro-signin');
    var box = document.getElementById('intro-acct');
    if (!p || !box || !acct) return;
    p.hidden = true;
    if (!box.getAttribute('data-mounted')) {
      box.setAttribute('data-mounted', '1');
      acct.mount(box, {
        title: 'Sign in to your list',
        blurb: 'We\'ll email you a link. Open it on this device.',
        redirect: location.origin + location.pathname
      });
    }
    acct.ready.then(function () { setTimeout(function () { var i = box.querySelector('input'); if (i) i.focus(); }, 50); });
  }
  var introBtn = document.getElementById('intro-signin-btn');
  if (introBtn) introBtn.addEventListener('click', openIntroSignIn);

  /* First sign-in on this device: keep what's here and add anything saved
     in the account. After that the account is the source of truth. */
  function pull(user) {
    if (!user) {
      plan = null;
      serverNotes = null;
      state.status = {};
      showFilter = 'all';
      var box = document.getElementById('intro-acct');
      if (box) box.hidden = true;
      if (!result.hidden && state.answers && state.answers.reason) render(state.answers, false);
      else applyAccountUI();
      return;
    }
    var showing = !result.hidden || !(state.answers && state.answers.reason);
    Promise.all([acct.loadChecklist(), acct.myPlan(), acct.loadNotes()]).then(function (got) {
      var server = got[0];
      plan = got[1];
      serverNotes = got[2];
      var first = state.syncedUser !== user.id;
      state.status = {};
      if (server) {
        var hasLocal = state.answers && state.answers.reason;
        if (server.answers && server.answers.reason && (!hasLocal || !first)) state.answers = server.answers;
        var ticks = {};
        server.rows.forEach(function (r) {
          state.status[r.item_key] = r.status;
          if (r.status === 'done' || r.status === 'confirmed') ticks[r.item_key] = 1;
        });
        if (first) Object.keys(ticks).forEach(function (k) { state.ticks[k] = 1; });
        else state.ticks = ticks;
      }
      state.syncedUser = user.id;
      save();
      /* Notes written on this device before signing in move to the account. */
      var local = Object.keys(state.notes || {}).filter(function (k) { return (state.notes[k] || []).length; });
      if (serverNotes && local.length) {
        Promise.all(local.reduce(function (jobs, k) {
          return jobs.concat(state.notes[k].map(function (n) { return acct.addNote(k, n.body); }));
        }, [])).then(function () {
          state.notes = {};
          save();
          return acct.loadNotes();
        }).then(function (n) { if (n) { serverNotes = n; drawNotes(); } }).catch(function () { /* kept on this device */ });
      }
      if (state.answers && state.answers.reason && showing) {
        fillForm(state.answers);
        applyConditions();
        render(state.answers, false);
      } else {
        applyAccountUI();
      }
      /* Always save once signed in: a list carried by the sign-in link, or
         made on this device, goes into the account. */
      pushSoon();
    }).catch(function () { /* offline: carry on with this device's copy */ applyAccountUI(); });
  }
  if (acct) {
    acct.ready.then(function (u) { applyAccountUI(); pull(u); });
    acct.onChange(pull);
  }

  /* ---------- named organisations' steps ---------- */
  fetch('/check/guidance.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (g) {
    if (!g) return;
    G = g;
    if (!result.hidden && state.answers && state.answers.reason) render(state.answers, false);
  }).catch(function () { /* the general steps still show */ });

  /* ---------- start ---------- */
  var fromLink = null;
  var m = location.hash.match(/^#a=(.+)$/);
  if (m) { try { fromLink = dec(decodeURIComponent(m[1])); } catch (e) { fromLink = null; } }
  if (fromLink && fromLink.reason && (fromLink.reason === 'deedpoll') !== DEEDPOLL) {
    /* A link to the other checklist: open it there. */
    location.replace((DEEDPOLL ? '/check/' : '/deed-poll/checklist/') + location.hash);
    return;
  }
  if (fromLink && fromLink.reason) {
    state.answers = fromLink; save();
    history.replaceState(null, '', location.pathname);
  }
  /* Opened from an emailed sign-in link: the list and ticks it carries. A
     device that already has a list keeps it and adds the ticks. Keep the #
     part of the address: it holds the sign-in. */
  var lm = location.search.match(/[?&]l=([^&#]+)/);
  if (lm) {
    var carried = null;
    try { carried = dec(decodeURIComponent(lm[1])); } catch (e) { carried = null; }
    if (carried && carried.a && carried.a.reason && (carried.a.reason === 'deedpoll') === DEEDPOLL) {
      if (!(state.answers && state.answers.reason)) state.answers = carried.a;
      Object.keys(carried.t || {}).forEach(function (k) { state.ticks[k] = 1; });
      save();
    }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  var wantSignIn = /[?&]signin=1\b/.test(location.search);
  if (state.answers && state.answers.reason) {
    fillForm(state.answers);
    applyConditions();
    render(state.answers, false);
  } else {
    /* Pages can pre-select the first answer, e.g. /check/?reason=divorce.
       The visitor still sees the question and can change it. */
    var pre = (location.search.match(/[?&]reason=(marriage|divorce|other)\b/) || [])[1];
    if (pre) {
      var opt = quiz.querySelector('input[name="reason"][value="' + pre + '"]');
      if (opt) { opt.checked = true; applyConditions(); }
    }
    show(0);
  }
  if (wantSignIn && acct) acct.ready.then(function (u) {
    if (u || !acct.signInShown) return;
    if (!result.hidden && !emailForm.hidden) { emailForm.email.focus(); return; }
    openIntroSignIn();
  });
})();
