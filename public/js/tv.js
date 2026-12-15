/*
 * Startseite für den Fernseher (/tv): Auswahl mit der Maus zwischen
 * unserer Turnier-Live-Ansicht und einer externen Live-Seite für Ligaspiele (z. B. 3K Live).
 * Die gewählte Ansicht läuft bildschirmfüllend in einem Rahmen; der Knopf „☰ Auswahl“
 * unten links führt zurück. #turnier / #liga in der Adresse merkt sich die Wahl beim Neuladen.
 */
'use strict';

const root = document.getElementById('app');
let settings = { extern_url: '', extern_label: 'Ligaspiel (3K Live)' };

async function load() {
  try {
    const res = await fetch('/api/public/tv');
    if (res.ok) settings = await res.json();
  } catch { /* offline: Auswahl trotzdem zeigen */ }
  route();
}

function fullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
}

function choose(view) {
  fullscreen();
  location.hash = view;
}

function route() {
  // Ligaspiel-Live in der Verwaltung abgeschaltet: keine Auswahl, sofort Turnier-Live (ohne Knopf „Auswahl“)
  if (!settings.extern_on) return show('/live?tv', { back: false });
  const view = location.hash.slice(1);
  if (view === 'turnier') return show('/live?tv');
  if (view === 'liga' && settings.extern_url) return show(settings.extern_url, { zoomable: true });
  menu();
}

// Vergrößerung der externen Seite (3K Live): wird auf diesem Gerät gespeichert
const ZOOM_KEY = 'dm_tv_zoom';
// 225 %: zwei 3K-Kacheln (2 Boards bei Ligaspielen) füllen einen Full-HD-Fernseher nebeneinander
const ZOOMS = [1, 1.25, 1.5, 1.75, 2, 2.1, 2.2, 2.25, 2.3, 2.4, 2.5, 2.75, 3];
const ZOOM_DEFAULT = 2.25;
let zoom = (() => { try { const z = Number(localStorage.getItem(ZOOM_KEY)); return ZOOMS.includes(z) ? z : ZOOM_DEFAULT; } catch { return ZOOM_DEFAULT; } })();
function applyZoom(frame, label) {
  // Die Seite wird für einen kleineren Bildschirm aufgebaut und dann vergrößert (wie Zoomen im Browser)
  frame.style.width = `${100 / zoom}%`;
  frame.style.height = `${100 / zoom}%`;
  frame.style.transform = `scale(${zoom})`;
  label.textContent = `${Math.round(zoom * 100)} %`;
}

function menu() {
  shown = '';
  const ext = !!settings.extern_url;
  root.replaceChildren(h('div.tv-menu',
    h('h1', 'Dart Live'),
    h('p.muted', 'Was soll der Fernseher zeigen?'),
    h('div.tv-choices',
      h('button.tv-choice', { onclick: () => choose('turnier') },
        h('b', 'Turnier-Live'),
        h('small', 'Laufende Spiele und nächste Begegnungen an unseren Boards')),
      h('button.tv-choice' + (ext ? '' : '.off'), { onclick: () => (ext ? choose('liga') : null), disabled: !ext },
        h('b', settings.extern_label || 'Ligaspiel (3K Live)'),
        h('small', ext ? 'Ligaspiele über die externe Live-Ansicht' : 'Noch kein Link eingetragen. In der Verwaltung unter Boards, Abschnitt Fernseher'))),
    h('p.muted.tv-hint', 'Zurück zu dieser Auswahl: Knopf „Auswahl“ unten links.')));
}

let shown = '';
function show(src, { zoomable = false, back: withBack = true } = {}) {
  // Gleiche Ansicht nicht neu laden (z. B. wenn in der Verwaltung nur gespeichert wurde)
  const key = `${src}|${withBack}`;
  if (shown === key && root.querySelector('iframe')) return;
  shown = key;
  const frame = h('iframe.tv-frame', { src, allow: 'fullscreen; autoplay', referrerpolicy: 'no-referrer' });
  const back = h('button.tv-back', { title: 'Zurück zur Auswahl', onclick: () => { location.hash = ''; } }, 'Auswahl');
  if (!zoomable) { root.replaceChildren(...(withBack ? [frame, back] : [frame])); return; }
  const label = h('span.tv-zoom-val');
  const step = (d) => {
    zoom = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(zoom) + d))];
    try { localStorage.setItem(ZOOM_KEY, String(zoom)); } catch { /* egal */ }
    applyZoom(frame, label);
  };
  const bar = h('div.tv-bar', back,
    h('button.tv-back', { title: 'Kleiner', onclick: () => step(-1) }, '−'), label,
    h('button.tv-back', { title: 'Größer', onclick: () => step(1) }, '+'));
  applyZoom(frame, label);
  root.replaceChildren(frame, bar);
}

window.addEventListener('hashchange', route);
// Link in der Verwaltung geändert → neu laden (Server-Sent Events wie die Live-Ansicht)
try {
  const es = new EventSource('/api/live/stream');
  es.addEventListener('tv', async () => {
    const before = `${settings.extern_on}|${settings.extern_url}`;
    try { const res = await fetch('/api/public/tv'); if (res.ok) settings = await res.json(); } catch { /* egal */ }
    if (`${settings.extern_on}|${settings.extern_url}` !== before || !location.hash) route();
  });
} catch { /* egal */ }
load();
