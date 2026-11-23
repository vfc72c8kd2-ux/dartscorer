/* Live-Bereich: alle laufenden Spiele kompakt und in Echtzeit (Server-Sent Events). */
'use strict';

const root = document.getElementById('app');
const connBadge = document.getElementById('conn');
const FAV_KEY = 'dm_live_favs';
const live = new Map();     // id -> Spiel mit state
const CHECK_MS = 5000;      // so lange steht „CHECK“ nach einem gewonnenen Leg
const checks = new Map();   // id -> { slot, score, darts, leg, visitId, timer }
let favs = new Set();
try { favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY)) || []); } catch { /* egal */ }

const es = liveStream({
  snapshot: (s) => {
    live.clear();
    for (const g of s.live) live.set(g.id, g);
    render();
  },
  game: (g) => {
    trackCheck(g);
    if (g.status === 'live' || (g.status === 'finished' && checks.has(g.id))) live.set(g.id, g); else live.delete(g.id);
    // Begegnungsstand (Mannschaft) bei allen Spielen derselben Begegnung aktualisieren
    if (g.fixture_id) for (const o of live.values()) if (o.fixture_id === g.fixture_id) Object.assign(o, pick(g, ['fx_score1', 'fx_score2', 'fx_legs1', 'fx_legs2']));
    render(g.id);
  },
  removed: ({ id }) => { live.delete(id); render(); },
});
es.onerror = () => { connBadge.textContent = 'VERBINDE…'; connBadge.classList.remove('live'); };
es.onopen = () => { connBadge.textContent = 'LIVE'; connBadge.classList.add('live'); };

/** War die letzte Aufnahme ein Checkout? Dann das Leg kurz als „CHECK“ anzeigen. */
function trackCheck(g) {
  const lv = g.state.lastVisit;
  const leg = lv && g.state.legs.find((l) => l.number === lv.leg);
  const isCheck = lv && !lv.bust && leg && leg.winner === lv.slot && leg.visits.length && leg.visits[leg.visits.length - 1].id === lv.id;
  const prev = checks.get(g.id);
  if (isCheck) {
    if (prev && prev.visitId === lv.id) return;
    if (prev) clearTimeout(prev.timer);
    const c = { slot: lv.slot, score: lv.score, darts: lv.darts, leg: lv.leg, visitId: lv.id, bull: !!lv.bull };
    c.timer = setTimeout(() => {
      checks.delete(g.id);
      const cur = live.get(g.id);
      if (cur && cur.status !== 'live') live.delete(g.id);
      render();
    }, CHECK_MS);
    checks.set(g.id, c);
  } else if (prev) {
    // z. B. Checkout per Undo zurückgenommen
    clearTimeout(prev.timer);
    checks.delete(g.id);
  }
}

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
      : h('div.card.empty', 'Gerade läuft kein Spiel.'));
}

function card(g, flash) {
  const st = g.state;
  const chk = checks.get(g.id);
  // Während „CHECK“ angezeigt wird, das gerade beendete Leg zeigen
  const leg = chk ? st.legs.find((l) => l.number === chk.leg) : st.legs[st.legs.length - 1];
  const lastOf = (i) => [...leg.visits].reverse().find((v) => v.slot === i);
  const side = (i) => {
    const p = st.players[i];
    if (chk) {
      const last = lastOf(i);
      const legDarts = leg.visits.filter((v) => v.slot === i).reduce((n, v) => n + v.darts, 0);
      if (i === chk.slot) {
        return h('div.lc-side.checked' + (i ? '.b' : '.a'),
          h('div.lc-name' + (g.sides[i].length > 1 ? '.dbl' : ''), sideName(g, i, -1, false)),
          h('div.lc-check', chk.bull ? 'BULL' : 'CHECK'),
          h('div.lc-co', chk.bull ? `Ausbullen gewonnen · ${legDarts} Darts im Leg` : `${chk.score} · ${chk.darts} Dart${chk.darts > 1 ? 's' : ''} · ${legDarts} im Leg`));
      }
      const rem = last ? last.remaining : g.start_score;
      return h('div.lc-side' + (i ? '.b' : '.a'),
        h('div.lc-name' + (g.sides[i].length > 1 ? '.dbl' : ''), sideName(g, i, -1, false)),
        h('div.lc-score', h('span'), h('span.rest', rem), h('span')),
        h('div.lc-co', ''));
    }
    const turn = st.turn === i;
    const last = lastOf(i);
    const lastEl = h('span.last' + (last && last.bust ? '.bust' : ''), last ? last.score : '');
    const dot = turn ? h('span.dot', { title: 'am Wurf' }) : h('span');
    const rest = h('span.rest', { class: restClass(p.remaining, g.double_out) }, p.remaining);
    return h('div.lc-side' + (i ? '.b' : '.a') + (turn ? '.turn' : ''),
      h('div.lc-name' + (g.sides[i].length > 1 ? '.dbl' : ''), sideName(g, i, p.thrower, turn)),
      h('div.lc-score', i === 0 ? [lastEl, rest, dot] : [dot, rest, lastEl]),
      h('div.lc-co', turn && p.suggestion ? p.suggestion.join(' ') : ''),
    );
  };
  const [p0, p1] = st.players;
  const legDarts = (i) => (chk ? leg.visits.filter((v) => v.slot === i).reduce((n, v) => n + v.darts, 0) : st.players[i].dartsInLeg);
  const stat = (label, val, cls = '') => h('div' + cls, label, h('b', val));
  return h('div.lc' + (flash && !chk ? '.flash' : ''),
    h('div.lc-head',
      h('span.board', g.board_name || '–'),
      h('span.bo', bestOf(g)),
      h('button.star' + (favs.has(g.id) ? '.on' : ''), { title: 'Favorit', onclick: () => toggleFav(g.id) }, favs.has(g.id) ? '★' : '☆')),
    g.label !== 'Freies Spiel' && h('div.lc-label', g.label),
    g.marker_name && h('div.lc-marker', '✎ Schreiber: ', h('b', g.marker_name)),
    st.bullOff && !chk && h('div.lc-bull', `🎯 AUSBULLEN – beide ${st.bullAfter} Darts`),
    h('div.lc-body', side(0), side(1)),
    h('div.lc-foot',
      stat('Darts', legDarts(0)), stat('Avg', p0.average.toFixed(1)), stat('Legs', p0.legsWon, '.legs'),
      stat('Legs', p1.legsWon, '.legs'), stat('Avg', p1.average.toFixed(1)), stat('Darts', legDarts(1))),
  );
}

/** Name(n) einer Seite; im Doppel ist der aktuelle Werfer unterstrichen. */
function sideName(g, i, thrower, turn) {
  const ps = g.sides[i];
  if (ps.length < 2) return g.names[i];
  return ps.map((p, k) => h('span' + (k === thrower && turn ? '.thr' : k === thrower ? '' : '.oth'), p.name));
}
