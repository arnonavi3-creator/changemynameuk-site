// Opens and closes the header menu on small screens.
const btn = document.querySelector('.menu');
btn?.addEventListener('click', () => {
  btn.setAttribute('aria-expanded', document.querySelector('#nav').classList.toggle('open'));
});
