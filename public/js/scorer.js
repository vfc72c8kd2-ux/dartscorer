/*
 * Tablet-Scorer. Jedes Tablet gehört zu einem Board (Einstellung auf dem Gerät).
 * Es zeigt die Spiele seines Boards, schlägt freie Spiele vor und überträgt
 * alle Eingaben über den Offline-Puffer (outbox.js).
 */
'use strict';

const root = document.getElementById('app');
const dialog = document.getElementById('dialog');
const QUICK = [26, 41, 45, 60, 81, 85, 100, 140, 180, 0];
const LIST_CACHE = 'dm_scorer_list_v2';
const BOARD_KEY = 'dm_board';

let gameId = null;    // geöffnetes Spiel
let match = null;     // lokaler Stand (Server + offene Eingaben), siehe Outbox.view
let input = '';       // aktuelle Eingabe
let wakeLock = null;
let aborting = null; // Spiel-ID, die dieses Gerät gerade abbricht
// Eingabeart, auf dem Tablet gespeichert: 'total' = ganze Aufnahme, 'darts' = Pfeil für Pfeil
const MODE_KEY = 'dm_input_mode';
// Internetadresse für den QR-Code (Verwaltung → Einstellungen → „Von außen erreichbar“); leer = Adresse im Vereinsheim
let publicUrl = (() => { try { return localStorage.getItem('dm_public_url') || ''; } catch { return ''; } })();
fetch('/api/public/tv').then((r) => (r.ok ? r.json() : null)).then((s) => {
  if (!s) return;
  publicUrl = s.public_url || '';
  try { localStorage.setItem('dm_public_url', publicUrl); } catch { /* egal */ }
}).catch(() => {});
let inputMode = (() => { try { return localStorage.getItem(MODE_KEY) === 'darts' ? 'darts' : 'total'; } catch { return 'total'; } })();
let dartBuf = [];     // bereits eingegebene Pfeile der laufenden Aufnahme
let dartMult = 1;     // gewählter Ring für den nächsten Pfeil (1, 2 = Double, 3 = Triple)
let sseOnline = false;
let sseFailed = false; // erst nach einem Aussetzer „Keine Verbindung“ zeigen, nicht schon beim Laden
// Nach Spielende automatisch weiter (hier oben, weil route() schon beim Laden darauf zugreift)
const AUTO_NEXT_S = 30;
let autoNext = null;  // { left, timer }
let firstList = true; // beim ersten Laden laufendes Spiel des Boards direkt öffnen
let board = loadBoard();
// Spiele, deren Start das Tablet wegen eines WLAN-Aussetzers nicht melden konnte: { Spiel-ID: Board-ID }, siehe sendStarts
const STARTS_KEY = 'dm_starts_todo';
let startsTodo = (() => { try { return JSON.parse(localStorage.getItem(STARTS_KEY)) || {}; } catch { return {}; } })();
let sendingStarts = false;
setInterval(() => sendStarts(), 4000);

function loadBoard() {
  try { return JSON.parse(localStorage.getItem(BOARD_KEY)); } catch { return null; }
}
function saveBoard(b) {
  board = b;
  try { localStorage.setItem(BOARD_KEY, JSON.stringify(b)); } catch { /* egal */ }
}

window.addEventListener('hashchange', route);
route();

// Änderungen aus dem Puffer (Übertragung, Konflikt, Verbindungsstatus)
Outbox.subscribe((id, info) => {
  if (info && info.conflict) {
    toast(`${info.conflict} ${info.dropped} nicht übertragene Eingabe(n) verworfen – Stand vom Server übernommen.`);
  }
  if (id === gameId && id !== null) refreshView(); else updateSync();
});

// Live-Synchronisation: Änderungen anderer Geräte / der Turnierleitung
const es = liveStream({
  game: (g) => {
    if (gameId && g.id === gameId) {
      const e = Outbox.entry(gameId);
      const known = e && e.server.visits.length ? e.server.visits[e.server.visits.length - 1].id : 0;
      const lastId = g.state.lastVisit ? g.state.lastVisit.id : 0;
      // Aufnahme auf einem anderen Gerät korrigiert: gleiche letzte Aufnahme, aber anderer Rest
      const rests = (x) => (x.state ? x.state.players.map((p) => p.remaining).join() : '');
      // neu laden bei neuer Aufnahme, anderem Board oder anderem Status (z. B. Ergebnis von der Turnierleitung eingetragen)
      if (e && !e.ops.length && (lastId !== known || g.board_id !== e.server.board_id || g.status !== e.server.status || rests(g) !== rests(e.server))) reloadGame();
    } else if (!gameId) softRenderList();
  },
  boards: () => { if (!gameId) softRenderList(); },
  // Verbindung war weg: Änderungen aus dieser Zeit nachholen (Ergebnis der Turnierleitung, neues nächstes Spiel)
  reconnect: () => { if (gameId) reloadGame(); else softRenderList(); },
  // Spiel wurde gelöscht (z. B. auf einem anderen Gerät abgebrochen)
  removed: ({ id }) => {
    if (gameId && id === gameId && aborting !== id) { Outbox.discard(id); toast('Diese Partie wurde abgebrochen.'); location.hash = ''; }
    else if (!gameId) softRenderList();
  },
});
es.onerror = () => { sseOnline = false; sseFailed = true; updateSync(); };
es.onopen = () => { sseOnline = true; sseFailed = false; updateSync(); Outbox.retryNow(); sendStarts(); };

function route() {
  const id = Number((location.hash.match(/(?:game|match)=(\d+)/) || [])[1]);
  if (gameId && gameId !== id) leftGame(gameId);
  stopAutoNext();
  if (id) openGame(id); else { gameId = null; match = null; releaseWake(); renderList(); }
}

/**
 * Spiel am Tablet gestartet: gilt sofort als laufend (Live/Fernseher), nicht erst ab dem ersten Wurf.
 * false = Server lehnt ab, weil an diesem Board noch ein anderes Spiel läuft oder ein Spieler noch woanders spielt.
 */
async function startOnServer(id) {
  try { await api('POST', `/api/games/${id}/open`); } catch (e) {
    if (e.status === 409) { toast(e.message); return false; }
    // offline: läuft trotzdem, der Start wird nachgemeldet
    if (!e.status) rememberStart(id);
  }
  return true;
}

function rememberStart(id, boardId = board?.id) {
  if (boardId) startsTodo[id] = boardId; else delete startsTodo[id];
  try { localStorage.setItem(STARTS_KEY, JSON.stringify(startsTodo)); } catch { /* egal */ }
}

/**
 * Board und Start nachmelden, sobald der Server wieder erreichbar ist. Ohne das stand in der Live-Ansicht „–“ statt des
 * Boards, und der Server schlug für das vermeintlich freie Board schon das nächste Spiel vor (Trainingsabend 23.12.2026).
 * Hat die Turnierleitung inzwischen selbst ein Board gewählt oder ist das Spiel vorbei, bleibt es dabei.
 */
async function sendStarts() {
  if (sendingStarts || !Object.keys(startsTodo).length || Outbox.status.authRequired) return;
  sendingStarts = true;
  try {
    for (const [id, boardId] of Object.entries(startsTodo)) {
      try {
        let g = await api('GET', `/api/games/${id}`);
        if (g.status !== 'finished' && !g.board_id && startsTodo[id]) g = await api('PUT', `/api/games/${id}/board`, { board_id: boardId });
        if (g.status !== 'finished' && g.board_id === boardId && startsTodo[id]) await api('POST', `/api/games/${id}/open`);
      } catch (e) {
        if (!e.status || e.status >= 500 || e.status === 401) return; // noch keine Verbindung: später noch einmal
        if (e.status === 409) toast(e.message);
      }
      rememberStart(id, null);
    }
  } finally { sendingStarts = false; }
}

/** Spiel ohne einen einzigen Wurf verlassen: wieder „nächstes Spiel“ statt laufend. */
function leftGame(id) {
  const v = Outbox.view(id);
  if (!v || v.visits.length || v.pending || v.state.finished) return;
  rememberStart(id, null);
  api('POST', `/api/games/${id}/close`).catch(() => { /* offline oder schon abgebrochen */ });
}

// '#list' = Liste aller Spiele; '' = nächste Begegnung (falls das Board frei ist)
const listRequested = () => location.hash === '#list';
let nextChoice = { gameId: null, starter: 0 }; // gewählter Anwurf für die angezeigte Begegnung

function refreshView() {
  if (!gameId) return;
  match = Outbox.view(gameId);
  if (!match) return;
  if (match.state.finished) renderFinished(); else renderMatch();
}

