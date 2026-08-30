document.querySelectorAll('.window-tabs button').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.window-tabs button').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  const tag = document.querySelector('.market-tag');
  if (tag) tag.textContent = `EVENT · ${button.textContent.toUpperCase()}`;
}));

document.getElementById('refresh')?.addEventListener('click', () => window.location.reload());

const nav = document.getElementById('primary-nav');
const toggle = document.getElementById('nav-toggle');
const closeNav = () => {
  nav?.classList.remove('is-open');
  toggle?.setAttribute('aria-expanded', 'false');
  if (toggle) toggle.textContent = 'Menu';
};
toggle?.addEventListener('click', () => {
  const open = nav?.classList.toggle('is-open');
  toggle.setAttribute('aria-expanded', String(Boolean(open)));
  toggle.textContent = open ? 'Close' : 'Menu';
});
nav?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  if (link.getAttribute('href') === '#markets') {
    const home = document.getElementById('markets');
    const detail = document.getElementById('market-detail');
    if (detail) detail.hidden = true;
    if (home) home.hidden = false;
  }
  closeNav();
}));
document.querySelector('.brand')?.addEventListener('click', event => {
  if (event.currentTarget.getAttribute('href') !== '#markets') return;
  const home = document.getElementById('markets');
  const detail = document.getElementById('market-detail');
  if (detail) detail.hidden = true;
  if (home) home.hidden = false;
});

const links = [...document.querySelectorAll('#primary-nav a')];
const observed = links
  .map(link => document.querySelector(link.hash))
  .filter(Boolean);
if (observed.length && 'IntersectionObserver' in window) {
  const setCurrent = id => {
    links.forEach(link => {
      if (link.hash === `#${id}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  };
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) setCurrent(entry.target.id);
    });
  }, { rootMargin: '-35% 0px -50% 0px', threshold: 0.1 });
  observed.forEach(section => io.observe(section));
}

document.getElementById('market-grid')?.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('.market-card');
  if (!card || card.classList.contains('skel')) return;
  event.preventDefault();
  card.click();
});
