/* Tablet-Scorer: Spiel wählen, Aufnahmen eintragen, automatische Übertragung. */
'use strict';

const root = document.getElementById('app');
const dialog = document.getElementById('dialog');
const QUICK = [26, 41, 45, 60, 81, 85, 100, 140, 180, 0];

let match = null;     // aktuelles Spiel inkl. state
let input = '';       // aktuelle Eingabe
let busy = false;
let wakeLock = null;

window.addEventListener('hashchange', route);
route();

// Live-Synchronisation: falls dasselbe Spiel woanders geändert wird
const conn = { el: null };
const es = liveStream({
  match: (m) => {
    if (match && m.id === match.id && !busy) { match = m; if (!match.state.finished) renderMatch(); else renderFinished(); }
    else if (!match && ![...root.querySelectorAll('select')].some((s) => s.value)) renderList();
  },
});
es.onerror = () => conn.el?.classList.add('off');
es.onopen = () => conn.el?.classList.remove('off');

function route() {
  const id = Number((location.hash.match(/match=(\d+)/) || [])[1]);
  if (id) openMatch(id); else { match = null; releaseWake(); renderList(); }
}

// ---------------- Spielauswahl ----------------
async function renderList() {
  let matches = [];
  let players = [];
  try {
    [matches, players] = await Promise.all([api('GET', '/api/matches?status=live,pending'), api('GET', '/api/players')]);
  } catch (e) { toast(e.message); }
  if (match) return; // inzwischen wurde ein Spiel geöffnet

  const live = matches.filter((m) => m.status === 'live');
  const pending = matches.filter((m) => m.status === 'pending');
  const tile = (m) => h('button.tile', { onclick: () => { location.hash = `match=${m.id}`; } },
    h('div.match-meta', statusBadge(m.status), m.competition_name || 'Freies Spiel', m.board && `· Board ${m.board}`,
      `· ${m.start_score} · Best of ${m.legs_to_win * 2 - 1}`),
    h('div.vs', `${m.player1_name}  vs  ${m.player2_name}`),
    m.status === 'live' && h('div.muted', `Legs ${m.legs1} : ${m.legs2}`));

  root.replaceChildren(
    topBar('Dart Scorer', h('a.btn.small', { href: '/', target: '_blank' }, 'Verwaltung')),
    h('div.s-list',
      h('div', { style: 'max-width:820px;margin:0 auto' },
        live.length > 0 && h('h3', 'Laufende Spiele'), live.map(tile),
        h('h3', 'Offene Spiele'),
        pending.length ? pending.map(tile) : h('p.muted', 'Keine offenen Spiele aus Turnieren oder Ligen.'),
        h('h3', { style: 'margin-top:1.5rem' }, 'Freies Spiel'),
        friendlyForm(players),
      )),
  );
}

function friendlyForm(players) {
  const opts = (sel) => [h('option', { value: '' }, 'Spieler wählen…'), ...players.map((p) => h('option', { value: p.id, selected: p.id === sel }, p.name))];
  const form = h('form.card',
    h('div.fields',
      h('div.field', h('label', 'Spieler 1'), h('select', { name: 'player1_id', required: true }, opts())),
      h('div.field', h('label', 'Spieler 2'), h('select', { name: 'player2_id', required: true }, opts())),
    ),
    h('div.fields',
      h('div.field', h('label', 'Spiel'), h('select', { name: 'start_score' }, ['301', '501', '701'].map((v) => h('option', { value: v, selected: v === '501' }, v)))),
      h('div.field', h('label', 'Legs zum Sieg'), h('input', { type: 'number', name: 'legs_to_win', value: 3, min: 1, max: 21 })),
      h('div.field', h('label', ' '), h('label.check', h('input', { type: 'checkbox', name: 'double_out', checked: true }), 'Double Out')),
    ),
    h('button.primary', { type: 'submit', style: 'width:100%;padding:.9rem;font-size:1.1rem' }, 'Spiel starten'),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    d.double_out = form.elements.double_out.checked;
    try {
      const m = await api('POST', '/api/matches', d);
      location.hash = `match=${m.id}`;
    } catch (err) { toast(err.message); }
  };
  return form;
}

function topBar(title, ...right) {
  conn.el = h('span.conn', { title: 'Verbindung zum Server' });
  return h('div.s-top', conn.el, h('div.title', title), ...right);
}

// ---------------- Spiel ----------------
async function openMatch(id) {
  try {
    match = await api('GET', `/api/matches/${id}`);
  } catch (e) {
    toast(e.message);
    location.hash = '';
    return;
  }
  input = '';
  requestWake();
  if (match.state.finished) renderFinished(); else renderMatch();
}