let listTimer = null;
function softRenderList() {
  // Nicht neu zeichnen, während jemand das Formular ausfüllt oder ein Dialog offen ist
  if (dialog.open || [...root.querySelectorAll('select')].some((s) => s.value && s.name !== 'kind' && s.name !== 'start_score')) return;
  clearTimeout(listTimer);
  listTimer = setTimeout(() => { if (!gameId) renderList(); }, 250);
}

// =====================================================================
// Spielauswahl
// =====================================================================
async function renderList() {
  let data = { games: [], players: [], teams: [], boards: [] };
  let offline = false;
  try {
    const [games, players, teams, boards] = await Promise.all([
      api('GET', '/api/games?status=live,pending,waiting'), api('GET', '/api/players'), api('GET', '/api/teams'), api('GET', '/api/boards')]);
    data = { games, players, teams, boards };
    try { localStorage.setItem(LIST_CACHE, JSON.stringify(data)); } catch { /* egal */ }
  } catch (e) {
    if (e.status === 401) return;
    offline = true;
    try { data = JSON.parse(localStorage.getItem(LIST_CACHE)) || data; } catch { /* leer */ }
  }
  if (gameId) return; // inzwischen wurde ein Spiel geöffnet

  // Board dieses Tablets noch nicht festgelegt?
  if (!board && data.boards.length) return renderBoardPicker(data.boards);
  if (board && board.id && !offline && !data.boards.some((b) => b.id === board.id)) { saveBoard(null); return renderList(); }

  const myId = board?.id || null;
  if (firstList && myId) {
    firstList = false;
    const running = data.games.find((g) => g.board_id === myId && g.status === 'live');
    if (running) { location.hash = `game=${running.id}`; return; }
  }
  firstList = false;

  // Spieler, die gerade auf einem Board spielen
  const busy = new Map();
  for (const g of data.games.filter((x) => x.status === 'live')) for (const s of g.sides) for (const p of s) busy.set(p.id, g.board_name || 'einem Board');
  const busyOn = (g) => { for (const s of g.sides) for (const p of s) if (busy.has(p.id)) return busy.get(p.id); return null; };

  // Board frei → nächste Begegnung groß anzeigen
  if (myId && !listRequested() && !data.games.some((g) => g.board_id === myId && g.status === 'live')) {
    const queued = data.games.filter((g) => g.board_id === myId && g.status !== 'live');
    const candidates = data.games.filter((g) => !g.board_id && g.status !== 'live');
    // Vorschlag des Servers (identisch mit der Live-Ansicht); offline eigene Berechnung. Hat der Server für dieses Board
    // nichts, wartet es – nie selbst ein Spiel aussuchen: Dessen Spieler stehen schon an einem anderen Board
    // (Training 30.12.2026, 6 Spieler auf 3 Boards: derselbe Spieler an zwei Tablets).
    const srvNext = data.boards.find((b) => b.id === myId)?.next_game_id;
    const next = (offline ? queued[0] || suggestFor(myId, data, candidates, busyOn) : data.games.find((g) => g.id === srvNext)) || null;
    return renderNext(next, data, next && busyOn(next), offline, queued.length + candidates.length > 0);
  }

  const mine = myId ? data.games.filter((g) => g.board_id === myId) : [];
  const free = data.games.filter((g) => !g.board_id && g.status !== 'live');
  const elsewhere = data.games.filter((g) => (g.board_id && g.board_id !== myId) || (!g.board_id && g.status === 'live'));
  // Freie Spiele, deren Spieler gerade nicht spielen, zuerst
  free.sort((a, b) => (busyOn(a) ? 1 : 0) - (busyOn(b) ? 1 : 0));

  const tile = (g, { action, dim } = {}) => {
    const busyBoard = g.status !== 'live' && busyOn(g);
    return h('button.tile' + (dim ? '.dim' : ''), { onclick: () => pick(g, data) },
      h('div.match-meta', statusBadge(g.status), h('span', [g.competition_name || 'Freies Spiel', g.label !== 'Freies Spiel' && g.label].filter(Boolean).join(', ')),
        g.board_name && h('span.badge', g.board_name)),
      g.is_team && h('div.muted', { style: 'font-size:.85rem' }, fixtureTitle(g)),
      h('div.vs', `${g.names[0]}  vs  ${g.names[1]}`),
      h('div.tile-foot',
        h('span.muted', `${g.start_score}, ${bestOf(g)}${g.status === 'live' ? `, Legs ${g.legs1}:${g.legs2}` : ''}`),
        g.needs_lineup && h('span.badge.pending', 'Aufstellung fehlt'),
        g.marker_name && h('span.marker', 'Schreiber: ', h('b', g.marker_name)),
        busyBoard && h('span.badge', `Spieler noch auf ${busyBoard}`),
        action && h('span.tile-action', action)));
  };

  const title = board?.id ? `Scorer für ${board.name}` : 'Scorer';
  root.replaceChildren(
    topBar(title,
      myId && listRequested() && h('button.small', { onclick: () => { location.hash = ''; } }, 'Zum nächsten Spiel'),
      data.boards.length > 0 && h('button.small', { onclick: () => renderBoardPicker(data.boards) }, 'Board wechseln'),
      h('span.row', { id: 'user', style: 'gap:.5rem' })),
    h('div.s-list',
      h('div', { style: 'max-width:860px;margin:0 auto' },
        offline && h('div.card', { style: 'border-color:var(--warn)' }, 'Keine Verbindung zum Server – zeige zwischengespeicherte Spiele. Eingaben werden lokal gespeichert und später übertragen.'),
        myId && h('h3', `Auf ${board.name}`),
        myId && (mine.length ? mine.map((g) => tile(g, { action: g.status === 'live' ? 'Fortsetzen' : 'Starten' }))
          : h('p.muted', 'Diesem Board ist gerade kein Spiel zugewiesen. Wähle unten ein freies Spiel.')),
        h('h3', { style: 'margin-top:1.2rem' }, myId ? 'Freie Spiele' : 'Offene Spiele'),
        free.length ? free.slice(0, 25).map((g) => tile(g, { action: myId ? `Auf ${board.name} spielen` : 'Starten' }))
          : h('p.muted', 'Keine freien Spiele.'),
        elsewhere.length > 0 && h('details', { style: 'margin-top:1rem' },
          h('summary', { style: 'cursor:pointer;color:var(--muted);font-weight:600;margin-bottom:.6rem' }, `Auf anderen Boards (${elsewhere.length})`),
          elsewhere.map((g) => tile(g, { dim: true }))),
        h('h3', { style: 'margin-top:1.5rem' }, 'Freies Spiel'),
        friendlyForm(data.players, offline),
      )),
  );
  userMenu(document.getElementById('user'));
  updateSync();
}

function renderBoardPicker(boards) {
  const choose = (b) => { saveBoard(b); firstList = true; renderList(); };
  root.replaceChildren(
    topBar('Welches Board ist dieses Tablet?'),
    h('div.s-list',
      h('div', { style: 'max-width:640px;margin:0 auto' },
        h('p.muted', 'Die Auswahl wird auf diesem Tablet gespeichert. Das Tablet zeigt dann die Spiele seines Boards.'),
        h('div.board-pick', boards.map((b) => h('button.tile', { onclick: () => choose({ id: b.id, name: b.name }) },
          h('div.vs', b.name),
          h('div.muted', b.live ? `läuft: ${b.live.names.join(' vs ')}` : 'frei')))),
        h('button', { style: 'margin-top:1rem', onclick: () => choose({ id: null, name: '' }) }, 'Ohne festes Board verwenden'),
      )),
  );
  updateSync();
}

/**
 * Vorschlag für ein freies Board: Die freien Boards (ohne laufendes oder zugewiesenes Spiel)
 * bekommen der Reihe nach verschiedene Begegnungen, die keine gemeinsamen Spieler haben.
 */
function suggestFor(myId, data, candidates, busyOn) {
  const ready = candidates.filter((g) => !busyOn(g));
  const freeBoards = data.boards.filter((b) => !b.live && !b.queue.length);
  const taken = new Set();
  const players = (g) => g.sides.flat().map((p) => p.id);
  for (const b of freeBoards) {
    const g = ready.find((x) => !players(x).some((p) => taken.has(p)) && !taken.has('g' + x.id));
    if (!g) break;
    if (b.id === myId) return g;
    taken.add('g' + g.id);
    players(g).forEach((p) => taken.add(p));
  }
  return null;
}

