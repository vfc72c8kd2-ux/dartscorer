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
  const view = location.hash.slice(1);
  if (view === 'turnier') return show('/live?tv');
  if (view === 'liga' && settings.extern_url) return show(settings.extern_url);
  menu();
}

function menu() {
  const ext = !!settings.extern_url;
  root.replaceChildren(h('div.tv-menu',
    h('h1', '🎯 Dart Live'),
    h('p.muted', 'Was soll der Fernseher zeigen?'),
    h('div.tv-choices',
      h('button.tv-choice', { onclick: () => choose('turnier') },
        h('span.tv-icon', '🏆'),
        h('b', 'Turnier-Live'),
        h('small', 'Laufende Spiele und nächste Begegnungen an unseren Boards')),
      h('button.tv-choice' + (ext ? '' : '.off'), { onclick: () => (ext ? choose('liga') : null), disabled: !ext },
        h('span.tv-icon', '📺'),
        h('b', settings.extern_label || 'Ligaspiel (3K Live)'),
        h('small', ext ? 'Ligaspiele über die externe Live-Ansicht' : 'Noch kein Link eingetragen – in der Verwaltung unter Boards → Fernseher'))),
    h('p.muted.tv-hint', 'Zurück zu dieser Auswahl: Knopf „☰ Auswahl“ unten links.')));
}

function show(src) {
  const frame = h('iframe.tv-frame', { src, allow: 'fullscreen; autoplay', referrerpolicy: 'no-referrer' });
  const back = h('button.tv-back', { title: 'Zurück zur Auswahl', onclick: () => { location.hash = ''; } }, '☰ Auswahl');
  root.replaceChildren(frame, back);
}

window.addEventListener('hashchange', route);
// Link in der Verwaltung geändert → neu laden (Server-Sent Events wie die Live-Ansicht)
try {
  const es = new EventSource('/api/live/stream');
  es.addEventListener('tv', async () => {
    const before = settings.extern_url;
    try { const res = await fetch('/api/public/tv'); if (res.ok) settings = await res.json(); } catch { /* egal */ }
    if (settings.extern_url !== before || !location.hash) route();
  });
} catch { /* egal */ }
load();
