/* Inbox scanner engine: pure functions, no network, no DOM.
   Turns email headers (From, Subject, Date) into a list of organisations,
   and spots confirmation emails for organisations the person is tracking.
   Runs in the browser; also loaded by Node for tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScanEngine = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* "Lloyds Bank <alerts@info.lloydsbank.co.uk>" -> { name, email, domain } */
  function parseFrom(header) {
    if (!header) return null;
    var s = String(header);
    var m = s.match(/<([^<>\s]+@[^<>\s]+)>/) || s.match(/([^\s"<>,;:]+@[^\s"<>,;:]+)/);
    if (!m) return null;
    var email = m[1].toLowerCase().replace(/^mailto:/, '');
    var at = email.lastIndexOf('@');
    var domain = email.slice(at + 1).replace(/\.+$/, '');
    if (!domain || domain.indexOf('.') < 0) return null;
    var name = s.replace(m[0], '').replace(/["']/g, '').trim();
    return { name: name, email: email, domain: domain };
  }

  /* The display name used for one address in a To header:
     '"Avi Levi" <avi@x.com>, Bob <b@y.com>' + 'avi@x.com' -> 'Avi Levi'.
     Without ownEmail, the first named recipient. */
  function nameInTo(header, ownEmail) {
    if (!header) return '';
    var own = (ownEmail || '').toLowerCase();
    var parts = String(header).match(/(?:"[^"]*"|[^,"])+/g) || [];
    var first = '';
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
      if (!m) continue;
      var name = m[1].trim();
      if (!name || name.indexOf('@') >= 0) continue;
      if (own && m[2].toLowerCase().trim() === own) return name;
      if (!first) first = name;
    }
    return own ? '' : first;
  }

  /* Accents and apostrophe styles don't count: "Zoë" = "Zoe", "O’Brien" = "O'Brien". */
  function fold(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'");
  }
  function norm(s) { return fold(s).toLowerCase().replace(/[^a-z\u00c0-\u024f' -]/g, ' ').replace(/'/g, '').replace(/\s+/g, ' ').trim(); }
  /* A surname argument can be one name or a list (the old surname plus spellings the person confirmed). */
  function names(x) { return (Array.isArray(x) ? x : [x]).filter(function (v) { return v && String(v).trim(); }); }

  /* Which surname does a name use? -> 'new' | 'old' | 'unknown'.
     Double-barrelled new names count as new when the full new surname is there. */
  function nameStatus(name, oldSurname, newSurname) {
    if (!norm(name)) return 'unknown';
    var f = surnamesIn(name, oldSurname, newSurname);
    if (f.hasNew) return 'new';
    if (f.hasOld) return 'old';
    return 'unknown';
  }

  /* Which of the surnames appear in a piece of text? The longest surname is looked for
     first and taken out before the shorter ones, so with double-barrelled names one
     surname inside the other doesn't count twice: going from "Smith-Ogden" back to "Ogden",
     "Ms Smith-Ogden" is the old name only; going from "Ogden" to "Smith-Ogden",
     "Mrs Smith-Ogden" is the new name only. */
  function surnamesIn(text, oldSurname, newSurname) {
    var list = names(oldSurname).map(function (x) { return { s: x, old: true }; })
      .concat(names(newSurname).map(function (x) { return { s: x, old: false }; }));
    list.forEach(function (x) { x.parts = fold(x.s).trim().split(/[- ]+/).length; x.len = fold(x.s).replace(/'/g, '').trim().length; });
    list.sort(function (a, b) { return (b.parts - a.parts) || (b.len - a.len); });
    var t = fold(text);
    var out = { hasOld: false, hasNew: false };
    list.forEach(function (x) {
      var re = wordRe(x.s);
      if (!re || !re.test(t)) return;
      if (x.old) out.hasOld = true; else out.hasNew = true;
      t = t.replace(new RegExp(re.source, 'gi'), '$1 ');
    });
    return out;
  }

  /* The email's text and its To line can disagree ("Dear Ms Ogden" in the text, but
     To: "Catryn Ogden-Dawes"). Either one showing the old name means the organisation
     still has it somewhere, so the old name wins; otherwise the text wins, then the To line. */
  function combineStatus(bodyStatus, toStatus) {
    if (bodyStatus === 'old' || toStatus === 'old') return 'old';
    if (bodyStatus === 'new' || toStatus === 'new') return 'new';
    return 'unknown';
  }

  /* ---------- Reading the name in an email's text ---------- */

  function b64(data) {
    var s = String(data || '').replace(/-/g, '+').replace(/_/g, '/');
    try {
      var bytes;
      if (typeof atob === 'function') {
        var bin = atob(s);
        bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else {
        bytes = Buffer.from(s, 'base64');
      }
      return new TextDecoder('utf-8').decode(bytes);
    } catch (e) { return ''; }
  }

  function stripHtml(html) {
    return String(html)
      .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&rsquo;/gi, "'").replace(/&quot;/gi, '"')
      .replace(/[ \t]+/g, ' ');
  }

  /* Gmail API payload (format=full) -> plain text. Prefers text/plain. */
  function textFromPayload(payload) {
    var plain = '', html = '';
    (function walk(p) {
      if (!p) return;
      var type = (p.mimeType || '').toLowerCase();
      if (p.body && p.body.data) {
        if (type === 'text/plain' && !plain) plain = b64(p.body.data);
        else if (type === 'text/html' && !html) html = b64(p.body.data);
      }
      (p.parts || []).forEach(walk);
    })(payload);
    return (plain || stripHtml(html)).slice(0, 20000);
  }

  function wordRe(word) {
    var w = fold(word).replace(/'/g, '').trim();
    if (!w) return null;
    /* An apostrophe may or may not be there between letters: "OBrien" finds "O'Brien". */
    var body = w.split(/[- ]+/).map(function (part) {
      return part.split('').map(function (c) { return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join("'?");
    }).join('[- ]');
    return new RegExp('(^|[^A-Za-z\u00c0-\u024f])' + body + '(?=$|[^A-Za-z\u00c0-\u024f])', 'i');
  }

  /* Which surname does the email's text use?
     -> { status: 'new' | 'old' | 'unknown', greeting, line } where greeting is the
     short "Dear Mrs Rivers" line if there is one (at most 60 characters), and line is
     the bit of text where a surname was found when there's no greeting with it. */
  function nameInBody(text, oldSurname, newSurname) {
    var t = String(text || '').slice(0, 6000);
    var g = t.match(/\b(Dear|Hello|Hi|Hey|Good (?:morning|afternoon|evening))\s+([^\n,!:;.]{2,50})/i);
    var greeting = g ? (g[1] + ' ' + g[2]).trim().slice(0, 60) : '';
    /* Email and web addresses are left out: "sent to catryn.ogden@gmail.com" is the
       person's own address, not the name the organisation has for them. */
    t = t.replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g, ' ').replace(/\b(https?:\/\/|www\.)\S+/gi, ' ');
    function judge(s) {
      var f = surnamesIn(s, oldSurname, newSurname);
      if (f.hasNew && !f.hasOld) return 'new';
      if (f.hasOld && !f.hasNew) return 'old';
      return 'unknown';
    }
    var status = greeting ? judge(greeting) : 'unknown';
    var line = '';
    if (status === 'unknown') {
      status = judge(t);
      if (status !== 'unknown') {
        var lines = t.split(/\n/);
        for (var i = 0; i < lines.length && !line; i++) {
          var l = lines[i].replace(/\s+/g, ' ').trim();
          if (judge(l) === status) line = l.length > 70 ? l.slice(0, 67) + '…' : l;
        }
      }
    }
    return { status: status, greeting: greeting, line: line };
  }

  /* ---------- Spellings close to the old surname ---------- */

  /* Edit distance, counting a swap of two neighbouring letters as one edit. */
  function distance(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  var TITLES = ' dear hello hi hey mr mrs ms miss mx dr prof sir madam good morning afternoon evening customer member ';

  /* Words in a short name line ("Dear Mrs Tayler", "Sam Tailor") that look like a
     misspelling of the old surname: capitalised, and one letter off (two for names of
     six letters or more, if the first letter is the same).
     Old surnames under four letters are skipped. Exact matches of the old or new surname are left out.
     -> ['Tayler'] */
  function nearNames(text, oldSurname, newSurname) {
    var olds = names(oldSurname).map(norm), news = names(newSurname).map(norm);
    if (!olds.length) return [];
    var seen = {}, out = [];
    fold(text).split(/[\s,.;:!?()"<>\/-]+/).forEach(function (raw) {
      var word = raw.replace(/^'+|'+$/g, '');
      if (word.length < 3 || !/^[A-Z]/.test(word)) return;
      var key = norm(word);
      if (!key || seen[key] || TITLES.indexOf(' ' + key + ' ') >= 0) return;
      if (olds.indexOf(key) >= 0 || news.some(function (n) { return (' ' + n.replace(/-/g, ' ') + ' ').indexOf(' ' + key + ' ') >= 0; })) return;
      var close = olds.some(function (o) {
        /* Very short surnames match too many first names and words. */
        if (o.length < 4 || o.indexOf(' ') >= 0 || o.indexOf('-') >= 0) return false;
        var d = distance(o, key);
        return d === 1 || (d === 2 && o.length >= 6 && key[0] === o[0]);
      });
      if (!close) return;
      seen[key] = true;
      out.push(word.charAt(0).toUpperCase() + word.slice(1));
    });
    return out;
  }

  /* ---------- Senders we don't know yet ---------- */

  /* Personal email providers: a sender here is a person, not an organisation. */
  var FREEMAIL = ('gmail.com googlemail.com hotmail.com hotmail.co.uk outlook.com outlook.co.uk live.com live.co.uk ' +
    'msn.com yahoo.com yahoo.co.uk ymail.com icloud.com me.com mac.com aol.com aol.co.uk btinternet.com sky.com ' +
    'virginmedia.com blueyonder.co.uk talktalk.net ntlworld.com protonmail.com proton.me pm.me gmx.com gmx.co.uk ' +
    'mail.com zoho.com fastmail.com hey.com tutanota.com yandex.com').split(' ');
  /* Sending services used by many different companies. Mail from these is told apart by the
     sender's name, and the domain isn't the company's own. */
  var PLATFORM = ('shopifyemail.com shopify.com squarespace.info squarespace.com wixemails.com wix.com zendesk.com ' +
    'service.gov.uk notifications.service.gov.uk mcsv.net mcdlv.net mailchimpapp.net campaign-archive.com ' +
    'sendgrid.net klaviyomail.com klaviyo.com hubspotemail.net hubspot.com mailerlite.com sendinblue.com brevosend.com ' +
    'mailgun.org amazonses.com constantcontact.com ctctcdn.com substack.com bigcartel.com stripe.com squareup.com ' +
    'pabau.com dojo.app collinsbookings.com resdiary.com sevenrooms.com fresha.com mindbodyonline.com ' +
    'acuityscheduling.com calendly.com typeform.com jotform.com freshdesk.com intercom-mail.com maruhub.com').split(' ');
  function isPlatform(domain) {
    var d = String(domain || '').toLowerCase();
    return PLATFORM.some(function (p) { return d === p || d.slice(-(p.length + 1)) === '.' + p; });
  }
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); }
  var SECOND_LEVEL = ['co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'nhs.uk', 'police.uk', 'sch.uk',
    'com.au', 'co.nz', 'co.za', 'co.il', 'org.il', 'com.br', 'co.in', 'co.jp'];

  /* email.info.example.co.uk -> example.co.uk */
  function baseDomain(domain) {
    var parts = String(domain).toLowerCase().split('.');
    var last2 = parts.slice(-2).join('.');
    return SECOND_LEVEL.indexOf(last2) >= 0 ? parts.slice(-3).join('.') : last2;
  }

  function isPersonalSender(parsed, ownEmail) {
    if (!parsed) return true;
    var d = parsed.domain;
    if (FREEMAIL.some(function (f) { return d === f || d.slice(-(f.length + 1)) === '.' + f; })) return true;
    if (ownEmail) {
      var own = String(ownEmail).toLowerCase();
      if (parsed.email === own) return true;
      var ownDomain = own.slice(own.lastIndexOf('@') + 1);
      if (FREEMAIL.indexOf(ownDomain) < 0 && baseDomain(ownDomain) === baseDomain(d)) return true; // your workplace
    }
    return false;
  }

  /* Group emails from senders that are not on our list and not people.
     -> { 'example.co.uk': { domain, name, count, lastSeen, lastId, toName } } */
  function groupOthers(messages, index, ownEmail, existing) {
    var out = existing || {};
    messages.forEach(function (msg) {
      var f = parseFrom(msg.from);
      if (!f || lookupDomain(f.domain, index) || isPersonalSender(f, ownEmail)) return;
      var bd = baseDomain(f.domain);
      var nm = f.name.replace(/\s+/g, ' ').trim().slice(0, 60);
      /* A sending service (Shopify, Squarespace...): each shop is a different company. */
      var plat = isPlatform(f.domain);
      if (plat && (!nm || nm.indexOf('@') >= 0)) return;
      var key = plat ? bd + '/' + slug(nm) : bd;
      var r = out[key] || (out[key] = { key: key, domain: bd, platform: plat, names: {}, count: 0, lastSeen: 0, lastId: null, toName: '' });
      r.count++;
      if (nm) r.names[nm] = (r.names[nm] || 0) + 1;
      if (msg.date >= r.lastSeen) {
        r.lastSeen = msg.date; r.lastId = msg.id;
        r.toName = nameInTo(msg.to, ownEmail) || r.toName;
      }
    });
    Object.keys(out).forEach(function (k) {
      var r = out[k], best = '', n = 0;
      Object.keys(r.names).forEach(function (x) { if (r.names[x] > n) { n = r.names[x]; best = x; } });
      r.name = best || k;
    });
    return out;
  }

  /* domain -> [org ids]. A domain shared by several organisations is a "group". */
  function buildIndex(catalogue) {
    var byDomain = {};
    var byId = {};
    (catalogue.organisations || []).forEach(function (o) {
      byId[o.id] = o;
      (o.domains || []).forEach(function (d) {
        d = d.toLowerCase();
        (byDomain[d] = byDomain[d] || []).push(o.id);
      });
    });
    return { byDomain: byDomain, byId: byId, groups: catalogue.groups || {} };
  }

  /* Find the catalogue domain for a sender domain: exact, then each parent
     (info.lloydsbank.co.uk -> lloydsbank.co.uk). Stops before bare suffixes. */
  function lookupDomain(domain, index) {
    var parts = String(domain).toLowerCase().split('.');
    for (var i = 0; i < parts.length - 1; i++) {
      var d = parts.slice(i).join('.');
      if (index.byDomain[d]) return d;
    }
    return null;
  }

  /* messages: [{ from, subject, date (ms) }] -> findings keyed by org id:
     { id, match: 'sure' | 'maybe', group, count, firstSeen, lastSeen, domains } */
  function matchMessages(messages, index, existing, ownEmail) {
    var found = existing || {};
    messages.forEach(function (msg) {
      var f = parseFrom(msg.from);
      if (!f) return;
      var d = lookupDomain(f.domain, index);
      if (!d) return;
      var ids = index.byDomain[d];
      var shared = ids.length > 1;
      ids.forEach(function (id) {
        var r = found[id];
        if (!r) {
          r = found[id] = { id: id, match: shared ? 'maybe' : 'sure', group: shared ? d : null, count: 0, firstSeen: msg.date, lastSeen: msg.date, lastId: msg.id, domains: [] };
        }
        if (!shared && r.match === 'maybe') { r.match = 'sure'; r.group = null; }
        /* The quick scan reads one email per organisation and says how many there are. */
        r.count += msg.count || 1;
        if (msg.more) r.more = true;
        if (msg.date < r.firstSeen) r.firstSeen = msg.date;
        if (msg.date >= r.lastSeen) { r.lastSeen = msg.date; r.lastId = msg.id; }
        var toName = nameInTo(msg.to, ownEmail);
        if (toName && (!r.nameDate || msg.date > r.nameDate)) { r.toName = toName; r.nameDate = msg.date; }
        if (r.domains.indexOf(d) < 0) r.domains.push(d);
      });
    });
    return found;
  }

  /* Subject lines that usually mean "we've changed your name". Kept strict on
     purpose: a missed confirmation costs one click, a false tick misleads. */
  var CONFIRM = [
    /\bchange of name\b/i,
    /\bname change\b/i,
    /\bname (has been |was |is now )?(changed|updated)\b/i,
    /\b(updated|changed) your name\b/i,
    /\byour new name\b/i,
    /\bname on your (account|policy|card|record)s?\b/i,
    /\b(personal )?details (have been |were |are )?(updated|changed)\b/i,
    /\bwe('ve| have) (updated|changed) your (personal )?(details|information)\b/i
  ];
  var NOT_CONFIRM = [
    /\bpassword\b/i, /\bsecurity (alert|code)\b/i, /\bverification code\b/i, /\bsign[- ]?in\b/i,
    /\b(how|want|thinking) to change\b/i, /\bchanging your name\?/i, /\bnewsletter\b/i
  ];

  function isConfirmation(subject) {
    if (!subject) return false;
    var s = String(subject);
    if (NOT_CONFIRM.some(function (re) { return re.test(s); })) return false;
    return CONFIRM.some(function (re) { return re.test(s); });
  }

  /* tracked: { orgId: sinceMs } — only emails after since count.
     Returns { orgId: { date, subject } } with the earliest matching email. */
  function findConfirmations(messages, index, tracked) {
    var out = {};
    messages.forEach(function (msg) {
      if (!isConfirmation(msg.subject)) return;
      var f = parseFrom(msg.from);
      if (!f) return;
      var d = lookupDomain(f.domain, index);
      if (!d) return;
      index.byDomain[d].forEach(function (id) {
        if (!(id in tracked)) return;
        if (msg.date < tracked[id]) return;
        if (!out[id] || msg.date < out[id].date) out[id] = { date: msg.date, subject: String(msg.subject).slice(0, 140) };
      });
    });
    return out;
  }

  /* Gmail API message (format=metadata) -> { from, subject, date } */
  function fromGmail(m) {
    var h = {};
    ((m.payload && m.payload.headers) || []).forEach(function (x) { h[x.name.toLowerCase()] = x.value; });
    var date = Number(m.internalDate) || Date.parse(h.date) || 0;
    var out = { id: m.id, from: h.from || '', to: h.to || '', subject: h.subject || '', date: date };
    if (m.count) out.count = m.count;
    if (m.more) out.more = true;
    return out;
  }

  return {
    parseFrom: parseFrom,
    nameInTo: nameInTo,
    baseDomain: baseDomain,
    isPlatform: isPlatform,
    isPersonalSender: isPersonalSender,
    groupOthers: groupOthers,
    textFromPayload: textFromPayload,
    nameInBody: nameInBody,
    nameStatus: nameStatus,
    combineStatus: combineStatus,
    nearNames: nearNames,
    fold: fold,
    buildIndex: buildIndex,
    lookupDomain: lookupDomain,
    matchMessages: matchMessages,
    isConfirmation: isConfirmation,
    findConfirmations: findConfirmations,
    fromGmail: fromGmail
  };
}));
