/* Runs automatically on Netlify after every verified (non-spam) form
   submission. For the checklist "Email me my list" form it emails the
   visitor a link to their list straight away, through Resend.

   Settings (Netlify > Site configuration > Environment variables):
     RESEND_API_KEY  required. Without it nothing is sent (the submission is still stored).
     MAIL_FROM       optional. Default: Avi at Change My Name UK <hello@changemynameuk.com>
     MAIL_REPLY_TO   optional. Default: hello@changemynameuk.com
   The MAIL_FROM domain must be verified in Resend. */

import { sendAlert } from './lib/alert.mjs';

const SITE = 'https://changemynameuk.com/check/';
const DEED_POLL_SITE = 'https://changemynameuk.com/deed-poll/checklist/';

// Company details every business email must show (Companies Act 2006).
const COMPANY_LINE = 'Change My Name UK is a trading name of Paperlight Ltd, registered in England and Wales, company number 17621521.';

export function buildListLink(raw) {
  /* Only ever link to our own checklists. We keep the answers part (#a=...)
     from the submitted link and put our own address in front of it, so the
     form can't be used to send a link to another site. */
  const s = String(raw || '');
  const base = /\/deed-poll\/checklist\/#a=/.test(s) ? DEED_POLL_SITE : SITE;
  const m = s.match(/#a=([A-Za-z0-9%]{1,6000})$/);
  return m ? base + '#a=' + m[1] : base;
}

export function buildEmail(data) {
  const link = buildListLink(data.list_link);
  const items = parseInt(data.item_count, 10);
  const steps = items > 0 ? `${items} steps` : 'your steps';
  const reminders = data.reminders === 'yes';
  const text = [
    'Hello,',
    '',
    `Here's your name change checklist, with ${steps} in the right order:`,
    link,
    '',
    'Open the link on any phone or computer to see your list. Your ticks are saved on each device you use.',
    reminders ? 'You asked for reminders, so we\'ll send you a few short nudges about the steps that are left.' : '',
    '',
    'If you get stuck, just reply to this email.',
    '',
    'Avi',
    'Change My Name UK',
    '',
    'You\'re getting this because you asked for your list at changemynameuk.com. Reply "unsubscribe" and we\'ll stop.',
    COMPANY_LINE
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.5;color:#1B2A4A;max-width:560px">
<p>Hello,</p>
<p>Here's your name change checklist, with ${steps} in the right order.</p>
<p><a href="${link}" style="display:inline-block;background:#B83A62;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif">Open my checklist</a></p>
<p>Open the link on any phone or computer to see your list. Your ticks are saved on each device you use.</p>
${reminders ? '<p>You asked for reminders, so we\'ll send you a few short nudges about the steps that are left.</p>' : ''}
<p>If you get stuck, just reply to this email.</p>
<p>Avi<br>Change My Name UK</p>
<p style="font-size:13px;color:#6b6b6b">You're getting this because you asked for your list at changemynameuk.com. Reply "unsubscribe" and we'll stop.</p>
<p style="font-size:12px;color:#6b6b6b">${COMPANY_LINE}</p>
</div>`;
  return { subject: 'Your name change checklist', text, html };
}

export async function handler(event) {
  let payload;
  try { payload = JSON.parse(event.body).payload; } catch (e) { return { statusCode: 200, body: 'ignored' }; }
  if (!payload || payload.form_name !== 'checklist-email') return { statusCode: 200, body: 'not ours' };
  const data = payload.data || {};
  // With accounts on, /check/ emails a sign-in link that opens the list instead
  // (signin=yes), so we don't send a second email. The entry still records
  // their reminder and offer choices.
  if (data.signin === 'yes') return { statusCode: 200, body: 'sign-in link sent instead' };
  const to = String(data.email || '').trim();
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to) || to.length > 254) return { statusCode: 200, body: 'bad email' };
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.log('checklist-email: RESEND_API_KEY not set, nothing sent'); return { statusCode: 200, body: 'no key' }; }

  const mail = buildEmail(data);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || 'Avi at Change My Name UK <hello@changemynameuk.com>',
      reply_to: process.env.MAIL_REPLY_TO || 'hello@changemynameuk.com',
      to: [to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      tags: [{ name: 'type', value: 'checklist_link' }]
    })
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('checklist-email: Resend error', res.status, detail);
    // If Resend itself is down this alert fails too; the log line above stays.
    await sendAlert('A checklist email was not sent', [
      'Someone asked for their checklist by email on the site, and Resend refused to send it.',
      `Resend answered ${res.status}: ${detail}`,
      `Netlify form entry: ${payload.id || 'unknown'} (Netlify > Forms > checklist-email). Their email is in that entry.`,
    ]);
    return { statusCode: 200, body: 'send failed' };
  }
  console.log('checklist-email: sent');
  return { statusCode: 200, body: 'sent' };
}
