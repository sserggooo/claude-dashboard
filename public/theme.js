// Light or dark: what the switch says, until its first use what the system uses. A plain script in <head>: it runs before the first paint, so the
// page never flashes in the other theme. style.css knows only <html data-theme="light|dark">.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { const v = JSON.parse(localStorage.getItem('dash-theme')); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; } };
  const apply = (v) => {
    document.documentElement.dataset.theme = v === 'auto' ? (system.matches ? 'dark' : 'light') : v;
    window.dispatchEvent(new Event('dash-theme')); // the switch in the page follows
  };
  system.addEventListener('change', () => apply(read()));
  window.addEventListener('storage', () => apply(read())); // another window of the dashboard
  window.dashTheme = {
    set: (v) => { try { localStorage.setItem('dash-theme', JSON.stringify(v)); } catch { /* blocked: until the next reload */ } apply(v); },
  };
  apply(read());
})();
