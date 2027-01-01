/*
 * Verwaltung: Grundgerüst (Seitenwahl, Fenster, Formular-Helfer), Übersicht, Spieler, Mannschaften, Boards, Benutzer.
 * Weitere Seiten: admin-competitions.js, admin-report.js, admin-settings.js (werden in index.html vorher geladen,
 * weil diese Datei am Ende des Ladens sofort die aktuelle Seite zeichnet).
 */
'use strict';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
let currentView = null;

const routes = [
  [/^$/, viewDashboard],
  [/^players$/, viewPlayers],
  [/^teams$/, viewTeams],
  [/^boards$/, viewBoards],
  [/^competitions$/, viewCompetitions],
  [/^competitions\/(\d+)$/, viewCompetition],
  [/^users$/, viewUsers],
  [/^settings$/, viewSettings],
];
userMenu(document.getElementById('user'));

// Handy: Menü auf- und zuklappen (am Laptop stehen die Punkte immer in der Kopfzeile)
const topbar = document.querySelector('.topbar');
const menuBtn = document.getElementById('menu-btn');
function toggleMenu(open) {
  topbar.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
}
menuBtn.onclick = () => toggleMenu(!topbar.classList.contains('open'));
document.getElementById('menu').addEventListener('click', (e) => { if (e.target.closest('a')) toggleMenu(false); });
document.addEventListener('click', (e) => { if (!topbar.contains(e.target)) toggleMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleMenu(false); });

let lastPath = null;
async function render() {
  const path = location.hash.replace(/^#\/?/, '');
  // Gleiche Seite neu aufbauen (z. B. nach dem Speichern): aufgeklappte Spielelisten und Scrollposition behalten
  const samePage = path === lastPath;
  lastPath = path;
  const y = window.scrollY;
  const openDetails = samePage ? [...app.querySelectorAll('details[open]')].map((d) => d.dataset.key) : [];
  document.querySelectorAll('#nav a').forEach((a) => {
    const on = a.dataset.route === path.split('/')[0];
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      currentView = () => fn(...m.slice(1));
      try {
        swapContent(app, await fn(...m.slice(1)));
        const name = app.querySelector('h1')?.textContent;
        document.title = name ? `${name} – Dart Manager` : 'Dart Manager';
        if (samePage) {
          openDetails.forEach((k) => { const d = app.querySelector(`details[data-key="${k}"]`); if (d) d.open = true; });
          window.scrollTo(0, y);
        }
      } catch (e) {
        app.replaceChildren(h('div.empty', e.message));
      }
      return;
    }
  }
  app.replaceChildren(h('div.empty', 'Seite nicht gefunden.'));
}
window.addEventListener('hashchange', render);
render();

// Bei Änderungen (z. B. von den Tablets) automatisch aktualisieren
let refreshTimer = null;
function softRefresh() {
  // Einstellungen ändern sich nicht durch Spiele; Neuladen würde halb ausgefüllte Felder leeren
  if (location.hash === '#/settings') return;
  if (dialog.open || document.activeElement?.matches('input, select, textarea')) return;
  // Teilnehmer-Auswahl im Entwurf nicht neu laden – sonst gehen schnelle Klicks verloren
  if (app.querySelector('.seed-list')) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    // erneut prüfen: Die Teilnehmer-Auswahl kann inzwischen geöffnet worden sein
    if (!currentView || dialog.open || app.querySelector('.seed-list')) return;
    const y = window.scrollY;
    const openDetails = [...app.querySelectorAll('details[open]')].map((d) => d.dataset.key);
    try {
      swapContent(app, await currentView());
      openDetails.forEach((k) => { const d = app.querySelector(`details[data-key="${k}"]`); if (d) d.open = true; });
      window.scrollTo(0, y);
    } catch { /* ignorieren */ }
  }, 400);
}
liveStream({ game: softRefresh, competition: softRefresh, boards: softRefresh, reconnect: softRefresh });

function openDialog(content, wide = false) {
  dialog.classList.toggle('wide', !!wide);
  dialog.classList.toggle('xl', wide === 'xl');   // Spielbericht: fast bildschirmbreit
  dialog.replaceChildren(closeX(leaveDialog), content);
  dialog.showModal();
  before = entries();
}
function closeDialog() { dialog.close(); }