/** Nächste Begegnung groß anzeigen: wer spielt jetzt an diesem Board? (Aufbau „Anzeigetafel“, Nutzerwahl 11.12.2026) */
function renderNext(g, data, busyBoard, offline, waiting = false) {
  if (g && nextChoice.gameId !== g.id) nextChoice = { gameId: g.id, starter: g.starter || 0 };
  const top = topBar(board.name, h('button.small', { onclick: () => startMenu(data) }, 'Menü'));
  if (!g && waiting) {
    // Es gibt noch Spiele, aber gerade keins für dieses Board (Spieler stehen an anderen Boards)
    root.replaceChildren(top, h('div.next',
      h('div.next-label', `${board.name} hat gerade Pause`),
      h('div.next-empty', 'Das nächste Spiel erscheint hier von selbst, sobald die passenden Spieler frei sind.'),
      h('div.next-actions', h('button', { onclick: () => { location.hash = 'list'; } }, 'Andere Partie wählen'))));
    return updateSync();
  }
  if (!g) {
    root.replaceChildren(top, h('div.next',
      h('div.next-label', `${board.name} ist frei`),
      h('div.next-empty', 'Gerade gibt es keine offene Begegnung.'),
      h('div.next-actions', h('button.primary.next-start', { onclick: () => { location.hash = 'list'; } }, 'Freies Spiel / Liste'))));
    return updateSync();
  }
  const fact = (label, value, cls = '') => h('div.nx-fact' + cls, h('span', label), h('b', value));
  // Turnierspiel ohne Schreiber: gerade ist niemand frei (alle Boards belegt) – die Spieler schreiben selbst
  const marker = g.marker_name || (g.fixture_id ? 'Ihr schreibt selbst' : '');
  const warn = [
    g.needs_lineup && h('span.badge.pending', 'Aufstellung wird beim Start eingetragen'),
    busyBoard && h('span.badge', `Spieler noch auf ${busyBoard}`),
    offline && h('span.badge', 'Offline – Start nur mit Verbindung')].filter(Boolean);
  root.replaceChildren(top, h('div.next-layout', h('div.nx',
    h('div.nx-head',
      h('b', 'Nächstes Spiel'),
      h('span', [g.competition_name || 'Freies Spiel', g.label !== 'Freies Spiel' && g.label, g.is_team && fixtureTitle(g)].filter(Boolean).join(', '))),
    h('div.nx-names', h('div.nx-name', g.names[0]), h('div.nx-vs', 'gegen'), h('div.nx-name', g.names[1])),
    h('div.nx-facts',
      fact('Spiel', String(g.start_score)),
      fact('Länge', g.draw_ok ? 'Best of 2' : `Best of ${g.legs_to_win * 2 - 1}`),
      g.bull_after && fact('Ausbullen', `ab ${g.bull_after} Darts`),
      marker && fact('Schreiber', marker, '.marker')),
    warn.length > 0 && h('div.next-warn', warn),
    h('div.nx-act',
      h('button.primary.nx-start', { disabled: offline, onclick: () => pick(g, data, { starter: nextChoice.starter }) }, 'Spiel starten'),
      h('button.next-other', { onclick: () => { location.hash = 'list'; } }, 'Andere Partie wählen')),
  ), g.competition_id ? turnierQr(g) : ''));
  updateSync();
}

/** Menü auf der Startseite: Board wechseln, Spieleliste, Vollbild, Abmelden (Kopfzeile bleibt ruhig). */
function startMenu(data) {
  const close = () => dialog.close();
  const who = h('p.muted', { style: 'margin:0' });
  dialog.replaceChildren(
    closeX(close),
    h('h2', 'Menü'),
    who,
    h('div.s-menu',
      data.boards.length > 0 && h('button', { onclick: () => { close(); renderBoardPicker(data.boards); } }, 'Board wechseln'),
      h('button', { onclick: () => { close(); location.hash = 'list'; } }, 'Spieleliste'),
      h('button', { onclick: () => { close(); toggleFullscreen(); } }, autoFullscreen ? 'Vollbild ausschalten' : 'Vollbild einschalten'),
      h('button', { onclick: () => { close(); logout(); } }, 'Abmelden')),
  );
  api('GET', '/api/auth/me').then(({ user }) => { if (user) who.textContent = `Angemeldet als ${user.username} (${ROLE_LABEL[user.role]})`; }).catch(() => {});
  dialog.onclose = null;
  dialog.showModal();
}

/**
 * Großer QR-Code zur Turnierseite (/turnier#/c/<id>): Zuschauer und Spieler scannen ihn mit dem Handy
 * und sehen Tabellen, Spiele und Statistik – ohne den Link zu kennen. Adresse = die, über die das Tablet den Pi erreicht.
 */
function turnierQr(g) {
  const url = `${publicUrl || location.origin}/turnier#/c/${g.competition_id}`;
  const box = h('div.qr-code', { role: 'img', 'aria-label': `QR-Code: ${url}` });
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { return ''; }
  return h('aside.next-qr',
    box,
    h('div.qr-title', 'Tabellen und Ergebnisse'),
    h('div.qr-hint', 'Mit dem Handy scannen'));
}

/** Spiel antippen: ggf. Aufstellung, auf dieses Board holen, Anwurf setzen, öffnen. */
async function pick(g, data, { starter } = {}) {
  const myId = board?.id || null;
  if (g.board_id && myId && g.board_id !== myId) {
    if (g.status === 'live') return toast(`Dieses Spiel läuft auf ${g.board_name}.`);
    if (!confirm(`Das Spiel ist ${g.board_name} zugewiesen. Trotzdem auf ${board.name} spielen?`)) return;
  }
  // An einem Board läuft immer nur ein Spiel – prüfen, bevor das neue Spiel hierher geholt wird
  const running = myId && data.games.find((x) => x.board_id === myId && x.status === 'live' && x.id !== g.id);
  if (running) return toast(`Auf ${board.name} läuft noch ${running.names[0]} gegen ${running.names[1]}. Bitte erst zu Ende spielen oder abbrechen.`);
  // Steht das Spiel oder ein Spieler schon an einem anderen Board? Dann bleibt es dort, die Spieler könnten schon bereitstehen:
  // Dieses Tablet sucht sich ein neues Spiel. Nur wer in der Liste bewusst auswählt, darf es nach Rückfrage hierher holen.
  if (myId && !(g.board_id && g.board_id !== myId)) {
    const { message } = await api('GET', `/api/games/${g.id}/announced?board=${myId}`).catch(() => ({}));
    if (message && starter != null) { toast(`${message} Hier kommt ein anderes.`); renderList(); return; }
    if (message && !confirm(`${message} Trotzdem auf ${board.name} spielen?`)) return;
  }
  if (g.needs_lineup) {
    const saved = await new Promise((resolve) => {
      dialog.replaceChildren(lineupForm(g, data.teams, (ng) => { dialog.close(); resolve(ng); }, () => { dialog.close(); resolve(null); }));
      dialog.onclose = () => resolve(null);
      dialog.showModal();
    });
    if (!saved) return;
  }
  if (myId && g.board_id !== myId) {
    try { await api('PUT', `/api/games/${g.id}/board`, { board_id: myId, take_over: !!g.board_id }); } catch (e) {
      if (e.status) { toast(e.message); renderList(); return; }
      rememberStart(g.id); // offline: trotzdem spielen, das Board wird nachgemeldet
    }
  }
  if (starter != null && starter !== (g.starter || 0)) {
    try { await api('PUT', `/api/games/${g.id}/starter`, { starter }); } catch (e) { if (e.status) toast(e.message); }
  }
  if (myId && !await startOnServer(g.id)) {
    // Abgelehnt (z. B. ein Spieler spielt noch an einem anderen Board): Board wieder wie vorher, nächste Begegnung zeigen
    if (g.board_id !== myId) await api('PUT', `/api/games/${g.id}/board`, { board_id: g.board_id || null, take_over: true }).catch(() => {});
    if (listRequested()) location.hash = ''; else renderList();
    return;
  }
  location.hash = `game=${g.id}`;
}

