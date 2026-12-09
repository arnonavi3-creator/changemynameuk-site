// One switch for everything about paying: the /pay/ page, the terms, the
// payment part of the privacy notice and the footer's Terms link.
// Deploy previews and local builds always show them, for testing. The live
// site shows them only once PAYMENTS_OPEN=true is set in Netlify and the site
// is rebuilt (Netlify sets CONTEXT=production for the live site).
export const paymentsOpen =
  process.env.CONTEXT !== 'production' || process.env.PAYMENTS_OPEN === 'true';

// Change when the terms change in a way customers should agree to again.
// Saved with each payment in Stripe (metadata terms_version).
export const TERMS_VERSION = '2026-12-09';