// Kreuz und Esc-Taste fragen nach, wenn im Fenster etwas eingetragen, aber nicht gespeichert ist („Abbrechen“ fragt nicht).
// Gilt für Formulare und für Bereiche mit data-guard (Ergebnis, Spieltagskader); alles andere speichert sofort.
let before = '';
const entries = () => JSON.stringify([...dialog.querySelectorAll(':is(form, [data-guard]) :is(input, select, textarea)')].map((e) => (e.type === 'checkbox' ? e.checked : e.value)));
const unsaved = () => dialog.open && entries() !== before;
function leaveDialog() {
  if (!unsaved() || confirm('Fenster schließen? Deine Eingaben sind noch nicht gespeichert.')) closeDialog();
}
dialog.addEventListener('cancel', (e) => { if (unsaved()) { e.preventDefault(); leaveDialog(); } });
window.addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
dialog.addEventListener('close', () => softRefresh());

function formData(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return data;
}

/** „Best of 5“; Wert = Legs zum Sieg, 0 = Best of 2 (Unentschieden möglich). */
const boLabel = (l) => (l === 0 ? 'Best of 2' : `Best of ${l * 2 - 1}`);
const boShort = (l) => (l === 0 ? 'Bo2' : `Bo${l * 2 - 1}`);
const BO_VALUES = (withBo2) => (withBo2 ? [1, 0, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6, 7]);

/** Auswahl „Best of 1 … Best of 13“ (mit withBo2 auch „Best of 2“); Wert = Legs zum Sieg. */
function bestOfSelect(name, value, disabled, withBo2) {
  return select(name, value, BO_VALUES(withBo2).map((l) => [l, boLabel(l)]), disabled);
}

