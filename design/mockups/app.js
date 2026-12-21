// Shared mockup behaviour. Mode, theme and cover are three independent settings, persisted, and every screen reads them.
(function () {
  const root = document.documentElement;
  const NAMES = { lyngen: 'Lyngen Alps, Norway', baikal: 'Lake Baikal, Russia', brofjorden: 'Brofjorden, Sweden', trossachs: 'The Trossachs, Scotland', gurudongmar: 'Gurudongmar Lake, Sikkim', herbert: 'Herbert Lake, Canada', dusk: 'Dusk', dawn: 'Dawn', golden: 'Golden hour', bluehour: 'Blue hour', ember: 'Ember', fog: 'Fog' };
  const save = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  if (window.lucide) window.lucide.createIcons({ nameAttr: 'data-lucide' });

  const isDark = () => root.dataset.mode ? root.dataset.mode === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const sync = () => {
    const theme = root.dataset.theme || 'lyngen';
    const cover = root.dataset.cover || theme;
    document.querySelectorAll('[data-mode-toggle]').forEach((b) => b.setAttribute('aria-label', isDark() ? 'Switch to light mode' : 'Switch to dark mode'));
    document.querySelectorAll('[data-mode-label]').forEach((s) => { s.textContent = isDark() ? 'Light mode' : 'Dark mode'; });
    document.querySelectorAll('[data-place]').forEach((s) => { s.textContent = NAMES[theme]; });
    document.querySelectorAll('[data-cover-name]').forEach((s) => { s.textContent = NAMES[cover]; });
    document.querySelectorAll('input[name="theme"]').forEach((r) => { r.checked = r.value === theme; });
    document.querySelectorAll('input[name="cover"]').forEach((r) => { r.checked = r.value === (root.dataset.cover || 'match'); });
    document.querySelectorAll('input[name="mode"]').forEach((r) => { r.checked = r.value === (root.dataset.mode || 'system'); });
  };

  const setMode = (m) => { if (m === 'system') delete root.dataset.mode; else root.dataset.mode = m; save('dockn-mode', m); sync(); };
  document.querySelectorAll('[data-mode-toggle]').forEach((b) => b.addEventListener('click', () => setMode(isDark() ? 'light' : 'dark')));
  document.addEventListener('change', (e) => {
    const r = e.target;
    if (r.name === 'mode') setMode(r.value);
    if (r.name === 'theme') { if (r.value === 'lyngen') delete root.dataset.theme; else root.dataset.theme = r.value; save('dockn-theme', r.value === 'lyngen' ? '' : r.value); sync(); }
    if (r.name === 'cover') { if (r.value === 'match') delete root.dataset.cover; else root.dataset.cover = r.value; save('dockn-cover', r.value === 'match' ? '' : r.value); sync(); }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync);

  // Settings dialog: opened from the sidebar, from "Change cover", or by #settings / #cover in the URL
  const dlg = document.getElementById('settings');
  const openAt = (tab) => {
    if (!dlg) return;
    document.querySelectorAll('[data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
    if (!dlg.open) dlg.showModal();
    const sel = document.querySelector('[data-tab][aria-selected="true"]'); if (sel) sel.focus({ focusVisible: false });
  };
  document.querySelectorAll('[data-open-settings]').forEach((b) => b.addEventListener('click', () => openAt(b.dataset.openSettings || 'appearance')));
  document.querySelectorAll('[data-tab]').forEach((t) => t.addEventListener('click', () => openAt(t.dataset.tab)));
  document.querySelectorAll('[data-close-settings]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  if (dlg) dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  if (location.hash === '#settings') openAt('appearance');
  if (location.hash === '#cover') openAt('cover');

  document.querySelectorAll('[data-weekday]').forEach((s) => { s.textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long' }); });
  document.querySelectorAll('.peek').forEach((b) => b.addEventListener('click', () => {
    const i = document.getElementById(b.getAttribute('aria-controls'));
    const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show';
  }));
  sync();
})();
