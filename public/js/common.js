/* Gemeinsame Helfer für alle Seiten. */
'use strict';

/** Statt „Failed to fetch“: Der Browser meldet fehlende Verbindung nur auf Englisch. */
const NO_CONNECTION = 'Keine Verbindung. Bitte WLAN prüfen und noch einmal versuchen.';

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'X-DM': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw httpError(NO_CONNECTION); }); // ohne status: daran erkennt der Scorer „offline“
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    goToLogin();
    throw httpError('Bitte anmelden.', 401);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(data.error || `Fehler ${res.status}`, res.status);
  return data;
}

function httpError(message, status) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function goToLogin() {
  location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash);
}

async function logout() {
  try { await api('POST', '/api/auth/logout'); } catch { /* egal */ }
  location.href = '/login';
}

const ROLE_LABEL = { admin: 'Admin', scorer: 'Schreiber' };

/** Benutzer-Anzeige mit Abmelden-Knopf für die Kopfzeile. */
async function userMenu(container) {
  try {
    const { user } = await api('GET', '/api/auth/me');
    if (!user) return;
    container.replaceChildren(
      h('span.muted.who', { style: 'font-size:.85rem' }, `${user.username} (${ROLE_LABEL[user.role]})`),
      h('button.small', { onclick: logout, title: `Angemeldet als ${user.username}` }, 'Abmelden'));
  } catch { /* offline */ }
}

/** Mini-Hyperscript: h('div.card', {onclick}, 'Text', child) */
function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs != null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  if (classes.includes('field')) linkLabel(el);
  return el;
}

/** Formularzeile h('div.field', h('label', …), feld): Beschriftung mit dem Feld verbinden (Antippen, Vorlesen). */
let fieldNo = 0;
function linkLabel(field) {
  const [label, control] = field.children;
  if (!label || !control || label.tagName !== 'LABEL' || !control.matches('input, select, textarea')) return;
  control.id ||= `f${++fieldNo}`;
  label.htmlFor = control.id;
}

/**
 * Kurze Meldung unten. Als „popover“ liegt sie auch über offenen Fenstern (vorher verdeckt, man sah Fehler beim
 * Speichern nicht). Lange Texte bleiben länger stehen, eine neue Meldung ersetzt die alte.
 */
function toast(msg, ok = false) {
  document.querySelectorAll('.toast, .toast-say').forEach((x) => x.remove());
  const t = h('div.toast' + (ok ? '.ok' : ''), { role: ok ? 'status' : 'alert', popover: 'manual' }, msg);
  document.body.append(t);
  raiseToast();
  // Solange ein Fenster offen ist, lesen Vorlesefunktionen nur dessen Inhalt vor
  const win = document.querySelector('dialog[open]');
  const say = win && h('div.toast-say.visually-hidden', { role: 'alert' }, msg);
  if (say) win.append(say);
  setTimeout(() => { t.remove(); if (say) say.remove(); }, Math.max(2600, 1200 + String(msg).length * 55));
}
/** Meldung nach vorn holen (auch wenn danach erst ein Fenster aufgeht). Ältere Browser kennen popover nicht. */
function raiseToast() {
  const t = document.querySelector('.toast');
  if (!t || !t.showPopover) return;
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover();
}
for (const d of document.querySelectorAll('dialog')) new MutationObserver(() => { if (d.open) raiseToast(); else d.querySelector('.toast-say')?.remove(); }).observe(d, { attributeFilter: ['open'] });

/** Knopf sperren, solange fn läuft: Doppeltes Tippen legte bei langsamem WLAN sonst alles zweimal an. */
async function whileBusy(btn, fn) {
  if (btn.disabled) return;
  const label = btn.textContent;
  const focused = document.activeElement === btn;
  btn.disabled = true;
  const t = setTimeout(() => { btn.textContent = 'Moment …'; }, 400);
  try { await fn(); } finally {
    clearTimeout(t);
    btn.disabled = false;
    btn.textContent = label;
    if (focused && btn.isConnected && document.activeElement === document.body) btn.focus();
  }
}
/** Formular absenden mit gesperrtem Knopf (die Eingabetaste löst dann auch nicht doppelt aus). */
function onSubmit(form, fn) {
  form.onsubmit = (e) => { e.preventDefault(); return whileBusy(form.querySelector('button[type=submit]'), fn); };
}

