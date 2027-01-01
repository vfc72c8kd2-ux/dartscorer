/*
 * Hell/Dunkel für Statistikseite, Verwaltung und Anmeldung (Nutzerwunsch 31.12.2026).
 * Steht im Kopf der Seite, damit die Farben vor dem ersten Zeichnen feststehen (sonst blitzt sie nachts kurz hell auf).
 * Ohne eigene Wahl wie am Gerät eingestellt, der Knopf .mode-btn schaltet um. Wer wieder auf die Einstellung des
 * Geräts zurückschaltet, folgt ihr danach auch wieder von selbst.
 */
'use strict';
(() => {
  const KEY = 'dm_mode';
  const SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">';
  const MOON = `${SVG}<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>`;
  const SUN = `${SVG}<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg>`;
  const device = matchMedia('(prefers-color-scheme: dark)');
  let store = null; // falls der Browser nichts speichern darf (privater Modus)
  const own = () => { try { return localStorage.getItem(KEY); } catch { return store; } };
  const isDark = () => (own() ? own() === 'dark' : device.matches);

  function apply() {
    const dark = isDark();
    if (dark) document.documentElement.dataset.mode = 'dark'; else delete document.documentElement.dataset.mode;
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = dark ? bar.dataset.dark || '#050908' : bar.dataset.light || '#f9f6ef'; // /turnier: Farbe des Kopfbands
    const btn = document.querySelector('.mode-btn');
    if (!btn) return;
    btn.innerHTML = dark ? SUN : MOON;
    btn.title = dark ? 'Helle Ansicht' : 'Dunkle Ansicht';
    btn.setAttribute('aria-label', btn.title);
  }
  function toggle() {
    const dark = !isDark();
    store = dark === device.matches ? null : dark ? 'dark' : 'light';
    try { if (store) localStorage.setItem(KEY, store); else localStorage.removeItem(KEY); } catch { /* gilt dann nur, bis die Seite geschlossen wird */ }
    apply();
  }

  apply();
  device.addEventListener('change', apply);
  addEventListener('storage', apply); // in einem anderen Tab umgeschaltet
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    const btn = document.querySelector('.mode-btn');
    if (btn) btn.onclick = toggle;
  });
})();