function select(name, value, options, disabled) {
  return h('select', { name, disabled }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
}

const KIND = { tournament: 'Turnier', league: 'Liga' };
const MODE = { single: 'Einzel', double: 'Doppel', team: 'Mannschaft' };
const FORMAT = { ko: 'K.-o.-System', roundrobin: 'Jeder gegen jeden', groups_ko: 'Gruppenphase + K.-o.' };
const CSTATUS = { draft: 'Entwurf', running: 'läuft', finished: 'abgeschlossen' };
const cBadge = (s) => h('span.badge' + (s === 'running' ? '.pending' : s === 'finished' ? '.finished' : ''), CSTATUS[s]);

// =====================================================================
// Übersicht
// =====================================================================
async function viewDashboard() {
  const [comps, boards, live] = await Promise.all([api('GET', '/api/competitions'), api('GET', '/api/boards'), api('GET', '/api/live')]);
  const running = comps.filter((c) => c.status === 'running');
  const drafts = comps.filter((c) => c.status === 'draft');
  const noBoard = live.live.filter((g) => !g.board_id);
  return h('div.stack',
    h('h1', 'Übersicht'),
    running.length || drafts.length
      ? h('div.now-grid', [...running, ...drafts].map(compCard))
      : h('div.card.row.spread', h('span.muted', 'Gerade läuft kein Turnier.'), h('a', { href: '#/competitions' }, 'Turnier anlegen')),
    h('div.card',
      h('div.row.spread', h('h2', 'Boards'), h('a', { href: '#/boards' }, 'Zum Spielaufruf')),
      boards.length ? boardStatusGrid(boards, live) : h('p.muted', 'Noch keine Boards angelegt. ', h('a', { href: '#/boards' }, 'Boards anlegen')),
      noBoard.map((g) => h('div.no-board', h('div', h('strong', `${g.names[0]} gegen ${g.names[1]}`), ' läuft ohne Board. Wo wird gespielt?'), boardSelect(g, boards))),
    ),
    h('div.card',
      h('h2', 'Letzte Ergebnisse'),
      live.recent.length ? h('div.results', live.recent.slice(0, 5).map(resultRow)) : h('p.muted', 'Noch keine Ergebnisse.'),
    ),
  );
}

/** Laufender oder vorbereiteter Wettbewerb mit Fortschritt */
function compCard(c) {
  const left = c.fixture_count - c.finished_count;
  return h('a.card.now-card', { href: `#/competitions/${c.id}` },
    h('div.row.spread', h('strong.now-name', c.name), cBadge(c.status)),
    h('div.muted', `${MODE[c.mode]}, ${FORMAT[c.format]}, ${c.entrant_count} Teilnehmer`),
    c.status === 'running'
      ? [h('div.now-bar', h('span', { style: `width:${c.fixture_count ? (c.finished_count / c.fixture_count) * 100 : 0}%` })),
        h('div', `${c.finished_count} von ${c.fixture_count} Spielen fertig, noch ${left}`)]
      : h('div', 'Noch nicht gestartet'));
}

function resultRow(g) {
  const side = (i) => h('div.res-side' + (g.winner_side === i ? '.win' : ''), h('span', g.names[i]), h('b', i ? g.legs2 : g.legs1));
  return h('div.res', h('div.res-meta', [g.competition_name || 'Freies Spiel', g.label !== 'Freies Spiel' && g.label].filter(Boolean).join(', ')), side(0), side(1));
}

/** Boards: belegt = blau mit Spielstand, frei = weiß mit dem nächsten Spiel */
function boardStatusGrid(boards, live) {
  return h('div.board-grid', boards.map((b) => {
    const g = live.live.find((x) => x.board_id === b.id);
    const n = !g && live.next.find((x) => x.board_id === b.id);
    const meta = (x) => [x.competition_name || 'Freies Spiel', x.label !== 'Freies Spiel' && x.label].filter(Boolean).join(', ');
    return h('div.board-card' + (g ? '.busy' : ''),
      h('div.row.spread', h('strong', b.name), g ? statusBadge('live') : h('span.badge', 'frei')),
      g && h('div.bc-score', [0, 1].map((i) => h('div.bc-side', h('span', g.names[i]), h('span.bc-legs', i ? g.legs2 : g.legs1), h('b', g.state.players[i].remaining)))),
      n && h('div.bc-next', h('span.bc-label', 'Nächstes Spiel'), h('div', n.names[0]), h('div', h('span.muted', 'gegen '), n.names[1])),
      !g && !n && h('div.muted', 'kein offenes Spiel'),
      (g || n) && h('div.bc-meta', meta(g || n), h('div', `Schreiber: ${(g || n).marker_name || 'selbst'}`)));
  }));
}

// =====================================================================
// Spieler
// =====================================================================
async function viewPlayers() {
  const players = await api('GET', '/api/players');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Spieler'), h('button.primary', { onclick: () => playerDialog() }, '+ Spieler anlegen')),
    h('div.card',
      players.length ? h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Name'), h('th.col-wide', 'Spitzname'), h('th.col-wide', 'Mannschaft'), h('th.r.col-wide', 'Spiele'), h('th.r.col-wide', 'Siege'), h('th.r', 'Ø Einzel'), h('th'))),
        h('tbody', players.map((p) => h('tr',
          h('td', h('strong', p.name), h('div.cell-sub', [p.nickname && `„${p.nickname}“`, p.teams || p.club, p.played ? `${p.played} ${p.played === 1 ? 'Spiel' : 'Spiele'}, ${p.won} ${p.won === 1 ? 'Sieg' : 'Siege'}` : 'noch kein Spiel'].filter(Boolean).join(', '))),
          h('td.col-wide', p.nickname || '–'), h('td.col-wide', p.teams || p.club || '–'),
          h('td.r.num.col-wide', p.played), h('td.r.num.col-wide', p.won), h('td.r.num', fmtAvg(p.average)),
          h('td.r', h('div.row', { style: 'justify-content:flex-end;gap:.4rem' },
            h('button.small', { onclick: () => playerDialog(p) }, 'Bearbeiten'),
            h('button.small.danger.col-wide', { onclick: () => deletePlayer(p) }, 'Löschen'))),
        ))),
      )) : h('div.empty', 'Noch keine Spieler angelegt.'),
    ),
  );
}

function playerDialog(p = {}) {
  const form = h('form',
    h('h2', p.id ? 'Spieler bearbeiten' : 'Neuer Spieler'),
    h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: p.name || '', required: true, autofocus: true })),
    h('div.fields',
      h('div.field', h('label', 'Spitzname'), h('input', { name: 'nickname', value: p.nickname || '' })),
      h('div.field', h('label', 'Verein'), h('input', { name: 'club', value: p.club || '' })),
    ),
    h('div.row', { style: 'justify-content:flex-end' },
      p.id && h('button.danger.only-phone', { type: 'button', style: 'margin-right:auto', onclick: () => { closeDialog(); deletePlayer(p); } }, 'Löschen'),
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  onSubmit(form, async () => {
    try {
      const saved = await api(p.id ? 'PUT' : 'POST', p.id ? `/api/players/${p.id}` : '/api/players', formData(form));
      closeDialog();
      if (saved.restored) toast(`${saved.name} war gelöscht und ist wieder da, mit allen alten Ergebnissen.`, true);
      render();
    } catch (err) { toast(err.message); }
  });
  openDialog(form);
}