/** Seiteninhalt austauschen und die Tastatur dort lassen, wo sie war (sonst sprang sie bei jedem Wurf an den Anfang). */
function swapContent(root, node) {
  const sign = (e) => e.dataset.fkey || e.id || e.getAttribute('href') || e.getAttribute('aria-label') || e.textContent;
  const same = (e, old) => e.tagName === old.tagName && sign(e) === sign(old);
  const old = document.activeElement;
  const nth = root.contains(old) && old !== root ? [...root.querySelectorAll(old.tagName)].filter((e) => same(e, old)).indexOf(old) : -1;
  root.replaceChildren(node);
  if (nth < 0) return;
  const now = [...root.querySelectorAll(old.tagName)].filter((e) => same(e, old))[nth];
  if (now) now.focus({ preventScroll: true });
}

/** Für die Tastatur: erster Halt auf jeder Seite mit Kopfzeile, überspringt das Menü. (Knopf, weil die Adresse nach # die Seite wählt.) */
(() => {
  const main = document.querySelector('.topbar ~ main');
  if (!main) return;
  main.tabIndex = -1;
  document.body.prepend(h('button.skip', { type: 'button', onclick: () => main.focus() }, 'Zum Inhalt springen'));
})();

/** Impressum und Datenschutz unten auf den öffentlichen Seiten, sobald sie in den Einstellungen eingeschaltet sind. */
async function legalFooter() {
  try {
    const l = await (await fetch('/api/public/legal')).json();
    if (!l.on) return;
    document.querySelector('main').after(h('footer.legal-links',
      h('a', { href: l.imprint_url || '/turnier#/impressum' }, 'Impressum'), h('a', { href: '/turnier#/datenschutz' }, 'Datenschutz')));
  } catch { /* ohne Verbindung keine Links */ }
}

const STATUS_LABEL = { waiting: 'wartet', pending: 'offen', live: 'live', finished: 'beendet', bye: 'Freilos' };
function statusBadge(status) {
  return h('span.badge.' + status, STATUS_LABEL[status] || status);
}

