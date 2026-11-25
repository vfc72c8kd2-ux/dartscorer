/* Live-Bereich: alle laufenden Spiele kompakt und in Echtzeit (Server-Sent Events). */
'use strict';

const root = document.getElementById('app');
const connBadge = document.getElementById('conn');
const FAV_KEY = 'dm_live_favs';
const live = new Map();     // id -> Spiel mit state
const CHECK_MS = 5000;      // so lange steht „CHECK“ nach einem gewonnenen Leg
const checks = new Map();   // id -> { slot, score, darts, leg, visitId, timer }
// TV-Modus (/live?tv): ganzer Bildschirm, Kacheln füllen den Fernseher je nach Anzahl der Spiele
const TV = new URLSearchParams(location.search).has('tv');
if (TV) document.body.classList.add('tv');
let nextUp = [];           // je Board die nächste Begegnung (wie am Tablet)
let favs = new Set();
try { favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY)) || []); } catch { /* egal */ }

const es = liveStream({
  snapshot: (s) => {
    live.clear();
    for (const g of s.live) live.set(g.id, g);
    nextUp = s.next || [];
    render();
  },
  boards: () => refreshNext(),
  game: (g) => {
    trackCheck(g);
    if (g.status === 'live' || (g.status === 'finished' && checks.has(g.id))) live.set(g.id, g); else live.delete(g.id);
    // Begegnungsstand (Mannschaft) bei allen Spielen derselben Begegnung aktualisieren
    if (g.fixture_id) for (const o of live.values()) if (o.fixture_id === g.fixture_id) Object.assign(o, pick(g, ['fx_score1', 'fx_score2', 'fx_legs1', 'fx_legs2']));
    render(g.id);
    refreshNext();
  },
  removed: ({ id }) => { live.delete(id); render(); },
});
es.onerror = () => { connBadge.textContent = 'VERBINDE…'; connBadge.classList.remove('live'); };
es.onopen = () => { connBadge.textContent = 'live'; connBadge.classList.add('live'); };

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

// Nächste Begegnungen nachladen (gebündelt, weil oft mehrere Ereignisse kurz hintereinander kommen)
let nextTimer = null;
function refreshNext() {
  clearTimeout(nextTimer);
  nextTimer = setTimeout(async () => {
    try {
      const res = await fetch('/api/live/next');
      if (res.ok) { nextUp = await res.json(); render(); }
    } catch { /* offline */ }
  }, 300);
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const boardSort = (a, b) => (a.board_name || '~').localeCompare(b.board_name || '~', 'de', { numeric: true }) || a.id - b.id;

function toggleFav(id) {
  if (favs.has(id)) favs.delete(id); else favs.add(id);
  try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs])); } catch { /* egal */ }
  render();
}

function render(changedId) {
  if (TV) return renderTV(changedId);
  const games = [...live.values()];
  // Gruppieren: Mannschaftsbegegnung / Wettbewerb / freie Spiele; Favoriten zuerst
  const groups = new Map();
  if (games.some((g) => favs.has(g.id))) groups.set('fav', { title: 'Favoriten', games: [] });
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
    // Als Nächstes an den Boards: eigene Kästen im selben Raster wie die laufenden Spiele (wie im TV-Modus)
    nextUp.length ? h('section.live-group.nx-section', h('h2', 'Als Nächstes an den Boards'),
      h('div.live-grid', [...nextUp].sort(boardSort).map(nextCard))) : '',
    games.length
      ? h('div', [...groups.values()].map((grp) => h('section.live-group',
        h('h2', grp.title, grp.sub && h('span', grp.sub), grp.extra && h('span.sub', grp.extra)),
        h('div.live-grid', grp.games.map((g) => card(g, g.id === changedId))))))
      : h('div.card.empty', 'Gerade läuft kein Spiel.'));
}