async function deletePlayer(p) {
  if (!confirm(`${p.name} wirklich löschen?\n\nDer Name verschwindet überall, auch aus Statistiken und Highlights. In alten Tabellen und Spielen steht dann „Gelöschter Spieler“, die Ergebnisse der Gegner bleiben.`)) return;
  try { await api('DELETE', `/api/players/${p.id}`); render(); } catch (e) { toast(e.message); }
}

// =====================================================================
// Mannschaften
// =====================================================================
async function viewTeams() {
  const teams = await api('GET', '/api/teams');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Mannschaften'), h('button.primary', { onclick: () => teamDialog() }, '+ Mannschaft anlegen')),
    teams.length ? h('div.grid', teams.map((t) => h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, t.name), h('span.muted', t.short_name || '')),
      h('p.muted', { style: 'margin:.4rem 0' }, `${t.players.length} Spieler`),
      h('div', { style: 'font-size:.9rem;min-height:2.6em' }, t.players.map((p) => p.name).join(', ') || h('span.muted', 'Noch keine Spieler')),
      h('div.row', { style: 'gap:.4rem;margin-top:.8rem' },
        h('button.small', { onclick: () => teamDialog(t) }, 'Bearbeiten'),
        h('button.small.danger', { onclick: () => deleteTeam(t) }, 'Löschen')),
    ))) : h('div.card.empty', 'Noch keine Mannschaften. Mannschaften werden für Mannschafts-Ligen und -Turniere benötigt.'),
  );
}

