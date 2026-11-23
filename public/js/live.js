/* Live-Bereich: laufende Spiele in Echtzeit via Server-Sent Events. */
'use strict';

const root = document.getElementById('app');
const connBadge = document.getElementById('conn');
const live = new Map();     // id -> Match mit state
let upcoming = [];
let recent = [];

const es = liveStream({
  snapshot: (s) => {
    live.clear();
    for (const m of s.live) live.set(m.id, m);
    upcoming = s.upcoming; recent = s.recent;
    render();
  },
  match: (m) => {
    if (m.status === 'live') live.set(m.id, m); else live.delete(m.id);
    upcoming = upcoming.filter((x) => x.id !== m.id);
    recent = recent.filter((x) => x.id !== m.id);
    if (m.status === 'pending') upcoming.push(m);
    if (m.status === 'finished') recent.unshift(m);
    recent = recent.slice(0, 20);
    render(m.id);
  },
  removed: ({ id }) => { live.delete(id); upcoming = upcoming.filter((x) => x.id !== id); recent = recent.filter((x) => x.id !== id); render(); },
});
es.onerror = () => { connBadge.textContent = 'VERBINDE…'; connBadge.classList.remove('live'); };
es.onopen = () => { connBadge.textContent = 'LIVE'; connBadge.classList.add('live'); };

function render(changedId) {
  const cards = [...live.values()].sort((a, b) => a.id - b.id).map((m) => liveCard(m, m.id === changedId));
  root.replaceChildren(
    h('h1', 'Laufende Spiele'),
    cards.length ? h('div.live-grid', cards) : h('div.card.empty', 'Gerade läuft kein Spiel.'),
    h('div.cols',
      h('div.card', h('h2', 'Als Nächstes'), upcoming.length ? h('div.matches', upcoming.slice(0, 10).map(simpleRow)) : h('p.muted', 'Keine offenen Spiele.')),
      h('div.card', h('h2', 'Ergebnisse'), recent.length ? h('div.matches', recent.slice(0, 10).map(simpleRow)) : h('p.muted', 'Noch keine Ergebnisse.')),
    ),
  );
}

function liveCard(m, flash) {
  const st = m.state;
  const names = [m.player1_name, m.player2_name];
  const leg = st.legs[st.legs.length - 1];
  const last = [...leg.visits].reverse();
  const row = (i) => {
    const p = st.players[i];
    return h('div.lm-row' + (st.turn === i ? '.turn' : ''),
      h('div.nm', h('span.t', names[i])),
      h('div.lg', p.legsWon),
      h('div.rs', p.remaining),
      h('div.sub',
        h('span', 'Ø ', h('b', fmtAvg(p.average))),
        h('span', 'Darts ', h('b', p.dartsInLeg)),
        p.count180 > 0 && h('span', '180er ', h('b', p.count180)),
        p.suggestion && st.turn === i && h('span.co', p.suggestion.join(' '))),
    );
  };
  const lastVisit = last[0];
  return h('div.lm' + (flash ? '.flash' : ''),
    h('div.lm-head', statusBadge('live'), h('span', m.competition_name || 'Freies Spiel'), m.board && h('span', `Board ${m.board}`),
      h('span.sp', `${m.start_score} · Best of ${m.legs_to_win * 2 - 1} · Leg ${st.currentLeg}`)),
    row(0), row(1),
    h('div.lm-last', lastVisit
      ? [names[lastVisit.slot], ': ', h('b', lastVisit.bust ? `${lastVisit.score} (Bust)` : lastVisit.score)]
      : 'Leg beginnt …'),
  );
}

function simpleRow(m) {
  const fin = m.status === 'finished';
  return h('div',
    h('div.match-meta', m.competition_name || 'Freies Spiel', m.board && `· Board ${m.board}`),
    h('div.match',
      h('div', { class: fin && m.winner_id === m.player1_id ? 'win' : '' }, m.player1_name || 'offen'),
      h('div.score', fin ? `${m.legs1} : ${m.legs2}` : 'vs'),
      h('div.p2', { class: fin && m.winner_id === m.player2_id ? 'win' : '' }, m.player2_name || 'offen')));
}
