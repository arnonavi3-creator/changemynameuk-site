/* Emails Avi when something on the site fails that nobody would otherwise
   see (it would only be in Netlify's function logs). Sent through Resend.

   Settings (Netlify > Site configuration > Environment variables):
     RESEND_API_KEY  required (already set for the checklist email).
     ALERT_EMAIL     optional. Who gets alerts. Default: hello@changemynameuk.com
     MAIL_FROM       optional. Same sender as the checklist email.

   Alerts never include customer details: only what failed, when, and an id
   to look up in Netlify or Stripe. Never throws. */
export async function sendAlert(subject, lines, fetcher = fetch) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.log('alert: RESEND_API_KEY not set, alert not sent:', subject); return false; }
  const text = [...lines, '', `Time: ${new Date().toISOString()}`, `Site: ${process.env.URL || 'changemynameuk.com'}`,
    'Details: Netlify > Logs > Functions.'].join('\n');
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.MAIL_FROM || 'Avi at Change My Name UK <hello@changemynameuk.com>',
        to: [process.env.ALERT_EMAIL || 'hello@changemynameuk.com'],
        subject: `[Site alert] ${subject}`,
        text,
        tags: [{ name: 'type', value: 'alert' }],
      }),
    });
    if (!res.ok) { console.error('alert: Resend error', res.status, await res.text()); return false; }
    return true;
  } catch (e) {
    console.error('alert: could not send', e.message);
    return false;
  }
}