async function teamDialog(t = {}) {
  const players = await api('GET', '/api/players');
  const chosen = new Set((t.players || []).map((p) => p.id));
  const form = h('form',
    h('h2', t.id ? 'Mannschaft bearbeiten' : 'Neue Mannschaft'),
    h('div.fields',
      h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: t.name || '', required: true, autofocus: true })),
      h('div.field', h('label', 'Kürzel'), h('input', { name: 'short_name', value: t.short_name || '', maxlength: 8 })),
    ),
    h('label', 'Kader'),
    players.length ? h('div.pick', players.map((p) => h('label',
      h('input', { type: 'checkbox', checked: chosen.has(p.id), onchange: (e) => (e.target.checked ? chosen.add(p.id) : chosen.delete(p.id)) }), p.name)))
      : h('p.muted', 'Bitte zuerst Spieler anlegen.'),
    h('div.row', { style: 'justify-content:flex-end;margin-top:1rem' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  onSubmit(form, async () => {
    try {
      const saved = await api(t.id ? 'PUT' : 'POST', t.id ? `/api/teams/${t.id}` : '/api/teams', { ...formData(form), playerIds: [...chosen] });
      closeDialog();
      if (saved.restored) toast(`${saved.name} war gelöscht und ist wieder da, mit allen alten Ergebnissen.`, true);
      render();
    } catch (err) { toast(err.message); }
  });
  openDialog(form, true);
}

async function deleteTeam(t) {
  if (!confirm(`Mannschaft ${t.name} wirklich löschen?\n\nDie Spieler bleiben angelegt. In alten Tabellen und Ergebnissen steht die Mannschaft weiter.`)) return;
  try { await api('DELETE', `/api/teams/${t.id}`); render(); } catch (e) { toast(e.message); }
}

// =====================================================================
// Boards & Spielaufruf
// =====================================================================
async function viewBoards() {
  const [boards, games, players, live] = await Promise.all([api('GET', '/api/boards'), api('GET', '/api/games?status=pending,waiting,live'), api('GET', '/api/players'), api('GET', '/api/live')]);
  const open = games.filter((g) => g.status !== 'live');
  const busy = new Set(games.filter((g) => g.status === 'live').flatMap((g) => g.sides.flat().map((p) => p.id)));
  return h('div.stack',
    h('div.row.spread', h('h1', 'Boards'), h('button.primary', { onclick: () => boardDialog() }, '+ Board anlegen')),
    h('p.muted', 'Jedes Tablet wird beim ersten Öffnen des Scorers einem Board zugeordnet. ',
      'Hier kannst du Spiele gezielt auf Boards legen – oder die Tablets holen sich das nächste freie Spiel selbst.'),
    boards.length ? h('div.card', boardStatusGrid(boards, live),
      h('div.row', { style: 'gap:.4rem;margin-top:.8rem;flex-wrap:wrap' }, boards.map((b) => h('span.row', { style: 'gap:.2rem' },
        h('button.small', { onclick: () => boardDialog(b) }, `${b.name} bearbeiten`),
        h('button.small.danger.icon', { onclick: () => deleteBoard(b), 'aria-label': `${b.name} löschen`, title: `${b.name} löschen` }, '×')))))
      : h('div.card.empty', 'Noch keine Boards angelegt.'),
    h('div.card',
      h('h2', 'Spielaufruf'),
      open.length ? h('div.table-wrap', h('table.games-table',
        h('thead', h('tr', h('th', 'Spiel'), h('th', 'Wettbewerb'), h('th', 'Schreiber'), h('th', 'Board'))),
        h('tbody', open.map((g) => {
          const b = g.sides.flat().some((p) => busy.has(p.id));
          return h('tr',
            h('td', h('strong', `${g.names[0]} vs ${g.names[1]}`), b && h('span.badge', { style: 'margin-left:.4rem' }, 'Spieler im Spiel'),
              g.needs_lineup && h('span.badge.pending', { style: 'margin-left:.4rem' }, 'Aufstellung fehlt')),
            h('td.muted', [g.competition_name || 'Freies Spiel', g.is_team && `${g.team1_name} – ${g.team2_name}`, g.label !== 'Freies Spiel' && g.label].filter(Boolean).join(', ')),
            h('td', { 'data-label': 'Schreiber' }, g.is_team ? g.marker_name : g.fixture_id ? markerSelect(g, players) : h('span.muted', '–')),
            h('td', { 'data-label': 'Board' }, boardSelect(g, boards)));
        })),
      )) : h('p.muted', 'Keine offenen Spiele.'),
      idleFriendlies(open),
    ),
  );
}

/** Knopf „Offene freie Spiele löschen“: freie Spiele, in denen noch nicht geworfen wurde. */
function idleFriendlies(open) {
  const idle = open.filter((g) => !g.fixture_id).length;
  if (!idle) return null;
  const run = async () => {
    if (!confirm(`${idle} offene${idle === 1 ? 's' : ''} freie${idle === 1 ? 's' : ''} Spiel${idle === 1 ? '' : 'e'} ohne Wurf löschen? Angefangene und beendete Spiele bleiben.`)) return;
    try { const r = await api('POST', '/api/games/cleanup-friendly'); toast(`${r.deleted} freie Spiele gelöscht`, true); render(); } catch (e) { toast(e.message); }
  };
  return h('div.row', { style: 'justify-content:space-between;align-items:center;gap:.6rem;margin-top:.8rem;flex-wrap:wrap' },
    h('span.muted', `${idle} freie${idle === 1 ? 's' : ''} Spiel${idle === 1 ? '' : 'e'} ohne Wurf`),
    h('button.small.danger', { type: 'button', onclick: run }, 'Offene freie Spiele löschen'));
}

function boardSelect(g, boards) {
  return h('select.board-sel', {
    'aria-label': `Board für ${g.names.join(' gegen ')}`,
    onchange: async (e) => {
      e.target.blur(); // sonst aktualisiert sich die Seite nicht (softRefresh wartet, solange ein Feld markiert ist)
      try { await api('PUT', `/api/games/${g.id}/board`, { board_id: e.target.value || null, force: true }); toast('Board zugewiesen', true); } catch (err) { toast(err.message); e.target.value = g.board_id || ''; }
    },
  }, h('option', { value: '' }, '– kein Board –'), boards.map((b) => h('option', { value: b.id, selected: b.id === g.board_id }, b.name)));
}

/** Schreiber ändern (Admin). „automatisch“ = wieder nach den Regeln einteilen. */
function markerSelect(g, players) {
  const own = new Set(g.sides.flat().map((p) => p.id));
  return h('select.board-sel', {
    'aria-label': `Schreiber für ${g.names.join(' gegen ')}`,
    title: g.marker_locked ? 'von Hand gesetzt' : 'automatisch eingeteilt',
    onchange: async (e) => {
      try { await api('PUT', `/api/games/${g.id}/marker`, { player_id: e.target.value || null }); toast('Schreiber gespeichert', true); } catch (err) { toast(err.message); }
    },
  },
  h('option', { value: '' }, g.marker_locked ? 'automatisch' : `auto: ${g.marker_name || '–'}`),
  players.filter((p) => !own.has(p.id)).map((p) => h('option', { value: p.id, selected: g.marker_locked && p.id === g.marker_id }, p.name)));
}

function boardDialog(b = {}) {
  const form = h('form',
    h('h2', b.id ? 'Board bearbeiten' : 'Neues Board'),
    h('div.fields',
      h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: b.name || '', placeholder: 'z. B. Board 1', required: true, autofocus: true })),
      h('div.field', h('label', 'Sortierung'), h('input', { type: 'number', name: 'sort', value: b.sort ?? 0 })),
    ),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  onSubmit(form, async () => {
    try {
      await api(b.id ? 'PUT' : 'POST', b.id ? `/api/boards/${b.id}` : '/api/boards', formData(form));
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  });
  openDialog(form);
}