function friendlyForm(players, offline) {
  const opts = () => [h('option', { value: '' }, 'Spieler wählen…'), ...players.map((p) => h('option', { value: p.id }, p.name))];
  const sel = (name) => h('select', { name, required: true }, opts());
  const partners = [sel('a2'), sel('b2')];
  partners.forEach((p, i) => p.setAttribute('aria-label', `Seite ${i + 1}, Partner`));
  const kind = h('select', { name: 'kind', onchange: () => partners.forEach((p) => { p.hidden = kind.value !== 'double'; p.required = kind.value === 'double'; }) },
    h('option', { value: 'single' }, 'Einzel'), h('option', { value: 'double' }, 'Doppel'));
  partners.forEach((p) => { p.hidden = true; p.required = false; p.style.marginTop = '.4rem'; });
  const form = h('form.card',
    h('div.fields',
      h('div.field', h('label', 'Art'), kind),
      h('div.field', h('label', 'Spiel'), h('select', { name: 'start_score' }, ['170', '301', '501', '701'].map((v) => h('option', { value: v, selected: v === '501' }, v)))),
      h('div.field', h('label', 'Länge'), h('select', { name: 'legs_to_win' }, [1, 0, 2, 3, 4, 5, 6, 7].map((l) => h('option', { value: l, selected: l === 3 }, l === 0 ? 'Best of 2 (Unentschieden möglich)' : `Best of ${l * 2 - 1}`)))),
      h('div.field', h('label', 'Ausbullen ab'), h('select', { name: 'bull_after' }, [['', 'nie'], ['30', '30 Darts'], ['45', '45 Darts'], ['60', '60 Darts'], ['75', '75 Darts'], ['90', '90 Darts']].map(([v, l]) => h('option', { value: v }, l)))),
      h('div.field', h('label', ' '), h('label.check', h('input', { type: 'checkbox', name: 'double_out', checked: true }), 'Double Out')),
    ),
    h('div.fields',
      h('div.field', h('label', 'Seite 1'), sel('a1'), partners[0]),
      h('div.field', h('label', 'Seite 2'), sel('b1'), partners[1]),
    ),
    h('button.primary', { type: 'submit', disabled: offline, style: 'width:100%;padding:.9rem;font-size:1.1rem' },
      offline ? 'Neues Spiel nur mit Verbindung' : board?.id ? `Spiel auf ${board.name} starten` : 'Spiel starten'),
  );
  onSubmit(form, async () => {
    const d = Object.fromEntries(new FormData(form));
    const dbl = d.kind === 'double';
    try {
      const g = await api('POST', '/api/games', {
        kind: d.kind, a: dbl ? [d.a1, d.a2] : [d.a1], b: dbl ? [d.b1, d.b2] : [d.b1],
        start_score: d.start_score, legs_to_win: d.legs_to_win, bull_after: d.bull_after, double_out: form.elements.double_out.checked, board_id: board?.id || null,
      });
      if (board?.id && !await startOnServer(g.id)) {
        await api('POST', `/api/games/${g.id}/close`).catch(() => {}); // freies Spiel ohne Wurf wieder löschen
        return;
      }
      location.hash = `game=${g.id}`;
    } catch (err) { toast(err.message); }
  });
  return form;
}

function topBar(title, ...right) {
  return h('div.s-top', h('span', { id: 'sync' }), h('div.title', title), ...right);
}

/** Verbindungs-/Übertragungsanzeige in der Kopfzeile. */
function updateSync() {
  const el = document.getElementById('sync');
  if (!el) return;
  const n = Outbox.pendingCount();
  const st = Outbox.status;
  const online = st.online && sseOnline;
  let node;
  if (st.authRequired) {
    node = h('button.small.sync-bad', { onclick: goToLogin, title: 'Eingaben bleiben gespeichert' }, `Anmeldung abgelaufen, ${n} wartend – neu anmelden`);
  } else if (n && !st.online) {
    node = h('button.small.sync-bad', { onclick: () => Outbox.retryNow(), title: 'Erneut versuchen' }, `Offline, ${n} wartend`);
  } else if (n) {
    node = h('span.sync-wait', `Übertrage ${n} …`);
  } else {
    node = online ? h('span.conn', { title: 'Verbunden' }) : h('span.conn-off', h('span.conn.off'), sseFailed || !st.online ? 'Keine Verbindung' : '');
  }
  el.replaceChildren(node);
}

// =====================================================================
// Spiel
// =====================================================================
async function openGame(id) {
  gameId = id;
  input = '';
  dartBuf = []; dartMult = 1;
  requestWake();
  if (Outbox.entry(id)) refreshView(); // sofort lokalen Stand zeigen
  const since = Outbox.rev(id);
  try {
    Outbox.setServer(await api('GET', `/api/games/${id}`), { since });
  } catch (e) {
    if (e.status === 401) return;
    if (!Outbox.entry(id)) {
      toast(e.status ? e.message : 'Keine Verbindung – Spiel ist auf diesem Gerät nicht gespeichert.');
      location.hash = '';
      return;
    }
  }
  if (gameId !== id) return;
  if (Outbox.entry(id).server.needs_lineup) { toast('Bitte zuerst die Aufstellung eintragen.'); location.hash = ''; return; }
  refreshView();
}

async function reloadGame() {
  const id = gameId;
  const since = Outbox.rev(id);
  try { if (Outbox.setServer(await api('GET', `/api/games/${id}`), { since }) && gameId === id) refreshView(); } catch (e) {
    // Spiel gibt es nicht mehr (gelöscht, während die Verbindung weg war)
    if (e.status === 404 && gameId === id && aborting !== id) { Outbox.discard(id); toast('Diese Partie wurde abgebrochen.'); location.hash = ''; }
  }
}

/** Name(n) einer Seite, im Doppel mit hervorgehobenem Werfer. */
function sideLabel(i) {
  const ps = match.sides[i];
  if (ps.length < 2) return match.names[i];
  const t = match.state.players[i].thrower;
  return ps.flatMap((p, k) => [k ? h('span.sl', ' / ') : '', h(k === t ? 'span.thr' : 'span.oth', p.name)]);
}
function currentThrowerName() {
  const i = match.state.turn;
  const ps = match.sides[i];
  return ps.length < 2 ? match.names[i] : ps[match.state.players[i].thrower].name;
}

/** Average mit Punkt und einer Nachkommastelle (Nutzerwunsch 13.12.2026: am Tablet wie 3K „72.0“). */
function avgDot(n) { return (n || 0).toFixed(1); }