// ---------------- TV-Modus ----------------
let lastTvChanged = null;
function renderTV(changedId) {
  lastTvChanged = changedId;
  const games = [...live.values()].sort(boardSort);
  const head = h('div.tv-head',
    h('span.tv-brand', 'Dart Live'),
    h('span.tv-count', [games.length === 1 ? '1 Spiel läuft' : `${games.length} Spiele laufen`,
      nextUp.length ? `${nextUp.length} als Nächstes` : null].filter(Boolean).join(', ')),
    h('span.tv-clock', new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })));
  // Laufende Spiele und nächste Begegnungen als gleich große Kacheln, nach Board sortiert
  const nat = (a, b) => (a || '~').localeCompare(b || '~', 'de', { numeric: true });
  const tiles = [
    ...games.map((g) => ({ board: g.board_name, order: 0, el: () => card(g, g.id === changedId) })),
    ...nextUp.map((n) => ({ board: n.board_name, order: 1, el: () => nextCard(n) })),
  ].sort((a, b) => nat(a.board, b.board) || a.order - b.order);
  if (!tiles.length) {
    root.replaceChildren(head, h('div.tv-empty', 'Gerade läuft kein Spiel'));
    return;
  }
  // Raster wählen, bei dem die Restzahl am größten wird (die Spieler stehen nebeneinander, Kachel ideal ca. 2 : 1)
  const W = window.innerWidth;
  const H = window.innerHeight - Math.round(window.innerHeight * 0.06);
  const gap = Math.round(window.innerHeight * 0.03); // deutlicher Abstand zwischen den Begegnungen
  // Schriftgröße je Kachel (alle Maße in em darauf bezogen) und Rest so groß wie möglich:
  // drei Ziffern müssen in eine Kachelhälfte passen, und unter Kopf, Schreiber, Name, Checkout-Weg und Statistik
  // bleibt die restliche Höhe. Daneben (außen) steht die letzte Aufnahme in gut einem Drittel der Größe, innen der
  // Punkt „Anwurf“; beide Seitenspalten sind gleich breit, damit der Rest genau mittig unter dem Namen steht.
  const measure = (tw, th) => {
    const unit = Math.max(8, Math.min(tw / 30, th / 22));
    const half = tw / 2 - unit * 1.8;
    return { unit, half, rest: Math.max(24, Math.min(unit * 9, half / 3.5, th - unit * 12)) };
  };
  // Von vielen Spalten zu wenigen; eine andere Aufteilung nur, wenn der Rest deutlich (3 %) größer wird
  // (so bleiben z. B. 3 Spiele als 2 × 2 statt drei schmaler Streifen übereinander)
  let best = null;
  for (let cols = tiles.length; cols >= 1; cols--) {
    // Zwei Spiele: nebeneinander, Kacheln so groß wie bei vier Spielen (2 × 2), senkrecht mittig (Wunsch)
    const rows = tiles.length === 2 ? 2 : Math.ceil(tiles.length / cols);
    const tw = (W - gap * (cols + 1)) / cols;
    const th = (H - gap * (rows + 1)) / rows;
    const m = measure(tw, th);
    if (tiles.length === 2 && cols !== 2) continue;
    if (!best || m.rest > best.rest * 1.03) best = { cols, rows, tw, th, ...m };
  }
  const { unit, half, rest } = best;
  const last = Math.max(12, rest * 0.34);
  const check = Math.max(18, Math.min(rest * 0.6, half / 4.2));
  // Namen auf den „Nächstes Spiel“-Kacheln: so groß, wie Breite und Höhe es erlauben
  const nextName = Math.max(14, Math.min(unit * 3.4, best.tw / 15, (best.th - unit * 9) / 3.4));
  const grid = h('div.tv-grid', {
    style: `grid-template-columns: repeat(${best.cols}, minmax(0, 1fr)); grid-template-rows: ${tiles.length === 2 ? `${Math.floor(best.th)}px; align-content: center` : `repeat(${best.rows}, minmax(0, 1fr))`}; gap: ${gap}px; padding: ${gap}px; font-size: ${unit}px; --rest: ${Math.round(rest)}px; --last: ${Math.round(last)}px; --check: ${Math.round(check)}px; --next-name: ${Math.round(nextName)}px; height: ${H}px`,
  }, tiles.map((t) => t.el()));
  // Ungerade Anzahl in zwei Spalten (3, 5, 7 …): die letzte Kachel steht mittig in ihrer Reihe (Wunsch), gleich groß wie die anderen
  if (best.cols === 2 && tiles.length > 1 && tiles.length % 2 === 1) {
    const lastTile = grid.children[tiles.length - 1];
    lastTile.style.gridColumn = '1 / -1';
    lastTile.style.justifySelf = 'center';
    lastTile.style.width = `${Math.floor(best.tw)}px`;
  }
  root.replaceChildren(head, grid);
  // Sicherheitsnetz: Passt eine Kachel nicht (z. B. mit Ausbullen-Streifen oder Checkout-Weg),
  // wird nur in dieser Kachel die Restzahl verkleinert, bis nichts mehr abgeschnitten ist.
  for (const tile of grid.querySelectorAll('.lc:not(.nt)')) {
    const sides = [...tile.querySelectorAll('.lc-side')];
    const body = tile.querySelector('.lc-body');
    const cut = (s) => {
      const box = body.getBoundingClientRect();
      if ([...s.children].some((ch) => { const r = ch.getBoundingClientRect(); return r.bottom > box.bottom + 1 || r.top < box.top - 1; })) return true;
      // zu breit (Rest und letzte Aufnahme nebeneinander)
      return s.scrollWidth > s.clientWidth + 3 || [...s.querySelectorAll('.rest')].some((e) => e.scrollWidth > e.clientWidth + 3);
    };
    let r = rest;
    let c = check;
    while (r > 24 && sides.some(cut)) {
      r *= 0.92; c *= 0.92;
      tile.style.setProperty('--rest', `${Math.round(r)}px`);
      tile.style.setProperty('--last', `${Math.round(Math.max(12, r * 0.34))}px`);
      tile.style.setProperty('--check', `${Math.round(c)}px`);
    }
  }
}

