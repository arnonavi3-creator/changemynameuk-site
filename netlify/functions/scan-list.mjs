/* "Send my list" on the inbox scanner (/scan/). Saves the person's list of
   organisations in our own database (Supabase table scan_lists, through the
   submit_scan_list function in supabase/2026-12-scan-lists.sql) and emails us
   that a list has arrived. The admin page (/admin/) shows it.

   Replaces the Netlify form scan-results, whose entries Netlify's spam filter
   kept hiding. If saving fails, the scanner falls back to that form, so a list
   is never lost.

   Settings (Netlify > Site configuration > Environment variables):
     RESEND_API_KEY  needed for the email (already set for the checklist email).
     NOTIFY_EMAIL    optional. Who is told about new lists. Default: ALERT_EMAIL,
                     else hello@changemynameuk.com
     MAIL_FROM       optional. Same sender as the checklist email.
     SUPABASE_URL, SUPABASE_ANON_KEY  optional. Default: our London project and
                     its publishable key (public). No secret key is needed. */

import { sendAlert } from './lib/alert.mjs';

const DEFAULT_SUPABASE_URL = 'https://tgsoricyjpvtaqgewfip.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_v4jfXPCJhIcs4sCGroF2hg_s_kzZ9AK';
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const NAME_USED = ['old name', 'new name', 'not sure'];

const str = (v, max) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

/* Checks the posted list and keeps only the fields we store. Returns null if it's not usable. */
export function cleanList(body) {
  if (!body || typeof body !== 'object') return null;
  const email = str(body.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) return null;
  const items = body.items.filter((it) => it && typeof it === 'object' && str(it.name, 160)).map((it) => ({
    id: str(it.id, 120),
    name: str(it.name, 160),
    domain: str(it.domain, 120).toLowerCase(),
    platform: it.platform === true,
    name_used: NAME_USED.includes(it.name_used) ? it.name_used : 'not sure',
    greeting: str(it.greeting, 160),
  }));
  if (!items.length) return null;
  return {
    email,
    old_surname: str(body.old_surname, 200),
    new_surname: str(body.new_surname, 100),
    items,
    new_organisations: String(body.new_organisations || '').slice(0, 40000),
  };
}

export async function saveList(list, fetcher = fetch) {
  const res = await fetcher((process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL) + '/rest/v1/rpc/submit_scan_list', {
    method: 'POST',
    headers: { apikey: process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_email: list.email, p_old_surname: list.old_surname, p_new_surname: list.new_surname,
      p_items: list.items, p_new_organisations: list.new_organisations,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Supabase ${res.status}: ${text.slice(0, 300)}`);
    err.tooMany = /too many lists/.test(text);
    throw err;
  }
  const id = Number(JSON.parse(text));
  if (!Number.isInteger(id)) throw new Error('Supabase gave no id');
  return id;
}

/* Our own heads-up email. Says who sent a list and how many organisations, and
   links to the admin page; the list itself stays in the database. */
export function notifyEmail(list, id, site = 'https://changemynameuk.com') {
  const link = `${site}/admin/#l=${id}`;
  const old = list.items.filter((it) => it.name_used === 'old name').length;
  return {
    subject: `New scanner list from ${list.email} (${list.items.length} organisations)`,
    text: [
      `${list.email} sent their list from the inbox scanner.`,
      '',
      `${list.items.length} organisations still to update` + (old ? `, ${old} still using the old name.` : '.'),
      list.old_surname || list.new_surname ? `Old surname: ${list.old_surname || 'not given'}. New surname: ${list.new_surname || 'not given'}.` : '',
      '',
      `See the list and how to change the name with each one: ${link}`,
    ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n'),
  };
}

async function notify(list, id, fetcher = fetch) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.log('scan-list: RESEND_API_KEY not set, no email sent'); return false; }
  const mail = notifyEmail(list, id, process.env.URL || 'https://changemynameuk.com');
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.MAIL_FROM || 'Avi at Change My Name UK <hello@changemynameuk.com>',
        to: [process.env.NOTIFY_EMAIL || process.env.ALERT_EMAIL || 'hello@changemynameuk.com'],
        reply_to: list.email,
        subject: mail.subject,
        text: mail.text,
        tags: [{ name: 'type', value: 'scan_list' }],
      }),
    });
    if (!res.ok) { console.error('scan-list: Resend error', res.status, await res.text()); return false; }
    return true;
  } catch (e) {
    console.error('scan-list: could not send email', e.message);
    return false;
  }
}

const reply = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });

export async function handleRequest(event, fetcher = fetch) {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'POST only' });
  if ((event.body || '').length > 200000) return reply(413, { error: 'Too big' });
  let body;
  try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body); } catch (e) { return reply(400, { error: 'Not JSON' }); }
  const list = cleanList(body);
  if (!list) return reply(400, { error: 'Please check your email and list.' });
  let id;
  try {
    id = await saveList(list, fetcher);
  } catch (e) {
    console.error('scan-list: not saved', e.message);
    if (e.tooMany) return reply(429, { error: 'Too many lists from this email. Please try again later.' });
    // The scanner sends the list to the old Netlify form instead, so it isn't lost.
    await sendAlert('A scanner list was not saved in the database', [
      'Someone pressed "Send my list" on the inbox scanner and Supabase refused to save it.',
      `Supabase answered: ${e.message.slice(0, 300)}`,
      'Their page sent it to the Netlify form scan-results instead (check Spam submissions there too).',
    ], fetcher);
    return reply(502, { error: 'Not saved' });
  }
  await notify(list, id, fetcher);
  console.log('scan-list: saved', id);
  return reply(200, { ok: true, id });
}

// Netlify calls handler(event, context); tests call handleRequest with a fake fetch.
export const handler = (event) => handleRequest(event);