// Aufbau nach dem 3K-Scorer (Nutzerwahl 13.12.2026, Entwurf B): oben Namen und Rest groß mit Legs in der Mitte,
// darunter je Spieler 100+/140+/180 und Ø/Leg-Ø/Darts als Kästchen, Checkout-Weg, Aufnahmezeile mit Rest-Knopf,
// unten links Schnelltasten, rechts Ziffern mit Undo, Löschen und OK in der rechten Spalte. Schrift Rajdhani.
function renderMatch() {
  stopAutoNext(); // nach Undo läuft das Spiel wieder
  const st = match.state;
  // Kopfzeile kurz: Board und Leg; Wettbewerb und Runde stehen auf der Anzeige vor dem Spiel
  const title = h('span', h('b', match.board_name || 'Freies Spiel'), h('span.muted', `  Leg ${st.currentLeg}, ${bestOf(match)}`));

  // Vor dem ersten Wurf: Anwurf deutlich sichtbar wechselbar
  const canSwap = match.visits.length === 0 && !match.pending;
  const side = (i) => {
    const p = st.players[i];
    return h('div.s-player' + (st.turn === i ? '.active' : '') + (canSwap ? '.pickable' : ''), {
      onclick: canSwap && st.turn !== i ? () => setStarter(i) : null,
      title: canSwap && st.turn !== i ? 'Antippen: dieser Spieler beginnt' : null,
    },
      h('div.name', st.legStarter === i && h('span.starter', { title: 'Anwurf' }), h('span.nm' + (match.sides[i].length > 1 ? '.duo' : ''), sideLabel(i))),
      h('div.rest-box',
        h('div.rest', { class: restClass(p.remaining, match.double_out) }, p.remaining)),
    );
  };
  const cell = (label, value) => h('div', h('span', label), h('b', value));
  const stats = (i) => {
    const p = st.players[i];
    return h('div.sb-side',
      h('div.sb-grid',
        // 140+ zählt hier auch 171–179 (jede Aufnahme genau einmal, wie in der Auswertung 100+ = 100–139)
        cell('100+', p.count100), cell('140+', p.count140 + (p.count171 || 0)), cell('180', p.count180),
        cell('Ø', avgDot(p.average)), cell('Leg-Ø', p.dartsInLeg ? avgDot(p.legAverage) : '–'),
        cell('Darts', st.bullAfter ? `${p.dartsInLeg}/${st.bullAfter}` : p.dartsInLeg)),
      h('div.checkout', p.suggestion ? p.suggestion.join('  ') : ''));
  };

  const display = h('div.s-display', h('span.val', input || ''));
  const key = (label, fn, cls = '') => tapKey(label, fn, cls);
  // Checkout-Bereich: Tasten 1–3 grün (nur mögliche Dart-Anzahlen); gedrückt halten = gecheckt mit n Darts
  const rem = st.players[st.turn].remaining;
  const coMin = Darts.isCheckoutPossible(rem, !!match.double_out) ? Darts.minCheckoutDarts(rem, !!match.double_out) : 99;
  const digit = (n) => (n <= 3 && n >= coMin ? checkoutKey(n) : key(n, () => typeDigit(n)));

  root.replaceChildren(
    topBar(title,
      match.marker_name && h('span.marker-top', `Schreiber: ${match.marker_name}`),
      !match.marker_name && match.fixture_id && h('span.marker-top', 'Schreiber: selbst'),
      h('button.small', { onclick: openMenu, title: 'Eingabeart, Spieleliste, Partie abbrechen' }, 'Menü')),
    match.is_team ? h('div.s-fixture', fixtureTitle(match)) : '',
    h('div.s-players',
      side(0),
      h('div.sb-legs', h('b', `${st.players[0].legsWon} : ${st.players[1].legsWon}`), h('small', 'Legs')),
      side(1)),
    // Vor dem ersten Wurf liegt der Anwurf-Balken über den noch leeren Kästchen: Die Tasten sind so gleich groß wie im Spiel
    // und rutschen nach der ersten Aufnahme nicht unter dem Finger weg
    h('div.sb-stats' + (canSwap ? '.pre' : ''), stats(0), stats(1),
      canSwap && h('div.s-starter',
        h('span.s-starter-text', 'Anwurf: ', h('b', currentThrowerName())),
        h('span.s-starter-hint', 'Falscher Spieler? Tauschen oder auf den anderen Spieler tippen.'),
        h('button.s-starter-btn', { onclick: swapStarter }, 'Anwurf tauschen'))),
    st.bullOff ? bullOffPanel(st) : inputMode === 'darts' ? dartsPanel(st) : h('div.s-input',
      h('div.s-inrow', display, key('Rest', enterRemaining, '.alt.rest-key')),
      h('div.s-quick',
        QUICK.map((q) => key(q === 0 ? h('span', 'No', h('br'), 'Score') : q, () => submit(q), q === 0 ? '.zero' : '.quick'))),
      h('div.s-pad',
        digit(1), digit(2), digit(3), key('Undo', undo, '.undo'),
        digit(4), digit(5), digit(6), key('⌫', backspace, '.alt.bs-key'),
        digit(7), digit(8), digit(9), key('OK', () => submit(Number(input || 0)), '.ok'),
        key(0, () => typeDigit(0), '.zero-key'),
      ),
    ),
  );
  updateDisplay(display);
  updatePreview();
  updateSync();
}

/**
 * Vorschau im Feld des Spielers am Wurf: Rest und Checkout-Weg nach der eingetippten, noch nicht bestätigten Aufnahme
 * (Gesamt: die getippte Zahl; Pfeil für Pfeil: die bisherigen Pfeile, Checkout-Weg nur mit den restlichen Pfeilen).
 */
function updatePreview() {
  if (!match || match.state.finished || match.state.bullOff) return;
  const st = match.state;
  const p = st.players[st.turn];
  const dout = !!match.double_out;
  const panel = document.querySelectorAll('.s-player')[st.turn];
  const coEl = document.querySelectorAll('.sb-side .checkout')[st.turn];
  if (!panel || !coEl) return;
  coEl.classList.remove('note');
  const restEl = panel.querySelector('.rest');
  let score = null;
  let left = 3;
  let bust = false;
  if (inputMode === 'darts' && dartBuf.length) {
    const ev = Darts.evaluateDarts(p.remaining, dartBuf, dout);
    score = ev.sum;
    left = 3 - ev.count;
    bust = ev.status === 'bust';
  } else if (inputMode !== 'darts' && input !== '' && Darts.isValidVisitScore(Number(input))) {
    score = Number(input);
    const r = p.remaining - score;
    bust = r < 0 || (dout && r === 1) || (r === 0 && !Darts.isCheckoutPossible(p.remaining, dout));
  }
  if (score === null) {
    panel.classList.remove('previewing');
    restEl.textContent = p.remaining;
    restEl.className = `rest ${restClass(p.remaining, dout)}`;
    coEl.textContent = p.suggestion ? p.suggestion.join('  ') : '';
    return;
  }
  panel.classList.add('previewing');
  if (bust) {
    restEl.textContent = 'Bust';
    restEl.className = 'rest bust';
    coEl.textContent = '';
    return;
  }
  const r = p.remaining - score;
  restEl.textContent = r;
  restEl.className = `rest ${restClass(r, dout)}`;
  if (r === 0) { coEl.textContent = 'Gecheckt'; return; }
  const sug = left > 0 ? Darts.checkoutSuggestion(r, dout, left) : null;
  const note = !sug && left > 0 && left < 3 && Darts.isCheckoutPossible(r, dout);
  coEl.classList.toggle('note', note);
  coEl.textContent = sug ? sug.join('  ') : note ? `Mit ${left} Dart${left > 1 ? 's' : ''} nicht zu checken` : '';
}

/** Menü im Spiel: Eingabeart, Spieleliste, Partie abbrechen (aus der Kopfzeile hierher, damit sie ruhig bleibt). */
function openMenu() {
  const close = () => dialog.close();
  dialog.replaceChildren(
    closeX(close),
    h('h2', 'Menü'),
    h('div.s-menu',
      match.state.legs.at(-1).visits.length > 0 && h('button', { onclick: () => { close(); correctDialog(); } }, 'Aufnahme korrigieren'),
      h('button', { onclick: () => { close(); toggleInputMode(); } },
        inputMode === 'darts' ? 'Eingabe: ganze Aufnahme' : 'Eingabe: jeden Pfeil einzeln'),
      h('button', { onclick: () => { close(); location.hash = ''; } }, 'Zur Spieleliste'),
      h('button', { onclick: () => { close(); toggleFullscreen(); } }, autoFullscreen ? 'Vollbild ausschalten' : 'Vollbild einschalten'),
      h('button.danger', { onclick: () => { close(); abortGame(); } }, 'Partie abbrechen')),
  );
  dialog.onclose = null;
  dialog.showModal();
}

// ---------- Ältere Aufnahme korrigieren (nur laufendes Leg, Nutzerwunsch 21.12.2026) ----------
/** Alle Aufnahmen des laufenden Legs, je Spieler untereinander: Wurf und Rest danach. Antippen = ändern. */
function correctDialog() {
  const leg = match.state.currentLeg;
  const shown = match.state.legs.at(-1).visits;
  const raw = match.visits.filter((v) => v.leg === leg); // gleiche Reihenfolge wie shown, mit Geräte-ID
  const gid = gameId;
  dialog.replaceChildren(
    closeX(() => dialog.close()),
    h('h2', 'Aufnahme korrigieren'),
    h('p.muted', { style: 'margin:0' }, `Leg ${leg}. Falsche Aufnahme antippen.`),
    h('div.fix-cols', [0, 1].map((slot) => h('div',
      h('div.fix-name', match.names[slot]),
      h('div.fix-row.fix-head', h('span', 'Wurf'), h('span', 'Rest')),
      shown.map((v, i) => v.slot === slot && h('button.fix-row', { onclick: () => correctEntry(gid, raw[i]) },
        h('b', v.bust ? 'Bust' : v.score), h('span', v.remaining)))))),
  );
  dialog.onclose = null;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = dialog.scrollHeight; // die neuesten stehen unten
}

