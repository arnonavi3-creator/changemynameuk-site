// Hidden /pay/ page: sends the chosen products to create-checkout and goes to Stripe.
(function () {
const form = document.getElementById('pay-form');
if (form) {
  const codeBox = form.elements.namedItem('code');
  const fromLink = new URLSearchParams(location.search).get('code');
  if (fromLink) codeBox.value = fromLink.slice(0, 40);
  // Show the founder note while the founder code is in the box.
  const note = document.getElementById('founder-note');
  const founderCheck = () => { note.hidden = codeBox.value.trim().toUpperCase() !== 'FOUNDER'; };
  codeBox.addEventListener('input', founderCheck);
  founderCheck();
  const err = document.getElementById('pay-error');
  const button = document.getElementById('pay-button');
  const show = (msg) => { err.textContent = msg; err.hidden = !msg; };
  // If they're signed in to their customer account on this device, send the
  // sign-in token so the payment is linked to their account. js/account.js
  // keeps the Supabase session in localStorage under 'cmn-auth'.
  const accessToken = () => {
    try {
      const s = JSON.parse(localStorage.getItem('cmn-auth') || 'null');
      if (s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 60000)) return s.access_token;
    } catch { /* storage blocked: pay without the account link */ }
    return undefined;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = form.querySelector('input[name="plan"]:checked');
    const plan = picked ? picked.value : '';
    const deedPoll = form.elements.namedItem('deed_poll').checked;
    if (!plan) return show('Choose a plan, or "No plan, just the Deed Poll".');
    if (plan === 'none' && !deedPoll) return show('Tick "Add a Deed Poll", or choose a plan.');
    if (!form.elements.namedItem('consent').checked) return show('Please tick the box to agree to the terms.');
    show('');
    button.disabled = true;
    button.textContent = 'Taking you to Stripe…';
    try {
      const res = await fetch('/.netlify/functions/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: plan === 'none' ? 'deed_poll' : plan, deedPoll, code: codeBox.value.trim(), consent: true, termsVersion: form.elements.namedItem('terms_version').value, accessToken: accessToken() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) { location.href = data.url; return; }
      show(data.error || 'Something went wrong. Please try again.');
    } catch {
      show('We couldn’t reach the payment page. Check your connection and try again.');
    }
    button.disabled = false;
    button.textContent = 'Continue to payment';
  });
}
})();
