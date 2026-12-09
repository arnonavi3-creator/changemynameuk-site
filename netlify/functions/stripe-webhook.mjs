/* Stripe calls this after a payment. We check Stripe's signature, then save
   the paid order in the Supabase `payments` table (one row per Checkout
   session; Stripe may call more than once, so we upsert). The database links
   the row to a customer account with the same email, if there is one.

   Settings (Netlify > Site configuration > Environment variables):
     STRIPE_WEBHOOK_SECRET      required. whsec_... from Stripe > Developers > Webhooks.
     SUPABASE_SERVICE_ROLE_KEY  required. Supabase secret key (sb_secret_... or the
                                older service_role key). Server only, never in the site's code.
     SUPABASE_URL               optional. Default: our London project.

   Stripe endpoint: https://changemynameuk.com/.netlify/functions/stripe-webhook
   Events: checkout.session.completed, checkout.session.async_payment_succeeded,
           checkout.session.async_payment_failed, charge.refunded */
import { verifyStripeSignature } from './lib/stripe.mjs';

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
  return {
    row: {
      stripe_session_id: o.id,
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
  if (!secret || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.log('stripe-webhook: STRIPE_WEBHOOK_SECRET or SUPABASE_SERVICE_ROLE_KEY not set');
    return reply(503, 'not set up');
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  const sig = event.headers?.['stripe-signature'] || event.headers?.['Stripe-Signature'];
  if (!verifyStripeSignature(raw, sig, secret)) return reply(400, 'bad signature');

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
    return reply(500, 'save failed');
  }
}