/** Neue Punktzahl für eine Aufnahme eintippen (eigenes Ziffernfeld, damit keine Bildschirmtastatur aufgeht). */
function correctEntry(gid, visit) {
  let value = '';
  const slot = visit.slot;
  const nth = match.visits.filter((v) => v.leg === visit.leg && v.slot === slot).indexOf(visit) + 1;
  const val = h('div.fix-val');
  const info = h('div.fix-info');
  const ok = tapKey('Speichern', () => save(), '.ok');
  /** Prüfen und neuen Rest zeigen; null = noch nicht gültig. */
  const check = () => {
    const cur = Outbox.view(gid);
    const i = cur ? cur.visits.findIndex((v) => (visit.client_id ? v.client_id === visit.client_id : v.id === visit.id)) : -1;
    const n = Game.editVisit(cur || match, cur ? cur.visits : [], i, value);
    const visits = cur.visits.map((v, k) => (k === i ? { ...v, ...n } : v));
    return { n, rest: Game.computeState(cur, visits).players[slot].remaining };
  };
  const update = () => {
    val.textContent = value;
    info.classList.remove('bad');
    ok.disabled = true;
    if (value === '') { info.textContent = `Bisher ${visit.bust ? 'Bust' : visit.score}. Richtige Punktzahl eintippen.`; return; }
    try {
      const { n, rest } = check();
      info.textContent = n.bust ? `Überworfen (Bust). Rest jetzt ${rest}.` : `Neuer Rest: ${rest}`;
      ok.disabled = false;
    } catch (e) { info.textContent = e.message; info.classList.add('bad'); }
  };
  const type = (n) => { if (value.length < 3) { value = (value + n).replace(/^0+(?=\d)/, ''); update(); } };
  const save = () => {
    if (gameId !== gid) { dialog.close(); return; }
    const score = Number(value);
    try { Outbox.edit(gid, visit, score); } catch (e) { toast(e.message); return; }
    dialog.close();
    input = ''; dartBuf = []; dartMult = 1;
    refreshView();
    toast(`${match.names[slot]}: ${nth}. Aufnahme ist jetzt ${score}`, true);
  };
  const digit = (n, cls = '') => tapKey(n, () => type(n), cls);
  dialog.replaceChildren(
    closeX(() => dialog.close()),
    h('h2', `${match.names[slot]}, ${nth}. Aufnahme`),
    val, info,
    h('div.fix-pad', [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => digit(n)),
      tapKey('⌫', () => { value = value.slice(0, -1); update(); }, '.alt'), digit(0), ok),
    h('button.fix-back', { onclick: correctDialog }, 'Andere Aufnahme wählen'),
  );
  dialog.scrollTop = 0;
  update();
}

// ---------- Eingabe Pfeil für Pfeil ----------
function toggleInputMode() {
  inputMode = inputMode === 'darts' ? 'total' : 'darts';
  try { localStorage.setItem(MODE_KEY, inputMode); } catch { /* egal */ }
  input = ''; dartBuf = []; dartMult = 1;
  toast(inputMode === 'darts' ? 'Eingabe: jeden Pfeil einzeln' : 'Eingabe: ganze Aufnahme', true);
  refreshView();
}

function dartsPanel(st) {
  const remaining = st.players[st.turn].remaining;
  const ev = Darts.evaluateDarts(remaining, dartBuf, !!match.double_out);
  const key = (label, fn, cls = '', attrs = {}) => tapKey(label, fn, cls, attrs);
  const slots = [0, 1, 2].map((i) => h('span.dslot' + (dartBuf[i] ? '.set' : i === dartBuf.length ? '.cur' : ''),
    dartBuf[i] ? Darts.dartLabel(dartBuf[i]) : `${i + 1}.`));
  return h('div.s-input.s-darts',
    h('div.d-side',
      h('div.d-display',
        h('div.d-slots', slots),
        h('div.d-sum', h('span', 'Summe ', h('b', ev.sum)), h('span', 'Rest ', h('b', ev.rest)))),
      h('div.d-mods',
        key('Double', () => setMult(2), '.mod' + (dartMult === 2 ? '.on' : '')),
        key('Triple', () => setMult(3), '.mod' + (dartMult === 3 ? '.on' : ''))),
      h('div.d-extra',
        key('25', () => addDart(25), '.alt2', { disabled: dartMult === 3 }),
        key('Bull', () => { dartMult = 2; addDart(25); }, '.alt2'),
        key('0', () => { dartMult = 1; addDart(0); }, '.zero'),
        key('⌫', dartBack, '.alt'),
        key('Undo', undo, '.undo'),
        key('OK', submitDarts, '.ok', { title: 'Aufnahme eintragen (fehlende Pfeile = 0)' }))),
    h('div.d-nums', Array.from({ length: 20 }, (_, i) => key(String(i + 1), () => addDart(i + 1), '.num'))),
  );
}

function setMult(m) { dartMult = dartMult === m ? 1 : m; refreshView(); }

function dartBack() {
  if (dartMult !== 1) dartMult = 1;
  else dartBuf.pop();
  refreshView();
}

function addDart(n) {
  if (!match || match.state.finished || dartBuf.length >= 3) return;
  const d = { n, mult: n === 0 ? 1 : dartMult };
  if (Darts.dartValue(d) == null) { toast('Triple 25 gibt es nicht.'); return; }
  dartBuf.push(d);
  dartMult = 1;
  const remaining = match.state.players[match.state.turn].remaining;
  const ev = Darts.evaluateDarts(remaining, dartBuf, !!match.double_out);
  if (ev.status === 'open') { refreshView(); return; }
  submitDarts();
}

/** Pfeile als Aufnahme eintragen (Checkout, Bust oder nach 3 Pfeilen; „OK“ auch früher – fehlende Pfeile zählen 0). */
function submitDarts() {
  if (!match || match.state.finished) return;
  const remaining = match.state.players[match.state.turn].remaining;
  const ev = Darts.evaluateDarts(remaining, dartBuf, !!match.double_out);
  const extra = {};
  let darts;
  if (ev.status === 'bust') extra.bust = 1;
  if (ev.status === 'checkout') { darts = ev.count; if (ev.bullFinish) extra.bull_finish = 1; }
  try { Game.buildVisit(match, match.state, { score: ev.sum, darts, ...extra }); } catch (e) { toast(e.message); return; }
  const labels = dartBuf.map(Darts.dartLabel).join(', ');
  dartBuf = []; dartMult = 1;
  if (ev.status === 'bust') toast(`Überworfen – Bust! (${labels})`);
  else if (ev.status === 'checkout') toast(`Gecheckt: ${ev.sum} mit ${ev.count} Dart${ev.count > 1 ? 's' : ''} (${labels})`, true);
  const who = throwerInfo();
  const cid = Outbox.addVisit(gameId, ev.sum, darts, extra);
  if (ev.status !== 'bust') askThrower(who, cid, ev.sum, ev.status === 'checkout', !!extra.bull_finish);
}

// ---------- Doppel: Wer hat das Highlight geworfen? ----------
// Bei 180, 171er, Highfinish (ab 100) und Bullfinish fragt das Tablet im Doppel, welcher Partner geworfen hat
// (zählt für Bestleistungen, Spielbericht und Statistik). Ohne Antwort gilt die Wurfreihenfolge. Shortgames zählen fürs Doppel.
const askedThrower = new Set();
/** Vor dem Eintragen merken: Seite und laut Reihenfolge erwarteter Werfer. */
function throwerInfo() {
  const slot = match.state.turn;
  return { gid: gameId, slot, players: match.sides[slot], def: match.state.players[slot].thrower };
}
function highlightLabel(score, finished, bull) {
  const parts = [];
  if (score === 180) parts.push('180');
  else if (score >= 171) parts.push(`${score} (171er)`);
  if (finished && score >= 100) parts.push(`Highfinish ${score}`);
  if (finished && bull) parts.push(score >= 100 ? 'mit Bull' : `Bullfinish ${score}`);
  return parts.join(', ');
}
function askThrower(who, clientId, score, finished, bull) {
  if (!who || who.players.length < 2 || askedThrower.has(clientId)) return Promise.resolve();
  const label = highlightLabel(score, finished, bull);
  if (!label) return Promise.resolve();
  askedThrower.add(clientId);
  return new Promise((resolve) => {
    const pick = (p) => {
      Outbox.setThrower(who.gid, clientId, p.id);
      toast(`${label}: ${p.name}`, true);
      dialog.close();
    };
    dialog.replaceChildren(
      h('h2', `${label} – wer hat geworfen?`),
      h('p.muted', 'Zählt für die Bestleistungen und den Spielbericht.'),
      h('div.choice.thrower-choice', who.players.map((p, k) => h('button' + (k === who.def ? '.primary' : ''), { onclick: () => pick(p) }, p.name))),
    );
    dialog.onclose = () => { if (!dialog.open) resolve(); };
    dialog.showModal();
  });
}

/** Beide haben die Dart-Grenze erreicht: Wer hat den Bullwurf gewonnen? */
function bullOffPanel(st) {
  return h('div.s-bull',
    h('div.s-bull-title', 'Ausbullen!'),
    h('div.s-bull-text', `Beide Spieler haben ${st.bullAfter} Darts geworfen. Jeder wirft einen Dart auf das Bull – wer war näher?`),
    h('div.s-bull-btns', [0, 1].map((i) => h('button.s-bull-btn', { onclick: () => bullWinner(i) },
      h('span', match.names[i]), h('small', 'hat das Bull gewonnen')))),
    h('button.s-bull-undo', { onclick: undo }, 'Letzte Aufnahme korrigieren'));
}

