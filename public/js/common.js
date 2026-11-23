/* Gemeinsame Helfer für alle Seiten. */
'use strict';

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'X-DM': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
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
      h('span.muted', { style: 'font-size:.85rem' }, `${user.username} · ${ROLE_LABEL[user.role]}`),
      h('button.small', { onclick: logout }, 'Abmelden'));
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
  return el;
}

function toast(msg, ok = false) {
  const t = h('div.toast' + (ok ? '.ok' : ''), msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

const STATUS_LABEL = { waiting: 'wartet', pending: 'offen', live: 'LIVE', finished: 'beendet', bye: 'Freilos' };
function statusBadge(status) {
  return h('span.badge.' + status, STATUS_LABEL[status] || status);
}

function playerName(m, slot) {
  const name = slot === 0 ? m.player1_name : m.player2_name;
  return name || null;
}

function fmtAvg(n) { return (n || 0).toFixed(2).replace('.', ','); }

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

/** Live-Verbindung mit automatischem Reconnect (EventSource macht das selbst). */
function liveStream(handlers) {
  const es = new EventSource('/api/live/stream');
  for (const [type, fn] of Object.entries(handlers)) {
    es.addEventListener(type, (e) => fn(JSON.parse(e.data)));
  }
  return es;
}