async function deleteBoard(b) {
  if (!confirm(`${b.name} löschen? Zugewiesene Spiele verlieren ihr Board.`)) return;
  try { await api('DELETE', `/api/boards/${b.id}`); render(); } catch (e) { toast(e.message); }
}

// ---------------- Benutzer ----------------
async function viewUsers() {
  const [users, me] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/auth/me')]);
  return h('div.stack',
    h('div.row.spread', h('h1', 'Benutzer'), h('button.primary', { onclick: () => userDialog() }, '+ Benutzer anlegen')),
    h('div.card',
      h('p.muted', { style: 'margin-top:0' },
        h('strong', 'Admin'), ': Verwaltung, Turniere, Ligen, Spieler, Benutzer und Scorer. ',
        h('strong', 'Schreiber'), ': nur Scorer (Spiele eintragen, freie Spiele starten). ',
        'Die Live-Ansicht ist ohne Anmeldung sichtbar.'),
      h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Benutzername'), h('th', 'Rolle'), h('th.col-wide', 'Angelegt'), h('th'))),
        h('tbody', users.map((u) => h('tr',
          h('td', h('strong', u.username), u.id === me.user.id && h('span.muted', ' (du)')),
          h('td', h('span.badge' + (u.role === 'admin' ? '.finished' : ''), ROLE_LABEL[u.role])),
          h('td.col-wide', fmtDate(u.created_at)),
          h('td.r', h('div.row', { style: 'justify-content:flex-end;gap:.4rem' },
            h('button.small', { onclick: () => userDialog(u) }, 'Bearbeiten'),
            u.id !== me.user.id && h('button.small.danger', { onclick: () => deleteUser(u) }, 'Löschen'))),
        ))),
      )),
    ),
  );
}

function userDialog(u = {}) {
  const form = h('form',
    h('h2', u.id ? 'Benutzer bearbeiten' : 'Neuer Benutzer'),
    h('div.field', h('label', 'Benutzername *'), h('input', { name: 'username', value: u.username || '', required: true, autocomplete: 'off', autocapitalize: 'none' })),
    h('div.field', h('label', 'Rolle'), select('role', u.role || 'scorer', [['scorer', 'Schreiber (nur Scorer)'], ['admin', 'Admin (alles)']])),
    h('div.field', h('label', u.id ? 'Neues Passwort (leer lassen = unverändert)' : 'Passwort * (mind. 6 Zeichen)'),
      h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: !u.id, minlength: 6 })),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  onSubmit(form, async () => {
    try {
      await api(u.id ? 'PUT' : 'POST', u.id ? `/api/users/${u.id}` : '/api/users', formData(form));
      closeDialog();
      toast('Gespeichert', true);
      render();
    } catch (err) { toast(err.message); }
  });
  openDialog(form);
}

async function deleteUser(u) {
  if (!confirm(`Benutzer ${u.username} löschen?`)) return;
  try { await api('DELETE', `/api/users/${u.id}`); render(); } catch (e) { toast(e.message); }
}
