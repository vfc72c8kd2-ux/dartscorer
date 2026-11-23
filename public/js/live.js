/* Live-Bereich: alle laufenden Spiele kompakt und in Echtzeit (Server-Sent Events). */
'use strict';

const root = document.getElementById('app');
const connBadge = document.getElementById('conn');
const FAV_KEY = 'dm_live_favs';
const live = new Map();     // id -> Spiel mit state
let upcoming = [];
let recent = [];
let favs = new Set();
try { favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY)) || []); } catch { /* egal */ }

const es = liveStream({
  snapshot: (s) => {
    live.clear();
    for (const g of s.live) live.set(g.id, g);
    upcoming = s.upcoming; recent = s.recent;
    render();
  },
  game: (g) => {
    if (g.status === 'live') live.set(g.id, g); else live.delete(g.id);
    // Begegnungsstand (Mannschaft) bei allen Spielen derselben Begegnung aktualisieren
    if (g.fixture_id) for (const o of live.values()) if (o.fixture_id === g.fixture_id) Object.assign(o, pick(g, ['fx_score1', 'fx_score2', 'fx_legs1', 'fx_legs2']));
    upcoming = upcoming.filter((x) => x.id !== g.id);
    recent = recent.filter((x) => x.id !== g.id);
    if (g.status === 'pending' || g.status === 'waiting') upcoming.push(g);
    if (g.status === 'finished') recent.unshift(g);
    recent = recent.slice(0, 30);
    render(g.id);
  },
  removed: ({ id }) => { live.delete(id); upcoming = upcoming.filter((x) => x.id !== id); recent = recent.filter((x) => x.id !== id); render(); },
});
es.onerror = () => { connBadge.textContent = 'VERBINDE…'; connBadge.classList.remove('live'); };
es.onopen = () => { connBadge.textContent = 'LIVE'; connBadge.classList.add('live'); };

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const boardSort = (a, b) => (a.board_name || '~').localeCompare(b.board_name || '~', 'de', { numeric: true }) || a.id - b.id;

function toggleFav(id) {
  if (favs.has(id)) favs.delete(id); else favs.add(id);
  try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs])); } catch { /* egal */ }
  render();
}

function render(changedId) {
  const games = [...live.values()];
  // Gruppieren: Mannschaftsbegegnung / Wettbewerb / freie Spiele; Favoriten zuerst
  const groups = new Map();
  if (games.some((g) => favs.has(g.id))) groups.set('fav', { title: '★ Favoriten', games: [] });
  for (const g of games.sort(boardSort)) {
    if (favs.has(g.id)) { groups.get('fav').games.push(g); continue; }
    const key = g.is_team ? `f${g.fixture_id}` : g.competition_id ? `c${g.competition_id}` : 'free';
    if (!groups.has(key)) {
      groups.set(key, g.is_team
        ? { title: `${g.team1_name} – ${g.team2_name}`, sub: `${g.fx_score1}:${g.fx_score2} (${g.fx_legs1}:${g.fx_legs2})`, extra: g.competition_name, games: [] }
        : { title: g.competition_name || 'Freie Spiele', games: [] });
    }
    groups.get(key).games.push(g);
  }

  root.replaceChildren(
    h('div.live-tools', h('h1', { style: 'margin:0' }, 'Live'), h('span.count', games.length === 1 ? '1 Spiel läuft' : `${games.length} Spiele laufen`)),
    games.length
      ? h('div', [...groups.values()].map((grp) => h('section.live-group',
        h('h2', grp.title, grp.sub && h('span', grp.sub), grp.extra && h('span.sub', grp.extra)),
        h('div.live-grid', grp.games.map((g) => card(g, g.id === changedId))))))
      : h('div.card.empty', 'Gerade läuft kein Spiel.'),
    h('div.cols',
      h('div.card', h('h2', 'Als Nächstes'), upcoming.length ? upcoming.slice(0, 15).map(miniRow) : h('p.muted', 'Keine offenen Spiele.')),
      h('div.card', h('h2', 'Ergebnisse'), recent.length ? recent.slice(0, 15).map(miniRow) : h('p.muted', 'Noch keine Ergebnisse.')),
    ),
  );
}

function card(g, flash) {
  const st = g.state;
  const leg = st.legs[st.legs.length - 1];
  const lastOf = (i) => [...leg.visits].reverse().find((v) => v.slot === i);
  const side = (i) => {
    const p = st.players[i];
    const turn = st.turn === i;
    const last = lastOf(i);
    const lastEl = h('span.last' + (last && last.bust ? '.bust' : ''), last ? last.score : '');
    const dot = turn ? h('span.dot', { title: 'am Wurf' }) : h('span');
    return h('div.lc-side' + (i ? '.b' : '.a') + (turn ? '.turn' : ''),
      h('div.lc-name' + (g.sides[i].length > 1 ? '.dbl' : ''), sideName(g, i, p.thrower, turn)),
      h('div.lc-score', i === 0 ? [lastEl, h('span.rest', p.remaining), dot] : [dot, h('span.rest', p.remaining), lastEl]),
      h('div.lc-co', turn && p.suggestion ? p.suggestion.join(' ') : ''),
    );
  };
  const [p0, p1] = st.players;
  const stat = (label, val, cls = '') => h('div' + cls, label, h('b', val));
  return h('div.lc' + (flash ? '.flash' : ''),
    h('div.lc-head',
      h('span.board', g.board_name || '–'),
      h('span.bo', bestOf(g)),
      h('button.star' + (favs.has(g.id) ? '.on' : ''), { title: 'Favorit', onclick: () => toggleFav(g.id) }, favs.has(g.id) ? '★' : '☆')),
    g.label !== 'Freies Spiel' && h('div.lc-label', g.label),
    h('div.lc-body', side(0), side(1)),
    h('div.lc-foot',
      stat('Darts', p0.dartsInLeg), stat('Avg', p0.average.toFixed(1)), stat('Legs', p0.legsWon, '.legs'),
      stat('Legs', p1.legsWon, '.legs'), stat('Avg', p1.average.toFixed(1)), stat('Darts', p1.dartsInLeg)),
  );
}

/** Name(n) einer Seite; im Doppel ist der aktuelle Werfer unterstrichen. */
function sideName(g, i, thrower, turn) {
  const ps = g.sides[i];
  if (ps.length < 2) return g.names[i];
  return ps.map((p, k) => h('span' + (k === thrower && turn ? '.thr' : k === thrower ? '' : '.oth'), p.name));
}

function miniRow(g) {
  const fin = g.status === 'finished';
  return h('div.mini',
    h('span.bd', g.board_name || ''),
    h('span', { class: fin && g.winner_side === 0 ? 'w' : '' }, g.names[0]),
    h('span.sc', fin ? `${g.legs1}:${g.legs2}` : 'vs'),
    h('span.r', { class: fin && g.winner_side === 1 ? 'w' : '' }, g.names[1]),
    h('span.lbl', [g.competition_name, g.is_team ? `${g.team1_name} – ${g.team2_name}` : null, g.label !== 'Freies Spiel' ? g.label : null].filter(Boolean).join(' · ')),
  );
}