/** Formular für die Aufstellung eines Mannschaftsspiels (Verwaltung und Scorer). */
function lineupForm(game, teams, onSaved, onCancel) {
  const n = game.kind === 'double' ? 2 : 1;
  // Ist ein Spieltagskader festgelegt, stehen nur diese Spieler zur Auswahl (alphabetisch)
  const roster = (tid, side) => {
    const all = (teams.find((t) => t.id === tid) || { players: [] }).players;
    const squad = game.squads?.[side];
    return (squad ? all.filter((p) => squad.includes(p.id)) : all).slice().sort((x, y) => x.name.localeCompare(y.name, 'de'));
  };
  const sel = (tid, side, cur) => h('select', { required: true },
    h('option', { value: '' }, 'Spieler wählen…'),
    roster(tid, side).map((p) => h('option', { value: p.id, selected: p.id === cur }, p.name)));
  const a = Array.from({ length: n }, (_, i) => sel(game.team1_id, 0, game.sides[0][i]?.id));
  const b = Array.from({ length: n }, (_, i) => sel(game.team2_id, 1, game.sides[1][i]?.id));
  const form = h('form',
    h('h2', `Aufstellung für Spiel ${game.game_no} (${game.kind === 'double' ? 'Doppel' : 'Einzel'})`),
    h('div.fields',
      h('div.field', h('label', game.team1_name), a),
      h('div.field', h('label', game.team2_name), b)),
    h('div.row', { style: 'justify-content:flex-end' },
      onCancel && h('button', { type: 'button', onclick: onCancel }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Aufstellung speichern')),
  );
  for (const s of [...a, ...b]) s.style.marginBottom = '.4rem';
  if (n === 2) [a, b].forEach((l, i) => l.forEach((s, k) => s.setAttribute('aria-label', `${i ? game.team2_name : game.team1_name}, Spieler ${k + 1}`)));
  onSubmit(form, async () => {
    try {
      const g = await api('PUT', `/api/games/${game.id}/lineup`, { a: a.map((s) => s.value), b: b.map((s) => s.value) });
      onSaved(g);
    } catch (err) { toast(err.message); }
  });
  return form;
}

/** CSS-Klasse für einen Rest: 'co' = checkbar (grün), 'bogey' = nicht checkbar ≤ 170 (orange). */
function restClass(remaining, doubleOut) {
  if (typeof Darts === 'undefined' || !remaining) return '';
  if (doubleOut && Darts.BOGEY_FINISHES.has(remaining)) return 'bogey';
  return Darts.isCheckoutPossible(remaining, !!doubleOut) ? 'co' : '';
}

/** Kreuz oben rechts zum Schließen eines Fensters (statt Knopf „Schließen“, Nutzerwunsch 15.12.2026). */
function closeX(onclick) {
  return h('button.dlg-x', { type: 'button', onclick, 'aria-label': 'Schließen', title: 'Schließen',
    html: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>' });
}

/**
 * Abgeschlossene Wettbewerbe, zuletzt gespielte zuerst (Nutzerwunsch 31.12.2026: nur die letzten 3 zeigen,
 * ältere zum Aufklappen). `list(comps)` baut die Liste. Aufgeklappt bleibt es, bis die Seite neu geladen wird.
 */
const DONE_SHOWN = 3;
let olderOpen = false;
function doneComps(comps, list) {
  const at = (c) => c.last_played || c.created_at || '';
  const done = comps.filter((c) => c.status === 'finished').sort((a, b) => at(b).localeCompare(at(a)) || b.id - a.id);
  const older = done.slice(DONE_SHOWN);
  return [list(done.slice(0, DONE_SHOWN)), older.length > 0 && h('details.older', { 'data-key': 'older', open: olderOpen, ontoggle: (e) => { olderOpen = e.target.open; } },
    h('summary', `Ältere (${older.length})`), list(older))];
}

/** "Best of 5 Legs" */
function bestOf(g) { return g.draw_ok ? 'Best of 2 Legs' : `Best of ${g.legs_to_win * 2 - 1} Legs`; }

/** Überschrift einer Mannschaftsbegegnung: „DC A – DC B 2:0 (6:1)“ */
function fixtureTitle(g) {
  if (!g.is_team) return null;
  return `${g.team1_name} – ${g.team2_name}  ${g.fx_score1}:${g.fx_score2} (${g.fx_legs1}:${g.fx_legs2})`;
}

/** Average mit Punkt (Nutzerwunsch 13.12.2026: überall „72.0“ statt „72,0“). */
function fmtAvg(n) { return (n || 0).toFixed(1); }

function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s.length === 10 ? s + 'T00:00:00' : s.replace(' ', 'T') + 'Z');
  return d.toLocaleDateString('de-DE');
}

function roundName(round, rounds) {
  const left = rounds - round;
  if (left === 0) return 'Finale';
  if (left === 1) return 'Halbfinale';
  if (left === 2) return 'Viertelfinale';
  if (left === 3) return 'Achtelfinale';
  return `Runde ${round}`;
}

function groupLetter(n) { return String.fromCharCode(64 + n); }

/**
 * Live-Verbindung, die sich immer wieder selbst aufbaut. Der Browser (EventSource) tut das nur bei Netzfehlern: Kommt eine
 * Fehlermeldung zurück (z. B. von Cloudflare, wenn der Vereinsrechner kurz weg ist), gibt er endgültig auf und die Seite
 * bliebe bei „Verbinde…“ stehen. Nach dem Entsperren des Handys ist die alte Verbindung oft tot, ohne dass es jemand merkt,
 * darum wird sie dann erneuert.
 * handlers.reconnect: läuft, wenn die Verbindung nach einem Aussetzer wieder da ist. Was in der Zwischenzeit passiert
 * ist, wurde nicht gemeldet, darum muss die Seite dann einmal neu laden.
 */
function liveStream(handlers) {
  const { reconnect, ...types } = handlers;
  const stream = { onopen: null, onerror: null };
  let es = null;
  let timer = null;
  let delay = 3000;
  let lost = false;
  let hiddenAt = 0;

  function connect() {
    clearTimeout(timer);
    if (es) es.close();
    const cur = es = new EventSource('/api/live/stream');
    for (const [type, fn] of Object.entries(types)) {
      cur.addEventListener(type, (e) => { if (cur === es) fn(JSON.parse(e.data)); });
    }
    cur.onopen = () => {
      if (cur !== es) return;
      delay = 3000;
      if (stream.onopen) stream.onopen();
      if (lost) { lost = false; if (reconnect) reconnect(); }
    };
    cur.onerror = () => {
      if (cur !== es) return;
      lost = true;
      if (stream.onerror) stream.onerror();
      if (cur.readyState !== EventSource.CLOSED) return;   // Browser versucht es selbst weiter
      clearTimeout(timer);
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 20000);
    };
  }
  const renew = () => { lost = true; delay = 3000; connect(); };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (es.readyState !== EventSource.OPEN || Date.now() - hiddenAt > 10000) renew();
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) renew(); });
  window.addEventListener('online', () => { if (es.readyState !== EventSource.OPEN) renew(); });
  connect();
  return stream;
}
