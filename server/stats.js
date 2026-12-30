'use strict';
/* Öffentliche Statistiken: Spieldetails, Highlights (Bestleistungen) und Rangliste der Spieler. Teil von server/service.js. */
const Darts = require('../shared/darts');

// 170 ist fast immer in 18 Darts aus: solche Legs zählen nicht als Shortleg und nicht neben längeren Spielen als bestes Leg
const isShortStart = (g) => g.start_score < 301;

function createStats({
  q, getComp, getFx, getGame, getCompetition, listCompetitions, notFound, entrantRows, fixtureRows, isThird,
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
    return listCompetitions().filter((c) => c.status !== 'draft').map((c) => ({ ...c, winner: (podium(c)[0] || {}).names?.[0] || null }));
  }

  /**
   * Plätze 1 bis 3 eines beendeten Wettbewerbs: [{ place, names }]. K.-o.: aus Finale und Spiel um Platz 3; ohne dieses Spiel
   * teilen sich beide Halbfinal-Verlierer Platz 3. Jeder gegen jeden und Liga: die ersten drei der Tabelle (`standings`
   * mitgeben, wenn schon berechnet).
   */
  function podium(c, standings) {
    if (c.status !== 'finished') return [];
    let places;
    if (c.format === 'roundrobin') {
      places = (standings || getCompetition(c.id).standings).filter((r) => !r.withdrawn).slice(0, 3).map((r) => [r.name]);
    } else {
      const names = new Map(entrantRows(c.id).map((e) => [e.id, e.name]));
      const ko = fixtureRows("WHERE f.competition_id=? AND f.stage='ko'", c.id);
      const rounds = Math.max(...ko.map((f) => f.round));
      const winner = (f) => names.get(f.winner_entrant_id);
      const loser = (f) => names.get(f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id);
      const final = ko.find((f) => f.round === rounds && !isThird(f));
      if (!final || !final.winner_entrant_id) return [];
      const third = ko.find(isThird);
      places = [[winner(final)], [loser(final)],
        third ? (third.winner_entrant_id ? [winner(third)] : []) : ko.filter((f) => f.round === rounds - 1 && f.winner_entrant_id).map(loser)];
    }
    return places.map((p, i) => ({ place: i + 1, names: p.filter(Boolean) })).filter((p) => p.names.length);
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
    c.podium = podium(c, c.standings);
    return c;
  }

  /**
   * Bestleistungen eines Wettbewerbs:
   *  shortgame  – gewonnene Legs mit 9–18 Darts (nicht bei 170)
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

  /** Gelöschte Spieler: tauchen in Statistiken und Highlights nicht mehr auf (Nutzerwunsch 31.12.2026). */
  const deletedPlayers = () => new Set(q('SELECT id FROM players WHERE deleted=1').all().map((p) => p.id));

  function recordsOf(games) {
    const gone = deletedPlayers();
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const out = { shortgame: [], highscore: [], highfinish: [], bullfinish: [] };
    for (const g of games) {
      for (const { v, side, pid, legDarts, checkout } of visitDetails(g)) {
        const entry = { player_id: pid, name: names.get(pid), game_id: g.id, game_no: g.game_no, side: v.slot };
        const counts = !gone.has(pid);
        if (counts && !v.bust && v.score >= 171) out.highscore.push({ ...entry, value: v.score });
        if (!checkout) continue;
        if (counts && v.score >= 100) out.highfinish.push({ ...entry, value: v.score });
        if (counts && v.bull_finish) out.bullfinish.push({ ...entry, value: v.score });
        if (legDarts <= 18 && !isShortStart(g) && !side.every((p) => gone.has(p))) out.shortgame.push({ ...entry, player_id: side[0], name: side.map((p) => names.get(p)).join(' / '), value: legDarts });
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
    return statsOf(games);
  }

  /** Spieltag (JJJJ-MM-TT): Zeiten liegen in UTC vor, Spiele nach Mitternacht gehören noch zum Abend davor. */
  function dayOf(g) {
    const at = String(g.started_at || g.finished_at || g.created_at).replace(' ', 'T');
    return new Date(Date.parse(/Z$/.test(at) ? at : `${at}Z`) - 5 * 3600000).toISOString().slice(0, 10);
  }

  /** Rangliste aus beliebigen Spielen (ein Wettbewerb oder alle Spiele eines Spielers). */
  function statsOf(games) {
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const stats = new Map();
    const get = (pid) => {
      if (!stats.has(pid)) {
        stats.set(pid, { player_id: pid, name: names.get(pid), games: 0, won: 0, legsWon: 0, legsLost: 0, points: 0, darts: 0,
          f9Points: 0, f9Darts: 0, count180: 0, count171: 0, count140: 0, count100: 0, highFinish: 0, bestLeg: null, checkouts: 0, attempts: 0, days: new Set() });
      }
      return stats.get(pid);
    };
    const onlyShort = games.every(isShortStart);
    for (const g of games) {
      const sides = [[g.a1, g.a2].filter(Boolean), [g.b1, g.b2].filter(Boolean)];
      const day = dayOf(g);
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
        if (v.darts) st.days.add(day);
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
          if (onlyShort || !isShortStart(g)) for (const p of s) { const ps = get(p); if (ps.bestLeg === null || legDarts < ps.bestLeg) ps.bestLeg = legDarts; }
        }
      }
    }
    const r1 = (n) => Math.round(n * 10) / 10;
    const gone = deletedPlayers();
    return [...stats.values()].filter((s) => !gone.has(s.player_id))
      .map((s) => ({
        player_id: s.player_id, name: s.name, games: s.games, won: s.won, legsWon: s.legsWon, legsLost: s.legsLost,
        average: s.darts ? r1((s.points / s.darts) * 3) : 0,
        first9: s.f9Darts ? r1((s.f9Points / s.f9Darts) * 3) : 0,
        count180: s.count180, count171: s.count171, count140: s.count140, count100: s.count100,
        highFinish: s.highFinish, bestLeg: s.bestLeg, checkouts: s.checkouts, attempts: s.attempts,
        checkoutRate: s.attempts ? r1((s.checkouts / s.attempts) * 100) : 0, darts: s.darts, days: s.days.size,
      }))
      .sort((a, b) => b.average - a.average || b.won - a.won || a.name.localeCompare(b.name, 'de'));
  }

  // =====================================================================
  // Spielerseite (Nutzerwunsch 24.12.2026): alle Turnier- und Ligaspiele eines Spielers, ohne freie Spiele
  // =====================================================================
  /**
   * Gespielte Spiele aus Turnieren und Ligen. doneOnly (für die Kopie bei Cloudflare): nur beendete Turniere und beendete
   * Begegnungen einer Liga – sonst änderten sich während eines Abends ständig alle Spielerseiten (begrenzte Schreibvorgänge).
   */
  function countedGames({ playerId = null, doneOnly = false } = {}) {
    return q(`SELECT g.*, c.id AS comp_id, c.name AS comp_name, c.date AS comp_date
      FROM games g JOIN fixtures f ON f.id=g.fixture_id JOIN competitions c ON c.id=f.competition_id
      WHERE g.status IN ('live','finished') ${doneOnly ? `AND (c.status='finished' OR (c.kind='league' AND f.status='finished'))` : ''}
      ${playerId ? 'AND ? IN (g.a1, g.a2, g.b1, g.b2)' : ''} ORDER BY COALESCE(g.finished_at, g.started_at, g.created_at), g.id`).all(...(playerId ? [playerId] : []));
  }

  /** Alle Spieler mit mindestens einem Turnier- oder Ligaspiel, alphabetisch. */
  function publicPlayers(opts = {}) {
    return statsOf(countedGames(opts)).map(({ player_id, name, games, won, average }) => ({ player_id, name, games, won, average }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  // Jahresstatistik (Nutzerwunsch 28.12.2026): Zahlen je Spieler über alle Turniere und Ligen eines Jahres, bewusst ohne Punkte
  const yearOf = (g) => Number(dayOf(g).slice(0, 4));

  /** Jahre mit gespielten Spielen, neuestes zuerst. */
  function publicYears(opts = {}) {
    return [...new Set(countedGames(opts).map(yearOf))].sort((a, b) => b - a);
  }

  /** Rangliste eines Jahres; `days` = Abende, an denen der Spieler geworfen hat. */
  function yearStats(year, opts = {}) {
    return statsOf(countedGames(opts).filter((g) => yearOf(g) === year));
  }

  function playerProfile(id, opts = {}) {
    const p = q('SELECT id, name FROM players WHERE id=? AND deleted=0').get(id);
    if (!p) throw notFound('Spieler');
    const games = countedGames({ ...opts, playerId: id });
    const names = new Map(q('SELECT id, name FROM players WHERE deleted=0').all().map((x) => [x.id, x.name]));
    const days = new Map();
    const comps = new Map();
    const opponents = new Map();
    for (const g of games) {
      const me = [g.a1, g.a2].includes(id) ? 0 : 1;
      let points = 0;
      let darts = 0;
      for (const d of visitDetails(g)) if (d.pid === id) { points += d.points; darts += d.v.darts; }
      const done = g.status === 'finished';
      const won = done && g.winner_side === me;
      const day = dayOf(g);
      const add = (map, key, base) => {
        if (!map.has(key)) map.set(key, { ...base, games: 0, won: 0, points: 0, darts: 0 });
        const x = map.get(key);
        x.games += done ? 1 : 0; x.won += won ? 1 : 0; x.points += points; x.darts += darts;
      };
      add(comps, g.comp_id, { id: g.comp_id, name: g.comp_name, date: g.comp_date });
      if (darts) add(days, day, { day });
      // Bilanz: nur wirklich gespielte Einzel (kein Rückzug)
      if (done && g.kind === 'single' && !g.walkover) {
        const opp = me === 0 ? g.b1 : g.a1;
        if (!names.has(opp)) continue; // offen oder gelöscht
        if (!opponents.has(opp)) opponents.set(opp, { player_id: opp, name: names.get(opp), won: 0, draw: 0, lost: 0, legsWon: 0, legsLost: 0 });
        const o = opponents.get(opp);
        if (won) o.won++; else if (g.winner_side == null) o.draw++; else o.lost++;
        o.legsWon += me === 0 ? g.legs1 : g.legs2;
        o.legsLost += me === 0 ? g.legs2 : g.legs1;
      }
    }
    const avg = ({ points, darts, ...x }) => ({ ...x, average: darts ? Math.round((points / darts) * 30) / 10 : null });
    const total = (o) => o.won + o.draw + o.lost;
    return {
      player_id: p.id, name: p.name,
      stats: statsOf(games).find((s) => s.player_id === id) || null,
      days: [...days.values()].map(avg).sort((a, b) => a.day.localeCompare(b.day)),
      competitions: [...comps.values()].map(avg).reverse(),
      opponents: [...opponents.values()].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name, 'de')),
    };
  }

  return { publicYears, yearStats, publicPlayers, playerProfile, gameDetail, publicCompetitions, publicCompetition, records, fixtureHighlights, playerStats };
}

module.exports = { createStats };