function bullWinner(i) {
  if (!confirm(`${match.names[i]} gewinnt das Leg durch Ausbullen?`)) return;
  try { Game.buildVisit(match, match.state, { bull: true, winner: i }); } catch (e) { toast(e.message); return; }
  toast(`Leg an ${match.names[i]} (Bull)`, true);
  Outbox.addVisit(gameId, 0, 0, { bull: 1, winner: i });
}

function swapStarter() { return setStarter(match.starter ? 0 : 1); }

async function setStarter(side) {
  try {
    const since = Outbox.rev(gameId);
    Outbox.setServer(await api('PUT', `/api/games/${gameId}/starter`, { starter: side }), { since });
    refreshView();
  } catch (e) { toast(e.status ? e.message : 'Anwurf tauschen geht nur mit Verbindung.'); }
}

function updateDisplay(display = document.querySelector('.s-display')) {
  if (!display) return;
  display.querySelector('.val').textContent = input;
  display.classList.toggle('invalid', input !== '' && !Darts.isValidVisitScore(Number(input)));
  updatePreview();
}

function typeDigit(n) {
  // Steht noch eine unmögliche Zahl da (z. B. 179), beginnt die nächste Ziffer eine neue Eingabe
  if (input.length >= 3 && !Darts.isValidVisitScore(Number(input))) input = '';
  if (input.length >= 3) return;
  input = (input + n).replace(/^0+(?=\d)/, '');
  updateDisplay();
}
function backspace() { input = input.slice(0, -1); updateDisplay(); }

/** "Rest": Eingabe ist der verbleibende Rest statt der geworfenen Punkte. */
function enterRemaining() {
  if (input === '') return toast('Erst den verbleibenden Rest eintippen, dann „Rest“.');
  const rest = Number(input);
  const remaining = match.state.players[match.state.turn].remaining;
  submit(remaining - rest);
}

const HOLD_MS = 450;

/**
 * Eingabetaste, die schon beim Aufsetzen des Fingers zählt (nicht erst beim Loslassen).
 * Testabend: Beim schnellen Tippen gingen Eingaben verloren – zwei Finger gleichzeitig galten als Zoom-Geste,
 * ein leicht verrutschter Finger als Wischen, und nach „OK“ wurden die Tasten unter dem Finger neu aufgebaut.
 * Tastatur und Bedienhilfen lösen weiter über „click“ aus (detail = 0).
 */
function tapKey(label, fn, cls = '', attrs = {}) {
  const btn = h('button.key' + cls, attrs, label);
  btn.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || btn.disabled) return;
    e.preventDefault(); // kein Fokus-Rahmen, keine nachgeschobenen Mausereignisse
    fn();
  });
  btn.addEventListener('click', (e) => { if (e.detail === 0) fn(); });
  return btn;
}

/** Ziffern-Taste, die beim Gedrückthalten einen Checkout mit n Darts einträgt. */
function checkoutKey(n) {
  let timer = null;
  const btn = h('button.key.co-key', { title: `Gedrückt halten: gecheckt mit ${n} Dart${n > 1 ? 's' : ''}` },
    h('span', n), h('small', `halten: Check`));
  const stopHold = () => { clearTimeout(timer); timer = null; btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    // Kurz tippen = Ziffer (beim Loslassen), halten = Checkout ohne Ziffer (Nutzertest: beim Halten stand sofort
    // 79 − 3 = 76 in der Vorschau). Loslassen wird je Finger am window erkannt, auch wenn die Taste inzwischen neu
    // aufgebaut wurde – so geht beim schnellen Tippen keine Eingabe verloren.
    const pid = e.pointerId;
    let done = false;
    const release = (ev) => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      stopHold();
      if (!done) { done = true; typeDigit(n); }
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    btn.classList.add('holding');
    timer = setTimeout(() => {
      timer = null;
      if (done) return;
      done = true;
      btn.classList.remove('holding');
      if (navigator.vibrate) navigator.vibrate(40);
      checkout(n);
    }, HOLD_MS);
  });
  // Finger rutscht von der Taste: kein Checkout (beim Loslassen zählt dann die Ziffer). Neu aufgebaute Taste ignorieren.
  btn.addEventListener('pointerleave', () => { if (btn.isConnected && timer) stopHold(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => { if (e.detail === 0) typeDigit(n); }); // Tastatur/Bedienhilfe
  return btn;
}

/** Checkout mit n Darts: Rest wird als Aufnahme eingetragen. */
async function checkout(n) {
  if (!match || match.state.finished) return;
  const remaining = match.state.players[match.state.turn].remaining;
  let v;
  try { v = Game.buildVisit(match, match.state, { score: remaining, darts: n }); } catch (e) { toast(e.message); return; }
  if (v.bust) { toast('Kein gültiger Checkout.'); return; }
  input = '';
  const who = throwerInfo();
  const gid = gameId;
  const bull = await askBullFinish(remaining, n);
  if (gameId !== gid || match.state.finished) return;
  toast(`Gecheckt: ${remaining} mit ${n} Dart${n > 1 ? 's' : ''}`, true);
  const cid = Outbox.addVisit(gameId, remaining, n, bull ? { bull_finish: 1 } : {});
  askThrower(who, cid, remaining, true, bull || !!v.bull_finish);
}

/**
 * Checkout: War der letzte Dart im Bull? Große Frage in der Mitte mit Ja/Nein (Nutzerwunsch 11.12.2026 statt kleinem
 * Schalter bzw. Balken unten). Nur wenn ein Bull-Finish möglich, aber nicht zwingend ist (zwingend → automatisch).
 */
function askBullFinish(remaining, darts) {
  if (!match.double_out || !Darts.bullFinishPossible(remaining, darts) || Darts.bullFinishRequired(remaining, darts)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (yes) => { dialog.onclose = null; dialog.close(); resolve(yes); };
    dialog.replaceChildren(h('div.bull-ask',
      h('h2', 'Bullfinish?'),
      h('p', `${remaining} gecheckt. War der letzte Dart im Bull?`),
      h('div.bull-ask-btns',
        h('button.primary.bull-yes', { onclick: () => done(true) }, 'Ja'),
        h('button.bull-no', { onclick: () => done(false) }, 'Nein'))));
    // Schließen-Ereignis des vorherigen Fensters (z. B. „Mit wie vielen Darts?“) kommt erst danach an – nur zählen, wenn wirklich zu
    dialog.onclose = () => { if (!dialog.open) resolve(false); };
    dialog.showModal();
  });
}

async function submit(score) {
  if (!match || match.state.finished) return;
  if (!Darts.isValidVisitScore(score)) { toast(`${score} ist keine gültige Aufnahme.`); return; }
  const st = match.state;
  const remaining = st.players[st.turn].remaining;
  let darts;
  let bullFinish = 0;
  if (score === remaining && Darts.isCheckoutPossible(remaining, !!match.double_out)) {
    const min = Darts.minCheckoutDarts(remaining, !!match.double_out);
    if (min < 3) {
      darts = await askDarts(min);
      if (!darts) return;
    }
  }
  let v;
  try { v = Game.buildVisit(match, match.state, { score, darts }); } catch (e) { toast(e.message); return; }
  const gid = gameId;
  if (!v.bust && score === remaining) {
    bullFinish = await askBullFinish(remaining, v.darts) ? 1 : 0;
    if (gameId !== gid || match.state.finished) return;
  }
  input = '';
  if (v.bust) toast('Überworfen – Bust!');
  const who = throwerInfo();
  const cid = Outbox.addVisit(gameId, score, darts, bullFinish ? { bull_finish: 1 } : {});   // zeigt sofort an, überträgt im Hintergrund
  if (v.bust) return;
  await askThrower(who, cid, score, score === remaining, !!bullFinish || !!v.bull_finish);
}

function askDarts(min) {
  return new Promise((resolve) => {
    const done = (n) => { dialog.onclose = null; dialog.close(); resolve(n || null); };
    dialog.replaceChildren(
      h('h2', 'Checkout! Mit wie vielen Darts?'),
      h('div.choice', [1, 2, 3].map((n) => h('button' + (n === 3 ? '.primary' : ''), { disabled: n < min, onclick: () => done(n) }, n))),
      h('div.row', { style: 'justify-content:flex-end;margin-top:1rem' }, h('button', { onclick: () => done(null) }, 'Abbrechen')),
    );
    dialog.onclose = () => { if (!dialog.open) resolve(null); };
    dialog.showModal();
  });
}

