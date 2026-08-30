document.querySelectorAll('.window-tabs button').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.window-tabs button').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  const tag = document.querySelector('.market-tag');
  if (tag) tag.textContent = `EVENT · ${button.textContent.toUpperCase()}`;
}));

document.getElementById('refresh')?.addEventListener('click', () => window.location.reload());
