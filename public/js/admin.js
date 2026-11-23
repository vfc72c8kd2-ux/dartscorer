/* Verwaltung: Übersicht, Spieler, Turniere & Ligen. */
'use strict';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
let currentView = null;

const routes = [
  [/^$/, viewDashboard],
  [/^players$/, viewPlayers],
  [/^competitions$/, viewCompetitions],
  [/^competitions\/(\d+)$/, viewCompetition],
  [/^users$/, viewUsers],
];
userMenu(document.getElementById('user'));

async function render() {
  const path = location.hash.replace(/^#\/?/, '');
  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === path.split('/')[0]);
  });
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      currentView = () => fn(...m.slice(1));
      try {
        const node = await fn(...m.slice(1));
        app.replaceChildren(node);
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

// Bei Änderungen (z. B. vom Tablet) automatisch aktualisieren
let refreshTimer = null;
function softRefresh() {
  if (dialog.open || document.activeElement?.matches('input, select, textarea')) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    if (!currentView) return;
    const y = window.scrollY;
    try { app.replaceChildren(await currentView()); window.scrollTo(0, y); } catch { /* ignorieren */ }
  }, 300);
}
liveStream({ match: softRefresh, competition: softRefresh });

function openDialog(content) {
  dialog.replaceChildren(content);
  dialog.showModal();
}
function closeDialog() { dialog.close(); }

function formData(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return data;
}

// ---------------- Übersicht ----------------
async function viewDashboard() {
  const [players, comps, live] = await Promise.all([api('GET', '/api/players'), api('GET', '/api/competitions'), api('GET', '/api/live')]);
  const running = comps.filter((c) => c.status === 'running');
  return h('div.stack',
    h('h1', 'Übersicht'),
    h('div.grid',
      statCard('Spieler', players.length, '#/players'),
      statCard('Laufende Wettbewerbe', running.length, '#/competitions'),
      statCard('Spiele live', live.live.length, '/live'),
    ),
    h('div.card',
      h('h2', 'Live'),
      live.live.length ? h('div.matches', live.live.map(matchRow)) : h('p.muted', 'Gerade läuft kein Spiel.'),
    ),
    h('div.card',
      h('h2', 'Laufende Turniere & Ligen'),
      running.length ? competitionTable(running) : h('p.muted', 'Keine laufenden Wettbewerbe.'),
    ),
    h('div.card',
      h('h2', 'Letzte Ergebnisse'),
      live.recent.length ? h('div.matches', live.recent.slice(0, 8).map(matchRow)) : h('p.muted', 'Noch keine Ergebnisse.'),
    ),
  );
}

function statCard(label, value, href) {
  return h('a.card', { href }, h('div.muted', label), h('div', { style: 'font-size:2rem;font-weight:800' }, value));
}