function renderMatch() {
  const st = match.state;
  const names = [match.player1_name, match.player2_name];
  const title = `${match.competition_name || 'Freies Spiel'} · ${match.start_score} · Best of ${match.legs_to_win * 2 - 1} · Leg ${st.currentLeg}`;
  const currentLeg = st.legs[st.legs.length - 1];

  const panels = [0, 1].map((i) => {
    const p = st.players[i];
    const hist = currentLeg.visits.filter((v) => v.slot === i).slice(-6);
    return h('div.s-player' + (st.turn === i ? '.active' : ''),
      h('div.row.spread',
        h('div.name', st.legStarter === i && h('span.starter', { title: 'Anwurf' }), names[i]),
        h('div.legs', h('small', 'Legs'), p.legsWon)),
      h('div.rest', p.remaining),
      h('div.meta',
        h('span', 'Ø ', h('b', fmtAvg(p.average))),
        h('span', 'Darts ', h('b', p.dartsInLeg)),
        h('span', '180er ', h('b', p.count180)),
        h('span', 'Checkout ', h('b', `${p.checkouts}/${p.checkoutAttempts}`))),
      h('div.history', hist.map((v) => h('span' + (v.bust ? '.bust' : ''), v.score))),
      h('div.checkout', p.suggestion ? p.suggestion.join('  ') : ''),
    );
  });

  const display = h('div.s-display', h('span.hint', `${names[st.turn]} wirft`), h('span.val', input || '0'));
  const key = (label, fn, cls = '') => h('button.key' + cls, { onclick: fn }, label);

  root.replaceChildren(
    topBar(title,
      h('button.small', { onclick: editBoard }, match.board ? `Board ${match.board}` : 'Board'),
      h('button.small', { onclick: () => { location.hash = ''; } }, 'Spiele')),
    h('div.s-players', panels),
    h('div.s-input',
      h('div.s-quick',
        QUICK.map((q) => key(q === 0 ? 'No Score' : q, () => submit(q), q === 0 ? '.zero' : '.quick')),
        key('↶ Undo', undo, '.undo'),
        key('Rest', enterRemaining, '.alt'),
      ),
      h('div.s-pad',
        display,
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(n, () => typeDigit(n))),
        key('⌫', backspace, '.alt'),
        key(0, () => typeDigit(0)),
        key('OK', () => submit(Number(input || 0)), '.ok'),
      ),
    ),
  );
  updateDisplay(display);
}

function updateDisplay(display = document.querySelector('.s-display')) {
  if (!display) return;
  display.querySelector('.val').textContent = input || '0';
  display.classList.toggle('invalid', input !== '' && !Darts.isValidVisitScore(Number(input)));
}

function typeDigit(n) {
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

async function submit(score) {
  if (busy || !match || match.state.finished) return;
  if (!Darts.isValidVisitScore(score)) { toast(`${score} ist keine gültige Aufnahme.`); return; }
  const st = match.state;
  const remaining = st.players[st.turn].remaining;
  let darts;
  if (score === remaining && Darts.isCheckoutPossible(remaining, !!match.double_out)) {
    const min = Darts.minCheckoutDarts(remaining, !!match.double_out);
    if (min < 3) {
      darts = await askDarts(min);
      if (!darts) return;
    }
  }
  busy = true;
  try {
    match = await api('POST', `/api/matches/${match.id}/visits`, { score, darts });
    input = '';
    const last = match.state.lastVisit;
    if (last && last.bust) toast('Überworfen – Bust!');
    if (match.state.finished) renderFinished(); else renderMatch();
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
  }
}

function askDarts(min) {
  return new Promise((resolve) => {
    const done = (v) => { dialog.close(); resolve(v); };
    dialog.replaceChildren(
      h('h2', 'Checkout! Mit wie vielen Darts?'),
      h('div.choice', [1, 2, 3].map((n) => h('button' + (n === 3 ? '.primary' : ''), { disabled: n < min, onclick: () => done(n) }, n))),
      h('div.row', { style: 'justify-content:flex-end;margin-top:1rem' }, h('button', { onclick: () => done(null) }, 'Abbrechen')),
    );
    dialog.onclose = () => resolve(null);
    dialog.showModal();
  });
}

async function undo() {
  if (busy) return;
  busy = true;
  try {
    match = await api('DELETE', `/api/matches/${match.id}/visits/last`);
    input = '';
    renderMatch();
  } catch (e) { toast(e.message); } finally { busy = false; }
}

async function editBoard() {
  const board = prompt('Board-Nummer / Bezeichnung:', match.board || '');
  if (board === null) return;
  try { match = await api('PUT', `/api/matches/${match.id}/board`, { board }); renderMatch(); } catch (e) { toast(e.message); }
}

function renderFinished() {
  const st = match.state;
  const names = [match.player1_name, match.player2_name];
  const rows = [
    ['Legs', (p) => p.legsWon],
    ['Ø 3-Dart', (p) => fmtAvg(p.average)],
    ['Ø First 9', (p) => fmtAvg(p.first9Average)],
    ['180', (p) => p.count180],
    ['140+', (p) => p.count140],
    ['100+', (p) => p.count100],
    ['Höchstes Finish', (p) => p.highestFinish || '–'],
    ['Checkout', (p) => `${p.checkouts}/${p.checkoutAttempts} (${fmtAvg(p.checkoutRate)} %)`],
    ['Bestes Leg', (p) => (p.bestLeg ? `${p.bestLeg} Darts` : '–')],
  ];
  root.replaceChildren(
    topBar(match.competition_name || 'Freies Spiel'),
    h('div.s-finished',
      h('div.muted', 'Spiel beendet'),
      h('div.winner', `🏆 ${names[st.winner]}`),
      h('table',
        h('thead', h('tr', h('th', names[0]), h('th'), h('th', names[1]))),
        h('tbody', rows.map(([l, f]) => h('tr', h('td.num', f(st.players[0])), h('td.muted', l), h('td.num', f(st.players[1])))))),
      h('div.row', { style: 'justify-content:center' },
        h('button', { onclick: undo }, '↶ Letzte Aufnahme korrigieren'),
        h('button.primary', { onclick: () => { location.hash = ''; } }, 'Nächstes Spiel')),
    ),
  );
}

// Hardware-Tastatur
document.addEventListener('keydown', (e) => {
  if (!match || match.state.finished || dialog.open || e.target.matches('input, select')) return;
  if (/^\d$/.test(e.key)) typeDigit(Number(e.key));
  else if (e.key === 'Backspace') backspace();
  else if (e.key === 'Enter') submit(Number(input || 0));
});

// Bildschirm wach halten
async function requestWake() {
  try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* optional */ }
}
function releaseWake() { wakeLock?.release().catch(() => {}); wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && match) { wakeLock = null; requestWake(); } });