/** Partie abbrechen: freies Spiel wird gelöscht, Wettbewerbsspiel wieder offen (alle Würfe weg, Board frei). */
async function abortGame() {
  const id = gameId;
  const friendly = !match.fixture_id;
  const msg = friendly
    ? 'Partie wirklich abbrechen?\n\nDas freie Spiel wird gelöscht, alle Würfe gehen verloren.'
    : 'Partie wirklich abbrechen?\n\nAlle Würfe werden gelöscht und das Board wird frei. Das Spiel kommt zurück zu den offenen Spielen und kann später neu gestartet werden.';
  if (!confirm(msg)) return;
  aborting = id;
  try {
    await api('POST', `/api/games/${id}/abort`);
  } catch (e) {
    aborting = null;
    toast(e.status ? e.message : 'Keine Verbindung – Abbrechen geht nur mit Verbindung zum Server.');
    return;
  }
  Outbox.discard(id);
  toast(friendly ? 'Partie abgebrochen und gelöscht.' : 'Partie abgebrochen – das Spiel ist wieder offen.', true);
  aborting = null;
  if (gameId === id) location.hash = '';
}

function undo() {
  try {
    Outbox.undo(gameId);
    input = '';
  } catch (e) { toast(e.message); }
}

// ---------- Nach Spielende: automatisch weiter, Revanche (Nutzerwunsch 21.12.2026) ----------
// Das Tablet geht 30 Sekunden nach der letzten Berührung zur Startseite (nächstes Spiel). Nur mit festem Board.
function stopAutoNext() { if (autoNext) clearInterval(autoNext.timer); autoNext = null; }
function startAutoNext() {
  if (autoNext || !board?.id) return;
  const id = gameId;
  autoNext = { left: AUTO_NEXT_S };
  autoNext.timer = setInterval(() => {
    if (gameId !== id || !match?.state.finished) return stopAutoNext();
    if (dialog.open) { autoNext.left = AUTO_NEXT_S; return; } // z. B. „Wer hat geworfen?“ noch offen
    if (--autoNext.left <= 0) { stopAutoNext(); location.hash = ''; return; }
    showAutoNext();
  }, 1000);
}
function showAutoNext() {
  const el = document.getElementById('auto-next');
  if (el) el.textContent = autoNext ? `Weiter in ${autoNext.left} Sekunde${autoNext.left === 1 ? '' : 'n'}` : '';
}
// Wer die Auswertung noch ansieht, tippt oder scrollt: Zeit beginnt neu
document.addEventListener('pointerdown', () => { if (autoNext) { autoNext.left = AUTO_NEXT_S; showAutoNext(); } }, true);

/** Freies Spiel noch einmal: gleiche Spieler und Einstellungen, der andere hat Anwurf. */
async function rematch(btn) {
  const m = match;
  btn.disabled = true; // doppeltes Tippen legt sonst zwei Spiele an
  try {
    const g = await api('POST', '/api/games', {
      kind: m.kind, a: m.sides[0].map((p) => p.id), b: m.sides[1].map((p) => p.id),
      start_score: m.start_score, legs_to_win: m.draw_ok ? 0 : m.legs_to_win, bull_after: m.bull_after,
      double_out: !!m.double_out, starter: m.starter ? 0 : 1, board_id: board?.id || null,
    });
    if (board?.id && !await startOnServer(g.id)) {
      await api('POST', `/api/games/${g.id}/close`).catch(() => {});
      btn.disabled = false;
      return;
    }
    location.hash = `game=${g.id}`;
  } catch (e) { toast(e.status ? e.message : 'Revanche geht nur mit Verbindung.'); btn.disabled = false; }
}

function renderFinished() {
  const st = match.state;
  const rows = [
    ['Ø 3-Dart', (p) => avgDot(p.average)],
    ['Ø First 9', (p) => avgDot(p.first9Average)],
    ['180', (p) => p.count180],
    ['171+', (p) => p.count171],
    ['140+', (p) => p.count140],
    ['100+', (p) => p.count100],
    ['Höchstes Finish', (p) => p.highestFinish || '–'],
    ['Checkout', (p) => `${p.checkouts}/${p.checkoutAttempts} (${avgDot(p.checkoutRate)} %)`],
    ['Bestes Leg', (p) => (p.bestLeg ? `${p.bestLeg} Darts` : '–')],
  ];
  root.replaceChildren(
    topBar([match.board_name, match.competition_name || 'Freies Spiel'].filter(Boolean).join(', '), h('button.small', { onclick: () => { location.hash = ''; } }, 'Spiele')),
    h('div.s-finished',
      h('div.muted', 'Spiel beendet'),
      match.pending > 0 && h('div', { style: 'color:var(--warn);margin-top:.4rem' }, `${match.pending} Eingabe(n) werden noch übertragen …`),
      h('div.winner', st.draw ? 'Unentschieden' : `${match.names[st.winner]} gewinnt`),
      st.manual && h('div.muted', { style: 'margin:-1rem 0 1.2rem' }, `Ergebnis ${st.players[0].legsWon}:${st.players[1].legsWon} von der Turnierleitung eingetragen`),
      match.is_team && h('div.muted', { style: 'margin:-1rem 0 1.2rem' }, fixtureTitle(match)),
      h('div.fin-score',
        h('span', { class: st.winner === 0 ? 'won' : '' }, match.names[0]),
        h('b', `${st.players[0].legsWon} : ${st.players[1].legsWon}`),
        h('span', { class: st.winner === 1 ? 'won' : '' }, match.names[1])),
      h('table',
        h('tbody', rows.map(([l, f]) => h('tr', h('td.num', f(st.players[0])), h('td.muted', l), h('td.num', f(st.players[1])))))),
      h('div.fin-act',
        !st.manual && h('button', { onclick: undo }, 'Letzte Aufnahme korrigieren'),
        // erst wenn alles übertragen ist, sonst läuft das alte Spiel für den Server noch
        !match.fixture_id && h('button', { disabled: match.pending > 0, onclick: (e) => rematch(e.currentTarget) }, 'Revanche'),
        h('button.primary', { onclick: () => { location.hash = ''; } }, 'Nächstes Spiel'),
        h('div.muted', { id: 'auto-next' })),
    ),
  );
  startAutoNext();
  showAutoNext();
  updateSync();
}

// Hardware-Tastatur
document.addEventListener('keydown', (e) => {
  if (!match || match.state.finished || dialog.open || inputMode !== 'total' || e.target.matches('input, select')) return;
  if (/^\d$/.test(e.key)) typeDigit(Number(e.key));
  else if (e.key === 'Backspace') backspace();
  else if (e.key === 'Enter') submit(Number(input || 0));
});

// ---------- Vollbild ----------
// Beim ersten Antippen in den Vollbildmodus wechseln (Browser erlauben das nur nach einer Berührung). So läuft der
// Scorer auch ohne installierte App ohne Adresszeile. Je Tablet im Menü abschaltbar (localStorage dm_fullscreen).
const FS_KEY = 'dm_fullscreen';
let autoFullscreen = (() => { try { return localStorage.getItem(FS_KEY) !== 'off'; } catch { return true; } })();
let fsRequest = Promise.resolve();   // läuft die Umschaltung noch, wartet das Ausschalten darauf
function enterFullscreen() {
  if (!autoFullscreen || document.fullscreenElement || document.webkitFullscreenElement) return;
  if (matchMedia('(display-mode: fullscreen)').matches) return;   // installierte App ist schon Vollbild
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return;
  try { fsRequest = Promise.resolve(req.call(el, { navigationUI: 'hide' })).catch(() => {}); } catch { /* nicht unterstützt */ }
}
// Beim Loslassen, nicht beim Aufsetzen: Für Finger zählt in Chrome erst `pointerup` als Berührung, die das Vollbild erlaubt.
// Am window, damit es auch ankommt, wenn die Taste unter dem Finger inzwischen neu gezeichnet wurde.
window.addEventListener('pointerup', enterFullscreen, true);
function toggleFullscreen() {
  autoFullscreen = !autoFullscreen;
  try { localStorage.setItem(FS_KEY, autoFullscreen ? 'on' : 'off'); } catch { /* egal */ }
  if (autoFullscreen) enterFullscreen();
  else fsRequest.then(() => document.fullscreenElement && document.exitFullscreen()).catch(() => {});
  toast(autoFullscreen ? 'Vollbild eingeschaltet' : 'Vollbild ausgeschaltet', true);
}

// Bildschirm wach halten
async function requestWake() {
  try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* optional */ }
}
function releaseWake() { wakeLock?.release().catch(() => {}); wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && match) { wakeLock = null; requestWake(); } });
