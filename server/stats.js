'use strict';
/* Öffentliche Statistiken: Spieldetails, Highlights (Bestleistungen) und Rangliste der Spieler. Teil von server/service.js. */
const Darts = require('../shared/darts');

function createStats({
  q, getComp, getFx, getGame, getCompetition, listCompetitions, notFound,
}) {
  // =====================================================================
  // Statistiken (öffentlich)
  // =====================================================================
  /** Spieldetails ohne Geräte-IDs: Statistik je Seite und jedes Leg. */
  function gameDetail(id) {
    const g = getGame(id);
    const legs = g.state.legs.map((l) => {
      const fin = l.visits[l.visits.length - 1];
      const raw = fin && g.visits.find((v) => v.id === fin.id);
      return {
        number: l.number, starter: l.starter, winner: l.winner, bull: !!l.bull,
        darts: [0, 1].map((i) => l.visits.filter((v) => v.slot === i).reduce((n, v) => n + v.darts, 0)),
        finish: l.winner != null && !l.bull ? fin.score : null,
        bullFinish: !!(raw && raw.bull_finish),
        visits: l.visits.map((v) => ({ slot: v.slot, score: v.score, bust: v.bust, remaining: v.remaining, darts: v.darts, bull: !!v.bull })),
      };
    });
    const { visits, ...rest } = g;
    // Highlights des Spiels (wie in den Bestleistungen), für die Liste im Spiel-Fenster
    const r = recordsOf([q('SELECT * FROM games WHERE id=?').get(id)]);
    const highlights = ['highscore', 'highfinish', 'bullfinish', 'shortgame'].flatMap((kind) => r[kind].map((e) => ({ kind, value: e.value, side: e.side, name: e.name })));
    return { ...rest, legs, highlights };
  }

  /** Öffentliche Liste der gestarteten Wettbewerbe. */
  function publicCompetitions() {
    return listCompetitions().filter((c) => c.status !== 'draft');
  }

  function publicCompetition(id) {
    const c = getCompetition(id);
    if (c.status === 'draft') throw notFound('Wettbewerb');
    // Highlights je Spiel und Seite (Stern in der Spieleliste und im K.-o.-Baum, Nutzerwunsch 17.12.2026)
    const r = records(id);
    const byGame = new Map();
    for (const kind of ['highscore', 'highfinish', 'bullfinish', 'shortgame']) {
      for (const e of r[kind]) {
        if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
        byGame.get(e.game_id).push({ kind, value: e.value, side: e.side, name: e.name });
      }
    }
    for (const f of c.fixtures) for (const g of f.games) g.highlights = byGame.get(g.id) || [];
    return c;
  }

  /**
   * Bestleistungen eines Wettbewerbs:
   *  shortgame  – gewonnene Legs mit 9–18 Darts
   *  highscore  – Aufnahmen 171, 174, 177, 180
   *  highfinish – Checkouts ab 100
   *  bullfinish – Checkouts mit dem letzten Dart im Bull
   * Im Doppel zählt der Spieler, der geworfen hat.
   */
  function records(compId) {
    getComp(compId);
    return recordsOf(q(`SELECT g.* FROM games g JOIN fixtures f ON f.id=g.fixture_id WHERE f.competition_id=? AND g.status IN ('live','finished')`).all(compId));
  }

  /** Highlights einer Begegnung (Spielbericht, z. B. zum Übertragen nach 3K): wie die Bestleistungen, mit Spiel-Nr. und Seite. */
  function fixtureHighlights(fxId) {
    if (!getFx(fxId)) throw notFound('Begegnung');
    return recordsOf(q(`SELECT * FROM games WHERE fixture_id=? AND status IN ('live','finished') ORDER BY game_no`).all(fxId));
  }

  /**
   * Geht die Aufnahmen eines Spiels einmal durch und liefert zu jeder: Werfer, Rest vorher, Punkte, Darts der Seite im Leg,
   * Checkout ja/nein. Grundlage für Highlights und Rangliste (eine Stelle für die Werfer-Regel im Doppel).
   */
  function visitDetails(g) {
    const sides = [[g.a1, g.a2].filter(Boolean), [g.b1, g.b2].filter(Boolean)];
    const legs = new Map(); // „Leg:Seite“ → { n Aufnahmen, darts, rest }
    const out = [];
    for (const v of q('SELECT * FROM visits WHERE game_id=? ORDER BY id').all(g.id)) {
      if (v.bull) continue;
      const key = `${v.leg}:${v.slot}`;
      if (!legs.has(key)) legs.set(key, { n: 0, darts: 0, rest: g.start_score });
      const l = legs.get(key);
      const side = sides[v.slot];
      // Werfer: am Tablet ausgewählt (Doppel-Highlights), sonst abwechselnd; im nächsten Leg beginnt der andere Partner
      const pid = side.length > 1 ? (side.includes(v.thrower) ? v.thrower : side[(l.n + v.leg - 1) % 2]) : side[0];
      const before = l.rest;
      const points = v.bust ? 0 : v.score;
      const nth = l.n++;
      l.darts += v.darts;
      l.rest -= points;
      out.push({ v, side, pid, nth, before, points, legDarts: l.darts, checkout: !v.bust && l.rest === 0 });
    }
    return out;
  }

  function recordsOf(games) {
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const out = { shortgame: [], highscore: [], highfinish: [], bullfinish: [] };
    for (const g of games) {
      for (const { v, side, pid, legDarts, checkout } of visitDetails(g)) {
        const entry = { player_id: pid, name: names.get(pid), game_id: g.id, game_no: g.game_no, side: v.slot };
        if (!v.bust && v.score >= 171) out.highscore.push({ ...entry, value: v.score });
        if (!checkout) continue;
        if (v.score >= 100) out.highfinish.push({ ...entry, value: v.score });
        if (v.bull_finish) out.bullfinish.push({ ...entry, value: v.score });
        if (legDarts <= 18) out.shortgame.push({ ...entry, player_id: side[0], name: side.map((p) => names.get(p)).join(' / '), value: legDarts });
      }
    }
    out.highscore.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.highfinish.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.bullfinish.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.shortgame.sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
    return out;
  }

  /**
   * Spielerstatistik eines Wettbewerbs (Rangliste). phase: 'alle' | 'gruppe' | 'ko'.
   * Im Doppel zählen Aufnahmen für den Spieler, der geworfen hat; Spiele/Siege für beide Partner.
   */
  function playerStats(compId, phase = 'alle') {
    getComp(compId);
    const stages = phase === 'gruppe' ? ['group', 'league'] : phase === 'ko' ? ['ko', 'consolation'] : ['group', 'league', 'ko', 'consolation'];
    const games = q(`SELECT g.* FROM games g JOIN fixtures f ON f.id=g.fixture_id
      WHERE f.competition_id=? AND f.stage IN (${stages.map(() => '?').join(',')}) AND g.status IN ('live','finished')`).all(compId, ...stages);
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const stats = new Map();
    const get = (pid) => {
      if (!stats.has(pid)) {
        stats.set(pid, { player_id: pid, name: names.get(pid), games: 0, won: 0, legsWon: 0, legsLost: 0, points: 0, darts: 0,
          f9Points: 0, f9Darts: 0, count180: 0, count171: 0, count140: 0, count100: 0, highFinish: 0, bestLeg: null, checkouts: 0, attempts: 0 });
      }
      return stats.get(pid);
    };
    for (const g of games) {
      const sides = [[g.a1, g.a2].filter(Boolean), [g.b1, g.b2].filter(Boolean)];
      if (g.status === 'finished') {
        sides.forEach((s, i) => s.forEach((pid) => {
          const st = get(pid);
          st.games++;
          if (g.winner_side === i) st.won++;
          st.legsWon += i === 0 ? g.legs1 : g.legs2;
          st.legsLost += i === 0 ? g.legs2 : g.legs1;
        }));
      }
      for (const { v, side: s, pid, nth: k, before, points: pts, legDarts, checkout } of visitDetails(g)) {
        const st = get(pid);
        st.points += pts;
        st.darts += v.darts;
        // First 9: die ersten drei eigenen Aufnahmen des Spielers im Leg
        const own = s.length > 1 ? Math.floor(k / 2) : k;
        if (own < 3) { st.f9Points += pts; st.f9Darts += v.darts; }
        // Jede Aufnahme zählt in genau einem Bereich: 180 · 171–179 · 140–170 · 100–139
        if (pts === 180) st.count180++;
        else if (pts >= 171) st.count171++;
        else if (pts >= 140) st.count140++;
        else if (pts >= 100) st.count100++;
        if (Darts.isCheckoutPossible(before, !!g.double_out)) st.attempts++;
        if (checkout) {
          st.checkouts++;
          st.highFinish = Math.max(st.highFinish, pts);
          for (const p of s) { const ps = get(p); if (ps.bestLeg === null || legDarts < ps.bestLeg) ps.bestLeg = legDarts; }
        }
      }
    }
    const r1 = (n) => Math.round(n * 10) / 10;
    return [...stats.values()]
      .map((s) => ({
        player_id: s.player_id, name: s.name, games: s.games, won: s.won, legsWon: s.legsWon, legsLost: s.legsLost,
        average: s.darts ? r1((s.points / s.darts) * 3) : 0,
        first9: s.f9Darts ? r1((s.f9Points / s.f9Darts) * 3) : 0,
        count180: s.count180, count171: s.count171, count140: s.count140, count100: s.count100,
        highFinish: s.highFinish, bestLeg: s.bestLeg, checkouts: s.checkouts, attempts: s.attempts,
        checkoutRate: s.attempts ? r1((s.checkouts / s.attempts) * 100) : 0, darts: s.darts,
      }))
      .sort((a, b) => b.average - a.average || b.won - a.won || a.name.localeCompare(b.name, 'de'));
  }

  return { gameDetail, publicCompetitions, publicCompetition, records, fixtureHighlights, playerStats };
}

module.exports = { createStats };
