// Runs before first paint so the window never flashes the wrong theme.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const chosen = () => { try { return localStorage.getItem('studio-appearance') || 'system'; } catch { return 'system'; } };
  const apply = () => {
    const name = chosen(), dark = name === 'dark' || (name !== 'light' && system.matches);
    const root = document.documentElement;
    root.classList.add('switching'); // colours change at once, not one transition at a time
    root.dataset.theme = dark ? 'dark' : 'light';
    void root.offsetWidth; // settle the new colours before transitions are allowed again
    root.classList.remove('switching');
    globalThis.desktop?.setAppearance(dark ? 'dark' : 'light').catch(() => {});
    dispatchEvent(new Event('themechange'));
  };
  system.addEventListener('change', apply);
  globalThis.theme = { get: chosen, set(name) { name === 'system' ? localStorage.removeItem('studio-appearance') : localStorage.setItem('studio-appearance', name); apply(); } };
  apply();
})();
