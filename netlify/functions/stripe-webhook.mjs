/* Stripe calls this after a payment. We check Stripe's signature, then save
   the paid order in the Supabase `payments` table (one row per Checkout
   session; Stripe may call more than once, so we upsert). The database links
   the row to a customer account: by user id when they were signed in at
   checkout (client_reference_id, set by create-checkout), otherwise to the
   account with the same email, for admins only.

   Settings (Netlify > Site configuration > Environment variables):
     STRIPE_WEBHOOK_SECRET      required. whsec_... from Stripe > Developers > Webhooks.
     SUPABASE_SERVICE_ROLE_KEY  required. Supabase secret key (sb_secret_... or the
                                older service_role key). Server only, never in the site's code.
     SUPABASE_URL               optional. Default: our London project.

   Stripe endpoint: https://changemynameuk.com/.netlify/functions/stripe-webhook
   Events: checkout.session.completed, checkout.session.async_payment_succeeded,
           checkout.session.async_payment_failed, charge.refunded */
import { verifyStripeSignature } from './lib/stripe.mjs';
import { sendAlert } from './lib/alert.mjs';

const DEFAULT_SUPABASE_URL = 'https://tgsoricyjpvtaqgewfip.supabase.co';

const reply = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'text/plain' }, body });

// Turn a Stripe event into the row we keep, or null if we don't keep it.
export function rowFromEvent(evt) {
  const o = evt?.data?.object || {};
  if (evt.type === 'charge.refunded') {
    if (!o.payment_intent) return null;
    return { match: { payment_intent: o.payment_intent },
      update: { status: o.refunded ? 'refunded' : 'partly_refunded', amount_refunded: o.amount_refunded } };
  }
  if (!evt.type?.startsWith('checkout.session.')) return null;
  const status = evt.type === 'checkout.session.async_payment_failed' ? 'failed'
    : o.payment_status === 'paid' || o.payment_status === 'no_payment_required' ? 'paid'
    : 'pending';
  const addr = o.collected_information?.shipping_details || o.shipping_details || null;
  const account = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.client_reference_id || '')
    ? { user_id: o.client_reference_id, linked_by: 'account' } : {};
  return {
    row: {
      stripe_session_id: o.id,
      ...account,
      payment_intent: typeof o.payment_intent === 'string' ? o.payment_intent : o.payment_intent?.id || null,
      stripe_customer: typeof o.customer === 'string' ? o.customer : o.customer?.id || null,
      email: (o.customer_details?.email || o.customer_email || '').toLowerCase() || null,
      name: o.customer_details?.name || null,
      products: String(o.metadata?.products || '').split(',').filter(Boolean),
      amount_subtotal: o.amount_subtotal ?? null,
      amount_total: o.amount_total ?? null,
      currency: o.currency || null,
      promotion_code: o.discounts?.[0]?.promotion_code || null,
      shipping: addr,
      terms_version: o.metadata?.terms_version || null,
      status,
      livemode: !!o.livemode,
      paid_at: status === 'paid' ? new Date((evt.created || Date.now() / 1000) * 1000).toISOString() : null,
    },
  };
}

async function supabase(path, method, body, prefer) {
  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL) + '/rest/v1/' + path;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // older JWT-style key
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(url, { method, headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return reply(405, 'Use POST');
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    // Without the secret we can't tell Stripe from anyone else, so no alert here.
    console.log('stripe-webhook: STRIPE_WEBHOOK_SECRET not set');
    return reply(503, 'not set up');
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  const sig = event.headers?.['stripe-signature'] || event.headers?.['Stripe-Signature'];
  if (!verifyStripeSignature(raw, sig, secret)) return reply(400, 'bad signature');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.log('stripe-webhook: SUPABASE_SERVICE_ROLE_KEY not set');
    await sendAlert('Stripe payments are not being recorded', [
      'Stripe sent a payment event, but SUPABASE_SERVICE_ROLE_KEY is missing in Netlify, so nothing was saved.',
      'Stripe will keep retrying for up to 3 days. Add the setting and redeploy.',
    ]);
    return reply(503, 'not set up');
  }

  let evt;
  try { evt = JSON.parse(raw); } catch { return reply(400, 'bad body'); }
  const r = rowFromEvent(evt);
  if (!r) return reply(200, 'ignored');

  try {
    if (r.row) {
      // A "pending" event must not overwrite a row already marked paid.
      if (r.row.status === 'pending') {
        await supabase('payments?on_conflict=stripe_session_id', 'POST', r.row, 'resolution=ignore-duplicates,return=minimal');
      } else {
        await supabase('payments?on_conflict=stripe_session_id', 'POST', r.row, 'resolution=merge-duplicates,return=minimal');
      }
    } else {
      await supabase(`payments?payment_intent=eq.${encodeURIComponent(r.match.payment_intent)}`, 'PATCH', r.update, 'return=minimal');
    }
    console.log('stripe-webhook:', evt.type, r.row?.status || r.update?.status);
    return reply(200, 'ok');
  } catch (e) {
    // Non-2xx makes Stripe retry for up to three days.
    console.log('stripe-webhook: save failed', e.message);
    // Stripe retries with growing gaps, so this can arrive a few times for one payment.
    await sendAlert('A Stripe payment could not be saved', [
      `Stripe event ${evt.id || 'unknown'} (${evt.type}) could not be saved in Supabase.`,
      `Error: ${String(e.message).slice(0, 300)}`,
      'Stripe will retry for up to 3 days. If Supabase was paused, restore it at https://supabase.com/dashboard.',
      'The payment itself is safe in Stripe (Stripe > Payments).',
    ]);
    return reply(500, 'save failed');
  }
}
