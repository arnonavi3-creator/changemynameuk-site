/* Gmail reader for the inbox scanner. Uses the gmail.readonly scope.
   It searches for emails from organisations on our list, and for emails that
   mention your old surname. Emails from people (personal email addresses) are
   never opened. Everything stays in this browser tab.
   The access token lives in memory and is never written to storage or sent
   anywhere except Google. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GmailReader = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  var CONCURRENCY = 6;
  /* Gmail allows 15,000 quota units per user per minute; each list or get costs 5 units,
     so about 50 requests a second at most. Space requests at least 30 ms apart (about 33 a
     second, 10,000 units a minute) so a busy inbox never hits the limit. */
  var MIN_GAP_MS = 30;
  var DOMAINS_PER_QUERY = 30;

  function GmailError(message, status) {
    var e = new Error(message);
    e.status = status;
    return e;
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function gmailDate(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + '/' + (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
  }

  /* Gmail search for mail from any of these domains after a date.
     from:monzo.com also matches subdomains such as email.monzo.com. */
  function buildQuery(domains, sinceMs, extra) {
    return 'from:(' + domains.join(' OR ') + ')' + (extra ? ' ' + extra : '') + ' after:' + gmailDate(sinceMs);
  }

  /* Subject words every confirmation rule in the engine needs at least one of. */
  var CONFIRM_SUBJECT = 'subject:(name OR details OR information)';

  async function pool(items, n, fn, signal) {
    var i = 0;
    async function worker() {
      while (i < items.length) {
        if (signal && signal.aborted) return;
        var item = items[i++];
        await fn(item);
      }
    }
    var ws = [];
    for (var w = 0; w < n; w++) ws.push(worker());
    await Promise.all(ws);
  }

  /* opts.fetch lets the demo and tests swap in a fake Gmail. */
  function create(opts) {
    var doFetch = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(self) : null);
    var getToken = opts.getToken;

    var nextSlot = 0;
    async function throttle() {
      var now = Date.now();
      var wait = Math.max(0, nextSlot - now);
      nextSlot = Math.max(now, nextSlot) + MIN_GAP_MS;
      if (wait) await sleep(wait);
    }

    async function call(path, attempt) {
      attempt = attempt || 0;
      await throttle();
      var res = await doFetch(API + path, { headers: { Authorization: 'Bearer ' + getToken() } });
      if (res.ok) return res.json();
      if (res.status === 401) throw GmailError('Your Google sign-in has expired. Please reconnect.', 401);
      /* Google's own reason (for example "accessNotConfigured" when the Gmail API is off in the
         Google Cloud project, or "rateLimitExceeded"), so a tester can tell us what happened. */
      var reason = '';
      try {
        var body = await res.json();
        var err = (body && body.error) || {};
        reason = ((err.errors && err.errors[0] && err.errors[0].reason) || err.status || '') + (err.message ? ': ' + String(err.message).slice(0, 200) : '');
      } catch (e) { /* no JSON body */ }
      var rateLimited = res.status === 429 || (res.status === 403 && /rateLimit|userRateLimit|quota/i.test(reason));
      if (rateLimited && attempt < 8) {
        /* Over the per-minute quota: slow everyone down, then retry (2 s, 4 s, ... up to 30 s). */
        var backoff = Math.min(30000, 2000 * Math.pow(2, attempt)) + Math.random() * 500;
        nextSlot = Math.max(nextSlot, Date.now() + backoff);
        await sleep(backoff);
        return call(path, attempt + 1);
      }
      if ((res.status >= 500 || (res.status === 403 && !rateLimited && attempt < 1)) && attempt < 5) {
        await sleep(Math.min(8000, 500 * Math.pow(2, attempt)) + Math.random() * 250);
        return call(path, attempt + 1);
      }
      if (rateLimited) throw GmailError('Gmail asked us to slow down. Please wait a minute and try again.', res.status);
      if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(reason)) {
        throw GmailError('Gmail access isn\'t switched on for this app yet (the Gmail API is off in our Google Cloud project). Details: ' + reason, 403);
      }
      if (res.status === 403 && /insufficient/i.test(reason)) {
        throw GmailError('Google didn\'t give permission to read your Gmail. Please connect again and tick the box that lets the app read your email. Details: ' + reason, 403);
      }
      throw GmailError('Gmail returned an error (' + res.status + ')' + (reason ? ': ' + reason : '.'), res.status);
    }

    function profile() { return call('/profile'); }

    async function searchIds(q, max, signal) {
      var ids = [];
      var pageToken = '';
      do {
        if (signal && signal.aborted) break;
        var list = await call('/messages?maxResults=500&q=' + encodeURIComponent(q) +
          (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
        (list.messages || []).forEach(function (m) { ids.push(m.id); });
        pageToken = list.nextPageToken || '';
      } while (pageToken && ids.length < max);
      return ids.slice(0, max);
    }

    function headers(id) {
      return call('/messages/' + encodeURIComponent(id) +
        '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date&fields=id,internalDate,payload/headers');
    }

    /* The full message, for reading the name used in the text. */
    function full(id) {
      return call('/messages/' + encodeURIComponent(id) + '?format=full&fields=id,internalDate,payload');
    }

    /* Headers of every email from these domains since sinceMs.
       onBatch(rawMessages) after each group of domains; onProgress({ checked, groups, group }). */
    async function readFrom(domains, sinceMs, o) {
      o = o || {};
      var max = o.maxMessages || 8000;
      var seen = {};
      var checked = 0;
      var groups = [];
      for (var g = 0; g < domains.length; g += DOMAINS_PER_QUERY) groups.push(domains.slice(g, g + DOMAINS_PER_QUERY));
      for (var k = 0; k < groups.length; k++) {
        if (o.signal && o.signal.aborted) return { checked: checked, stopped: 'cancelled' };
        var ids = (await searchIds(buildQuery(groups[k], sinceMs, o.extra), max - checked, o.signal)).filter(function (id) {
          if (seen[id]) return false;
          seen[id] = true;
          return true;
        });
        var msgs = [];
        await pool(ids, CONCURRENCY, async function (id) {
          msgs.push(await headers(id));
          checked++;
          if (o.onProgress && checked % 10 === 0) o.onProgress({ checked: checked, groups: groups.length, group: k + 1 });
        }, o.signal);
        if (o.onBatch) o.onBatch(msgs);
        if (o.onProgress) o.onProgress({ checked: checked, groups: groups.length, group: k + 1 });
        if (checked >= max) return { checked: checked, stopped: 'limit' };
      }
      return { checked: checked, stopped: (o.signal && o.signal.aborted) ? 'cancelled' : 'end' };
    }

    /* Headers of every email matching a Gmail search (for the old-surname search). */
    async function readQuery(q, o) {
      o = o || {};
      var ids = await searchIds(q, o.maxMessages || 3000, o.signal);
      var msgs = [];
      var checked = 0;
      await pool(ids, CONCURRENCY, async function (id) {
        msgs.push(await headers(id));
        checked++;
        if (o.onProgress && checked % 10 === 0) o.onProgress({ checked: checked, total: ids.length });
      }, o.signal);
      if (o.onBatch) o.onBatch(msgs);
      return { checked: checked, total: ids.length };
    }

    /* The quick first scan. Instead of reading every email, it asks Gmail which of our
       organisations have written at all, and reads only the newest email from each.
       For each group of domains: ask for the newest email from any of them; read its sender;
       take that domain out of the group; ask again, until nothing is left. Then one more
       search per organisation found counts its emails (exactly, up to 500).
       o.identify(rawMessage, groupDomains) -> the catalogue domain it came from, or null.
       onBatch([rawMessage]) per organisation found, each with .count and .more set. */
    async function readSenders(domains, sinceMs, o) {
      o = o || {};
      var after = ' after:' + gmailDate(sinceMs);
      var groups = [];
      for (var g = 0; g < domains.length; g += DOMAINS_PER_QUERY) groups.push(domains.slice(g, g + DOMAINS_PER_QUERY));
      var subs = {};
      domains.forEach(function (d) {
        subs[d] = domains.filter(function (x) { return x !== d && x.slice(-(d.length + 1)) === '.' + d; });
      });
      var done = 0, found = 0, emails = 0;
      function aborted() { return o.signal && o.signal.aborted; }
      function newest(q, n) { return call('/messages?maxResults=' + n + '&q=' + encodeURIComponent(q)); }

      async function count(d, msg) {
        var q = 'from:(' + d + ')' + subs[d].map(function (x) { return ' -from:(' + x + ')'; }).join('') + after;
        var list = await newest(q, 500);
        msg.count = Math.max(1, (list.messages || []).length);
        msg.more = !!list.nextPageToken;
        emails += msg.count;
      }

      async function one(d) {
        var q = 'from:(' + d + ')' + subs[d].map(function (x) { return ' -from:(' + x + ')'; }).join('') + after;
        var list = await newest(q, 500);
        var ids = (list.messages || []).map(function (m) { return m.id; });
        if (!ids.length) return;
        var msg = await headers(ids[0]);
        msg.count = ids.length;
        msg.more = !!list.nextPageToken;
        emails += msg.count;
        found++;
        if (o.onBatch) o.onBatch([msg]);
      }

      async function peel(group) {
        var left = group.slice();
        var gone = [];
        while (left.length && !aborted()) {
          var q = 'from:(' + left.join(' OR ') + ')' + gone.map(function (x) { return ' -from:(' + x + ')'; }).join('') + after;
          var list = await newest(q, 1);
          var id = list.messages && list.messages[0] && list.messages[0].id;
          if (!id) return;
          var msg = await headers(id);
          var d = o.identify ? o.identify(msg, left) : null;
          if (!d) {
            /* Gmail matched something we can't place (for example the name, not the address):
               fall back to one search per remaining organisation. */
            await pool(left, CONCURRENCY, one, o.signal);
            return;
          }
          left.splice(left.indexOf(d), 1);
          gone.push(d);
          await count(d, msg);
          found++;
          if (o.onBatch) o.onBatch([msg]);
        }
      }

      await pool(groups, CONCURRENCY, async function (grp) {
        await peel(grp);
        done++;
        if (o.onProgress) o.onProgress({ checked: emails, found: found, groups: groups.length, group: done });
      }, o.signal);
      return { checked: emails, stopped: aborted() ? 'cancelled' : 'end' };
    }

    /* The quick search for other senders that use the old surname. Gmail lists the newest
       emails first; we read a page, note each sender's domain, then search again leaving
       those senders out, so each sender costs about one email read however much they send.
       o.domainOf(rawMessage) -> the sender's domain to leave out next time, or null. */
    async function readNewSenders(q, o) {
      o = o || {};
      var PAGE = 50, MAX_LEFT_OUT = 150;
      var max = o.maxMessages || 1500;
      var leftOut = [], seen = {}, checked = 0, pageToken = '';
      for (var round = 0; round < 100; round++) {
        if (o.signal && o.signal.aborted) break;
        var full = q + (leftOut.length ? ' -from:(' + leftOut.join(' OR ') + ')' : '');
        var list = await call('/messages?maxResults=' + PAGE + '&q=' + encodeURIComponent(full) +
          (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
        var ids = (list.messages || []).map(function (m) { return m.id; });
        if (!ids.length) break;
        var msgs = [];
        await pool(ids, CONCURRENCY, async function (id) { msgs.push(await headers(id)); }, o.signal);
        checked += msgs.length;
        if (o.onBatch) o.onBatch(msgs);
        if (o.onProgress) o.onProgress({ checked: checked });
        var added = false;
        msgs.forEach(function (m) {
          var d = o.domainOf ? o.domainOf(m) : null;
          if (d && !seen[d] && leftOut.length < MAX_LEFT_OUT && /^[a-z0-9.-]+$/i.test(d)) { seen[d] = true; leftOut.push(d); added = true; }
        });
        if (checked >= max) break;
        if (added) { pageToken = ''; continue; }
        pageToken = list.nextPageToken || '';
        if (!pageToken) break;
      }
      return { checked: checked };
    }

    /* Open several messages (by id) and hand each to fn(message). */
    async function readFull(ids, fn, signal) {
      await pool(ids, 6, async function (id) { fn(await full(id)); }, signal);
    }

    return { profile: profile, readFrom: readFrom, readQuery: readQuery, readFull: readFull, readSenders: readSenders, readNewSenders: readNewSenders };
  }

  /* Gmail search for emails that mention the old surname (or any of a list of
     spellings), leaving out your own
     sent mail, chats, social networks and forums. */
  function surnameQuery(surname, sinceMs) {
    var list = (Array.isArray(surname) ? surname : [surname]).filter(Boolean).map(function (s) { return '"' + String(s).replace(/"/g, '') + '"'; });
    return (list.length > 1 ? '(' + list.join(' OR ') + ')' : list[0]) + ' -from:me -in:chats -category:social -category:forums after:' + gmailDate(sinceMs);
  }

  return { create: create, buildQuery: buildQuery, surnameQuery: surnameQuery, CONFIRM_SUBJECT: CONFIRM_SUBJECT };
}));