// ---------------- Spieler ----------------
async function viewPlayers() {
  const players = await api('GET', '/api/players');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Spieler'), h('button.primary', { onclick: () => playerDialog() }, '+ Spieler anlegen')),
    h('div.card',
      players.length ? h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Name'), h('th', 'Spitzname'), h('th', 'Verein'), h('th.r', 'Spiele'), h('th.r', 'Siege'), h('th.r', 'Ø 3-Dart'), h('th'))),
        h('tbody', players.map((p) => h('tr',
          h('td', h('strong', p.name)), h('td', p.nickname || '–'), h('td', p.club || '–'),
          h('td.r.num', p.played), h('td.r.num', p.won), h('td.r.num', fmtAvg(p.average)),
          h('td.r', h('div.row', { style: 'justify-content:flex-end;gap:.4rem' },
            h('button.small', { onclick: () => playerDialog(p) }, 'Bearbeiten'),
            h('button.small.danger', { onclick: () => deletePlayer(p) }, 'Löschen'))),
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
      h('div.field', h('label', 'Verein / Team'), h('input', { name: 'club', value: p.club || '' })),
    ),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(p.id ? 'PUT' : 'POST', p.id ? `/api/players/${p.id}` : '/api/players', formData(form));
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

async function deletePlayer(p) {
  if (!confirm(`${p.name} wirklich löschen?`)) return;
  try { await api('DELETE', `/api/players/${p.id}`); render(); } catch (e) { toast(e.message); }
}

// ---------------- Wettbewerbe ----------------
const KIND = { tournament: 'Turnier', league: 'Liga' };
const FORMAT = { ko: 'K.-o.-System', roundrobin: 'Jeder gegen jeden' };
const CSTATUS = { draft: 'Entwurf', running: 'läuft', finished: 'abgeschlossen' };

async function viewCompetitions() {
  const comps = await api('GET', '/api/competitions');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Turniere & Ligen'),
      h('div.row', { style: 'gap:.5rem' },
        h('button.primary', { onclick: () => competitionDialog({ kind: 'tournament' }) }, '+ Turnier'),
        h('button.primary', { onclick: () => competitionDialog({ kind: 'league' }) }, '+ Liga'))),
    h('div.card', comps.length ? competitionTable(comps) : h('div.empty', 'Noch keine Turniere oder Ligen angelegt.')),
  );
}

function competitionTable(comps) {
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', 'Name'), h('th', 'Art'), h('th', 'Modus'), h('th', 'Datum'), h('th.r', 'Spieler'), h('th.r', 'Fortschritt'), h('th', 'Status'))),
    h('tbody', comps.map((c) => h('tr',
      h('td', h('a', { href: `#/competitions/${c.id}` }, h('strong', c.name))),
      h('td', KIND[c.kind]), h('td', `${FORMAT[c.format]} · ${c.start_score} · Best of ${c.legs_to_win * 2 - 1}`),
      h('td', fmtDate(c.date) || '–'), h('td.r.num', c.player_count),
      h('td.r.num', c.match_count ? `${c.finished_count}/${c.match_count}` : '–'),
      h('td', h('span.badge' + (c.status === 'running' ? '.pending' : c.status === 'finished' ? '.finished' : ''), CSTATUS[c.status])),
    ))),
  ));
}

function competitionDialog(c) {
  const locked = c.status && c.status !== 'draft';
  const isLeague = c.kind === 'league';
  const form = h('form',
    h('h2', c.id ? 'Bearbeiten' : isLeague ? 'Neue Liga' : 'Neues Turnier'),
    h('input', { type: 'hidden', name: 'kind', value: c.kind }),
    h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: c.name || '', required: true, autofocus: true })),
    h('div.fields',
      h('div.field', h('label', isLeague ? 'Saisonstart' : 'Datum'), h('input', { type: 'date', name: 'date', value: c.date || '' })),
      h('div.field', h('label', 'Ort'), h('input', { name: 'location', value: c.location || '' })),
    ),
    h('div.fields',
      !isLeague && h('div.field', h('label', 'Modus'), select('format', c.format || 'ko', [['ko', FORMAT.ko], ['roundrobin', FORMAT.roundrobin]], locked)),
      h('div.field', h('label', 'Spiel'), select('start_score', String(c.start_score || 501), [['301', '301'], ['501', '501'], ['701', '701']], locked)),
      h('div.field', h('label', 'Legs zum Sieg'), h('input', { type: 'number', name: 'legs_to_win', min: 1, max: 21, value: c.legs_to_win || 3, disabled: locked })),
    ),
    h('div.field', h('label.check', h('input', { type: 'checkbox', name: 'double_out', checked: c.double_out !== 0, disabled: locked }), 'Double Out')),
    isLeague && h('div.field', h('label.check', h('input', { type: 'checkbox', name: 'double_round', checked: !!c.double_round, disabled: locked }), 'Hin- und Rückrunde')),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const saved = await api(c.id ? 'PUT' : 'POST', c.id ? `/api/competitions/${c.id}` : '/api/competitions', formData(form));
      closeDialog();
      location.hash = `#/competitions/${saved.id}`;
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

