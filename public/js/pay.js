// Hidden /pay/ page: sends the chosen products to create-checkout and goes to Stripe.
(function () {
const form = document.getElementById('pay-form');
if (form) {
  const codeBox = form.elements.namedItem('code');
  const fromLink = new URLSearchParams(location.search).get('code');
  if (fromLink) codeBox.value = fromLink.slice(0, 40);
  const err = document.getElementById('pay-error');
  const button = document.getElementById('pay-button');
  const show = (msg) => { err.textContent = msg; err.hidden = !msg; };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const guided = form.elements.namedItem('guided').checked;
    const deedPoll = form.elements.namedItem('deed_poll').checked;
    if (!guided && !deedPoll) return show('Choose the Guided plan, the Deed Poll, or both.');
  if (!form.elements.namedItem('consent').checked) return show('Please tick the box to agree to the terms.');
    show('');
    button.disabled = true;
    button.textContent = 'Taking you to Stripe…';
    try {
      const res = await fetch('/.netlify/functions/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: guided ? 'guided' : 'deed_poll', deedPoll, code: codeBox.value.trim(), consent: true, termsVersion: form.elements.namedItem('terms_version').value }),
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
