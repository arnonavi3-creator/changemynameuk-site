/* Small helpers for talking to Stripe without the Stripe npm package:
   Stripe's API takes form-encoded bodies and we only need a few calls. */
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.stripe.com/v1';

// Turn { line_items: [{ price: 'x', quantity: 1 }] } into Stripe's
// line_items[0][price]=x&line_items[0][quantity]=1 form.
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripe(key, method, path, params) {
  const url = new URL(API + path);
  const init = { method, headers: { Authorization: `Bearer ${key}` } };
  if (params && method === 'GET') {
    formEncode(params).forEach((v, k) => url.searchParams.append(k, v));
  } else if (params) {
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = formEncode(params).toString();
  }
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error?.message || `Stripe ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export function isTestKey(key) {
  return /^(sk|rk)_test_/.test(String(key || ''));
}

/* Check the Stripe-Signature header (https://docs.stripe.com/webhooks#verify-manually).
   Header looks like: t=1700000000,v1=hexsig[,v1=hexsig2]. The signed text is
   "<t>.<raw body>", HMAC-SHA256 with the endpoint's whsec_ secret. */
export function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300, now = Date.now()) {
  if (!header || !secret) return false;
  const parts = String(header).split(',').map(p => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(now / 1000 - Number(t)) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`, 'utf8').digest();
  return sigs.some(s => {
    if (!/^[0-9a-f]{64}$/i.test(s)) return false;
    return timingSafeEqual(Buffer.from(s, 'hex'), expected);
  });
}