function select(name, value, options, disabled) {
  return h('select', { name, disabled }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
}

async function viewCompetition(id) {
  const c = await api('GET', `/api/competitions/${id}`);
  const header = h('div.card',
    h('div.row.spread',
      h('div',
        h('div.muted', `${KIND[c.kind]} · ${FORMAT[c.format]}${c.double_round ? ' · Hin- & Rückrunde' : ''}`),
        h('h1', { style: 'margin:.2rem 0' }, c.name),
        h('div.muted', [c.start_score, c.double_out ? 'Double Out' : 'Single Out', `Best of ${c.legs_to_win * 2 - 1} Legs`, fmtDate(c.date), c.location].filter(Boolean).join(' · ')),
      ),
      h('div.row', { style: 'gap:.5rem' },
        h('span.badge' + (c.status === 'running' ? '.pending' : c.status === 'finished' ? '.finished' : ''), CSTATUS[c.status]),
        h('button.small', { onclick: () => competitionDialog(c) }, 'Bearbeiten'),
        h('button.small.danger', { onclick: () => deleteCompetition(c) }, 'Löschen')),
    ),
  );
  if (c.status === 'draft') return h('div.stack', h('a', { href: '#/competitions' }, '← Zurück'), header, await participantsEditor(c));

  const body = [];
  if (c.format === 'ko') body.push(h('div.card', h('h2', 'Turnierbaum'), bracket(c)));
  else {
    body.push(h('div.card', h('h2', 'Tabelle'), standingsTable(c.standings)));
    body.push(h('div.card', h('h2', c.kind === 'league' ? 'Spieltage' : 'Spielplan'), matchdays(c)));
  }
  if (c.status === 'finished' && c.format === 'ko') {
    const final = c.matches.find((m) => m.round === c.rounds);
    const champ = final && (final.winner_id === final.player1_id ? final.player1_name : final.player2_name);
    if (champ) body.unshift(h('div.card', { style: 'border-color:var(--accent)' }, h('h2', `🏆 Sieger: ${champ}`)));
  }
  return h('div.stack', h('a', { href: '#/competitions' }, '← Zurück'), header, ...body);
}

async function participantsEditor(c) {
  const players = await api('GET', '/api/players');
  const selected = c.players.map((p) => p.id);
  const list = h('ol', { style: 'margin:0;padding-left:1.4rem' });
  const counter = h('span.muted');
  function refreshList() {
    list.replaceChildren(...selected.map((pid) => h('li', players.find((p) => p.id === pid)?.name)));
    counter.textContent = `${selected.length} ausgewählt`;
  }
  const save = async () => {
    try { await api('PUT', `/api/competitions/${c.id}/players`, { playerIds: selected }); } catch (e) { toast(e.message); }
  };
  const pick = h('div.pick', players.map((p) => h('label',
    h('input', {
      type: 'checkbox', checked: selected.includes(p.id),
      onchange: (e) => {
        if (e.target.checked) selected.push(p.id); else selected.splice(selected.indexOf(p.id), 1);
        refreshList(); save();
      },
    }), p.name)));
  refreshList();
  const shuffle = h('input', { type: 'checkbox', checked: true });
  return h('div.grid', { style: 'grid-template-columns:2fr 1fr' },
    h('div.card',
      h('div.row.spread', h('h2', 'Teilnehmer wählen'), counter),
      players.length ? pick : h('p.muted', 'Bitte zuerst ', h('a', { href: '#/players' }, 'Spieler anlegen'), '.'),
    ),
    h('div.card',
      h('h2', c.format === 'ko' ? 'Setzliste' : 'Teilnehmer'),
      h('p.muted', { style: 'font-size:.85rem' }, c.format === 'ko' ? 'Reihenfolge der Auswahl = Setzung (Nr. 1 oben).' : 'Jeder spielt gegen jeden.'),
      list,
      h('hr', { style: 'border:0;border-top:1px solid var(--line);margin:1rem 0' }),
      h('label.check', shuffle, c.format === 'ko' ? 'Zufällig auslosen statt Setzliste' : 'Spielplan zufällig mischen'),
      h('button.primary', {
        style: 'width:100%;margin-top:.8rem',
        onclick: async () => {
          try {
            await api('POST', `/api/competitions/${c.id}/start`, { shuffle: shuffle.checked });
            toast('Spielplan erstellt', true);
            render();
          } catch (e) { toast(e.message); }
        },
      }, c.format === 'ko' ? 'Turnier starten & Baum erstellen' : 'Starten & Spielplan erstellen'),
    ),
  );
}

async function deleteCompetition(c) {
  if (!confirm(`„${c.name}“ inklusive aller Spiele löschen?`)) return;
  try { await api('DELETE', `/api/competitions/${c.id}`); location.hash = '#/competitions'; } catch (e) { toast(e.message); }
}

function matchRow(m, { showCompetition = true } = {}) {
  const n1 = playerName(m, 0); const n2 = playerName(m, 1);
  const w1 = m.winner_id && m.winner_id === m.player1_id;
  const w2 = m.winner_id && m.winner_id === m.player2_id;
  const showScore = m.status === 'live' || m.status === 'finished';
  const canPlay = m.status === 'pending' || m.status === 'live';
  return h('div',
    h('div.match-meta', statusBadge(m.status),
      showCompetition && m.competition_name && h('span', m.competition_name),
      m.board && h('span', `Board ${m.board}`),
      canPlay && h('a', { href: `/scorer#match=${m.id}`, target: '_blank', style: 'margin-left:auto' }, m.status === 'live' ? 'Im Scorer öffnen' : 'Spiel starten ▶')),
    h('div.match',
      h('div', { class: w1 ? 'win' : n1 ? '' : 'tbd' }, n1 || (m.status === 'bye' ? 'Freilos' : 'offen')),
      h('div.score', showScore ? `${m.legs1} : ${m.legs2}` : 'vs'),
      h('div.p2', { class: w2 ? 'win' : n2 ? '' : 'tbd' }, n2 || (m.status === 'bye' ? 'Freilos' : 'offen')),
    ),
  );
}

function bracket(c) {
  const rounds = [];
  for (let r = 1; r <= c.rounds; r++) {
    rounds.push(h('div.round',
      h('h3', roundName(r, c.rounds)),
      c.matches.filter((m) => m.round === r).map((m) => matchRow(m, { showCompetition: false }))));
  }
  return h('div.bracket', rounds);
}

function matchdays(c) {
  const byRound = new Map();
  for (const m of c.matches) {
    if (!byRound.has(m.round)) byRound.set(m.round, []);
    byRound.get(m.round).push(m);
  }
  return h('div.grid', [...byRound].map(([r, ms]) => h('div',
    h('h3', `${c.kind === 'league' ? 'Spieltag' : 'Runde'} ${r}`),
    h('div.matches', ms.map((m) => matchRow(m, { showCompetition: false }))))));
}

function standingsTable(rows) {
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', '#'), h('th', 'Spieler'), h('th.r', 'Sp'), h('th.r', 'S'), h('th.r', 'N'), h('th.r', 'Legs'), h('th.r', '+/-'), h('th.r', 'Ø'), h('th.r', 'Pkt'))),
    h('tbody', rows.map((r, i) => h('tr',
      h('td.num', i + 1), h('td', h('strong', r.name)), h('td.r.num', r.played), h('td.r.num', r.won), h('td.r.num', r.lost),
      h('td.r.num', `${r.legsFor}:${r.legsAgainst}`), h('td.r.num', (r.legDiff > 0 ? '+' : '') + r.legDiff),
      h('td.r.num', fmtAvg(r.average)), h('td.r.num', h('strong', r.points)),
    ))),
  ));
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
        h('thead', h('tr', h('th', 'Benutzername'), h('th', 'Rolle'), h('th', 'Angelegt'), h('th'))),
        h('tbody', users.map((u) => h('tr',
          h('td', h('strong', u.username), u.id === me.user.id && h('span.muted', ' (du)')),
          h('td', h('span.badge' + (u.role === 'admin' ? '.finished' : ''), ROLE_LABEL[u.role])),
          h('td', fmtDate(u.created_at)),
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
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(u.id ? 'PUT' : 'POST', u.id ? `/api/users/${u.id}` : '/api/users', formData(form));
      closeDialog();
      toast('Gespeichert', true);
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

async function deleteUser(u) {
  if (!confirm(`Benutzer ${u.username} löschen?`)) return;
  try { await api('DELETE', `/api/users/${u.id}`); render(); } catch (e) { toast(e.message); }
}
