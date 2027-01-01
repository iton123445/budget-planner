// Runs before the page shows, so it never flashes the wrong colors.
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const chosen = localStorage.getItem('budget-theme');
  document.documentElement.dataset.theme = chosen === 'light' || chosen === 'dark' ? chosen : systemDark.matches ? 'dark' : 'light';
}
systemDark.addEventListener('change', applyTheme);
addEventListener('storage', applyTheme);
applyTheme();