/** Kachel „Nächstes Spiel“ (Live und TV) – im TV so groß wie ein laufendes Spiel. */
function nextCard(n) {
  return h('div.lc.nt',
    h('div.lc-head',
      h('span.board', n.board_name),
      h('span.bo', [n.competition_name || 'Freies Spiel', n.is_team && `${n.team1_name} – ${n.team2_name}`, n.label !== 'Freies Spiel' && n.label].filter(Boolean).join(', ')),
      h('span')),
    h('div.nt-tag', n.after ? 'Danach an diesem Board' : 'Nächstes Spiel'),
    h('div.nt-body',
      h('div.nt-name', n.names[0]),
      h('div.nt-vs', 'gegen'),
      h('div.nt-name', n.names[1])),
    n.marker_name ? h('div.lc-marker.nt-marker', 'Schreiber: ', h('b', n.marker_name))
      : n.competition_name ? h('div.lc-marker.nt-marker', 'Schreiber: ', h('b', 'selbst')) : '',
    h('div.nt-foot', n.after ? 'Nach dem laufenden Spiel bereithalten' : `Bitte an ${n.board_name}`));
}

if (TV) {
  let t = null;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => renderTV(lastTvChanged), 150); });
  setInterval(() => { const c = document.querySelector('.tv-clock'); if (c) c.textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }, 15000);
  // Mauszeiger nur ausblenden, wenn die Maus eine Weile still ist (Fernseher wird mit der Maus bedient)
  let idle = null;
  const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 3000); };
  document.addEventListener('mousemove', wake);
  wake();
  // Klick/Tipp → Vollbild (nicht, wenn die Ansicht in der Fernseher-Startseite /tv eingebettet ist)
  if (window.top === window) document.addEventListener('click', () => {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
  });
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
          h('div.lc-check', chk.bull ? 'Bull' : 'Check'),
          h('div.lc-co', chk.bull ? `Ausbullen gewonnen, ${legDarts} Darts im Leg` : `${chk.score} mit ${chk.darts} Dart${chk.darts > 1 ? 's' : ''}, ${legDarts} im Leg`));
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
    // Weißer Punkt bleibt fest beim Spieler mit Anwurf im laufenden Leg (wer dran ist, zeigt der grüne Rahmen)
    const dot = st.legStarter === i ? h('span.dot', { title: 'Anwurf' }) : h('span');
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
      h('span.bo', TV ? [g.competition_name || 'Freies Spiel', g.is_team && `${g.team1_name} – ${g.team2_name} ${g.fx_score1}:${g.fx_score2}`, g.label !== 'Freies Spiel' && g.label, bestOf(g)].filter(Boolean).join(', ') : bestOf(g)),
      TV ? h('span') : h('button.star' + (favs.has(g.id) ? '.on' : ''), { title: 'Favorit', onclick: () => toggleFav(g.id) }, favs.has(g.id) ? '★' : '☆')),
    !TV && g.label !== 'Freies Spiel' && h('div.lc-label', g.label),
    g.marker_name && h('div.lc-marker', 'Schreiber: ', h('b', g.marker_name)),
    !g.marker_name && g.fixture_id && h('div.lc-marker', 'Schreiber: ', h('b', 'selbst')),
    st.bullOff && !chk && h('div.lc-bull', `Ausbullen: beide haben ${st.bullAfter} Darts`),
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
