'use strict';
/* Schreiber einteilen: wer schreibt welches Spiel (Regeln siehe unten und CLAUDE.md). Teil von server/service.js. */
const S = require('./schedule');
const { userError } = require('../shared/game');

function createMarkers({
  q, events, getComp, getFx, getGame, getPlayer, entrantRows, fixtureRows,
  withdrawnPlayers, boardNext, enrichGame, emitGame, notFound,
}) {
  // =====================================================================
  // Schreiber
  //   Gruppe:  freier Spieler derselben Gruppe, sonst freier Turnierteilnehmer
  //   K.-o.:   Runde 1 freie Spieler; ab Runde 2 die Verlierer der Vorrunde in der
  //            Reihenfolge, in der sie frei wurden (jeder höchstens ein Spiel, Rest ist frei)
  //   Gruppen + K.-o.: in der Gruppe Ausgeschiedene schreiben mindestens ein K.-o.-Spiel
  //            (vor den K.-o.-Verlierern, Reihenfolge = Ende ihrer Gruppe)
  //   Liga:    Teilnehmer des Wettbewerbs; Mannschaft: Kader der beiden Mannschaften
  //   Fair:    innerhalb einer Stufe gewinnt, wer bisher am wenigsten geschrieben hat
  //   Frei:    spielt oder schreibt gerade kein laufendes Spiel
  // =====================================================================
  const entrantPlayers = (e) => (e.team_id
    ? q('SELECT player_id FROM team_players WHERE team_id=?').all(e.team_id).map((r) => r.player_id)
    : [e.player1_id, e.player2_id].filter(Boolean));

  /**
   * Beschäftigt: Spieler und Schreiber laufender Spiele – und des Spiels, das auf einem freien
   * Board als nächstes dran ist (aufs Board geholt, aber noch kein Wurf eingetragen).
   */
  function busyPlayers(exceptGameId, soonIds = []) {
    const busy = new Set();
    // Wer in einem anderen Spiel steht, das an einem Board als nächstes dran ist (wartend oder vorgeschlagen),
    // darf nicht schreiben – sonst müsste er gleichzeitig spielen und schreiben.
    for (const id of soonIds) {
      if (id === exceptGameId) continue;
      const g = q('SELECT a1, a2, b1, b2, marker_id FROM games WHERE id=?').get(id);
      if (g) for (const p of [g.a1, g.a2, g.b1, g.b2, g.marker_id]) if (p) busy.add(p);
    }
    for (const g of q(`SELECT a1, a2, b1, b2, marker_id FROM games g WHERE g.id<>? AND (g.status='live'
        OR (g.status='pending' AND g.board_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM games x WHERE x.board_id=g.board_id AND x.status='live')
            AND g.id = (SELECT MIN(x.id) FROM games x WHERE x.board_id=g.board_id AND x.status='pending')))`).all(exceptGameId)) {
      for (const p of [g.a1, g.a2, g.b1, g.b2, g.marker_id]) if (p) busy.add(p);
    }
    return busy;
  }

  /**
   * Geplante Schreiber offener Spiele prüfen: neu einteilen, wenn sie inzwischen beschäftigt sind –
   * oder wenn jetzt ein passenderer Schreiber frei ist (z. B. ein Spieler derselben Gruppe statt
   * eines Spielers, der noch eigene Gruppenspiele offen hat).
   */
  function replanBusyMarkers(exceptGameId) {
    // „Bald dran“: liegt schon auf einem Board oder wird gerade an einem freien Board vorgeschlagen.
    // Nur dort zählt, wer gerade spielt oder schreibt; spätere Spiele behalten ihren geplanten Schreiber.
    const soonIds = [...boardNext().values()].map((g) => g.id);
    const soon = new Set(soonIds);
    const rows = q(`SELECT id, board_id FROM games WHERE status='pending' AND marker_locked=0 AND fixture_id IS NOT NULL AND id<>?`).all(exceptGameId);
    // Bald dranne Spiele zuerst, in Board-Reihenfolge: Wer zuerst dran ist, behält seinen Schreiber
    const rank = (o) => (soon.has(o.id) ? soonIds.indexOf(o.id) : o.board_id != null ? soonIds.length : soonIds.length + 1);
    rows.sort((x, y) => rank(x) - rank(y) || x.id - y.id);
    for (const o of rows) {
      const imminent = soon.has(o.id) || o.board_id != null;
      const marker = q('SELECT marker_id FROM games WHERE id=?').get(o.id).marker_id;
      if (!marker || (imminent && busyPlayers(o.id, soonIds).has(marker))) assignMarker(o.id, { imminent, soonIds });
      else assignMarker(o.id, { upgradeOnly: true, imminent, soonIds });
    }
  }

  /** Spiel um Platz 3 (K.-o.-Begegnung, deren Plätze aus Verlierern kommen). */
  const isThird = (f) => f.stage === 'ko' && String(f.src1 || '').startsWith('L:');

  const loserOf = (f) => (f.status !== 'finished' || f.winner_entrant_id == null ? null
    : f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id);

  /** Kandidaten-Stufen (erste nicht-leere Stufe mit freien Spielern gewinnt). */
  function markerTiers(g, f, c) {
    const ents = q('SELECT * FROM entrants WHERE competition_id=?').all(c.id);
    const all = [...new Set(ents.flatMap(entrantPlayers))];
    if (c.mode === 'team') {
      const own = ents.filter((e) => e.id === f.entrant1_id || e.id === f.entrant2_id);
      return [own.flatMap(entrantPlayers)];
    }
    if (f.stage === 'group') {
      return [ents.filter((e) => e.group_no === f.group_no).flatMap(entrantPlayers), all];
    }
    const byId = new Map(ents.map((e) => [e.id, e]));
    const isKo = f.stage === 'ko' || f.stage === 'consolation';
    // Gruppen + K.-o.: In der Gruppe Ausgeschiedene müssen mindestens ein K.-o.-Spiel schreiben,
    // in der Reihenfolge, in der sie mit ihrer Gruppe fertig waren.
    let groupOwing = [];
    let groupOut = new Set();
    if (c.format === 'groups_ko' && f.stage === 'ko') {
      const out = groupEliminated(c, ents);
      groupOut = new Set(out);
      const wrote = new Set(q(`SELECT g.marker_id FROM games g JOIN fixtures x ON x.id=g.fixture_id
        WHERE x.competition_id=? AND x.stage='ko' AND g.id<>? AND g.marker_id IS NOT NULL`).all(c.id, g.id).map((r) => r.marker_id));
      groupOwing = out.filter((p) => !wrote.has(p));
    }
    // Spiel um Platz 3: schreiben wie ein Halbfinale (Verlierer des Viertelfinales), nicht die Halbfinal-Verlierer selbst
    const round = isThird(f) ? f.round - 1 : f.round;
    if (isKo && round > 1) {
      // Verlierer der Vorrunde in der Reihenfolge, in der sie frei geworden sind
      const prev = q(`SELECT x.*, (SELECT MAX(v.id) FROM visits v JOIN games g2 ON g2.id=v.game_id WHERE g2.fixture_id=x.id) AS done_at
        FROM fixtures x WHERE x.competition_id=? AND x.stage=? AND x.round=? AND x.status='finished'
        ORDER BY done_at, x.id`).all(c.id, f.stage, round - 1);
      // Wer in dieser Runde schon schreibt, hat seine Pflicht erfüllt
      const writing = new Set(q(`SELECT g.marker_id FROM games g JOIN fixtures x ON x.id=g.fixture_id
        WHERE x.competition_id=? AND x.stage=? AND x.round=? AND g.id<>? AND g.marker_id IS NOT NULL`).all(c.id, f.stage, round, g.id).map((r) => r.marker_id));
      const losers = prev.map(loserOf).filter(Boolean).flatMap((eid) => entrantPlayers(byId.get(eid))).filter((p) => !writing.has(p));
      const stillIn = new Set(ents.flatMap(entrantPlayers));
      groupOut.forEach((p) => stillIn.delete(p));
      for (const x of fixtureRows(`WHERE f.competition_id=? AND f.stage IN ('ko','consolation') AND f.status='finished'`, c.id)) {
        const l = loserOf(x);
        if (l) entrantPlayers(byId.get(l)).forEach((p) => stillIn.delete(p));
      }
      const firstFree = [...groupOwing, ...losers];
      firstFree.ordered = true;
      return [firstFree, [...stillIn], all];
    }
    if (groupOwing.length) {
      groupOwing.ordered = true;
      return [groupOwing, all];
    }
    return [all];
  }

  /** In der Gruppenphase Ausgeschiedene, sortiert nach dem Ende ihres letzten Gruppenspiels. */
  function groupEliminated(c, ents) {
    const groupFx = q(`SELECT x.*, (SELECT MAX(v.id) FROM visits v JOIN games g2 ON g2.id=v.game_id WHERE g2.fixture_id=x.id) AS done_at
      FROM fixtures x WHERE x.competition_id=? AND x.stage='group'`).all(c.id);
    if (!groupFx.length || groupFx.some((x) => x.status !== 'finished')) return [];
    const lastDone = (eid) => Math.max(0, ...groupFx.filter((x) => x.entrant1_id === eid || x.entrant2_id === eid).map((x) => x.done_at || 0));
    const named = entrantRows(c.id); // gleiche Tabelle wie beim Befüllen der K.-o.-Runde
    const out = [];
    for (let gno = 1; gno <= c.groups_count; gno++) {
      const table = S.standings(named.filter((e) => e.group_no === gno), groupFx.filter((x) => x.group_no === gno));
      out.push(...table.slice(c.qualifiers).map((r) => r.entrantId));
    }
    const byId = new Map(ents.map((e) => [e.id, e]));
    return out.sort((a, b) => lastDone(a) - lastDone(b)).flatMap((eid) => entrantPlayers(byId.get(eid)));
  }

  function markerCounts(compId, exceptGameId) {
    const m = new Map();
    for (const r of q(`SELECT g.marker_id AS p, COUNT(*) AS n FROM games g JOIN fixtures f ON f.id=g.fixture_id
       WHERE f.competition_id=? AND g.marker_id IS NOT NULL AND g.id<>? GROUP BY g.marker_id`).all(compId, exceptGameId)) m.set(r.p, r.n);
    return m;
  }

  /** Schreiber neu bestimmen (außer von Hand gesetzt). */
  function assignMarker(gameId, { upgradeOnly = false, imminent = true, soonIds = null } = {}) {
    const g = q('SELECT * FROM games WHERE id=?').get(gameId);
    if (!g || !g.fixture_id || g.marker_locked || g.status === 'finished' || !g.a1 || !g.b1) return;
    const f = getFx(g.fixture_id);
    const c = getComp(f.competition_id);
    // Mannschaften: Es schreibt eine Mannschaft, keine bestimmte Person (siehe enrichGame)
    if (c.mode === 'team') {
      if (g.marker_id) { q('UPDATE games SET marker_id=NULL WHERE id=?').run(gameId); events.emit('game', gameId); }
      return;
    }
    const own = new Set([g.a1, g.a2, g.b1, g.b2].filter(Boolean));
    // Wer zurückgezogen hat, ist nicht mehr da und schreibt auch nicht
    withdrawnPlayers(c.id).forEach((p) => own.add(p));
    // Gruppenspiele, die noch nicht dran sind: Schreiber aus der eigenen Gruppe planen, auch wenn er gerade
    // spielt oder schreibt – geprüft wird das erst, wenn das Spiel aufs Board kommt (ensureMarker).
    const busy = imminent || f.stage !== 'group' ? busyPlayers(gameId, imminent ? (soonIds || soonGameIds()) : []) : new Set();
    const counts = markerCounts(c.id, gameId);
    let pick = null;
    for (const tier of markerTiers(g, f, c)) {
      const cand = [...new Set(tier)].filter((p) => !own.has(p) && !busy.has(p));
      if (!cand.length) continue;
      // Nur verbessern: Ist der bisherige Schreiber in dieser (besten freien) Stufe, bleibt er.
      if (upgradeOnly && cand.includes(g.marker_id)) return;
      // Geordnete Stufe (K.-o.-Verlierer): wer zuerst frei war, schreibt zuerst; sonst fair nach Anzahl
      if (!tier.ordered) cand.sort((x, y) => (counts.get(x) || 0) - (counts.get(y) || 0) || (x === g.marker_id ? -1 : y === g.marker_id ? 1 : 0) || x - y);
      pick = cand[0];
      break;
    }
    if (pick !== g.marker_id) {
      q('UPDATE games SET marker_id=? WHERE id=?').run(pick, gameId);
      events.emit('game', gameId);
    }
  }

  /** Spiele, die an einem Board als nächstes dran sind (wartend oder vorgeschlagen). */
  function soonGameIds() { return [...boardNext().values()].map((g) => g.id); }

  /** Vor dem Start: Ist der Schreiber noch frei? Sonst neu einteilen. */
  function ensureMarker(gameId) {
    const g = q('SELECT * FROM games WHERE id=?').get(gameId);
    if (!g || g.marker_locked || g.status === 'live' || g.status === 'finished') return;
    const soonIds = soonGameIds();
    if (!g.marker_id || busyPlayers(gameId, soonIds).has(g.marker_id)) assignMarker(gameId, { soonIds });
  }

  /** Nach einem K.-o.-Ergebnis: noch nicht begonnene Spiele der Folgerunde neu einteilen. */
  function replanRound(compId, stage, round) {
    const ids = q(`SELECT g.id FROM games g JOIN fixtures f ON f.id=g.fixture_id
      WHERE f.competition_id=? AND f.stage=? AND f.round=? AND g.status='pending' AND g.marker_locked=0 ORDER BY f.position`).all(compId, stage, round);
    for (const { id } of ids) assignMarker(id);
  }

  /** Schreiber von Hand setzen (null = wieder automatisch). */
  function setMarker(id, playerId) {
    const g = getGame(id);
    if (g.is_team) throw userError('Bei Mannschaften schreibt die Mannschaft: ungerade Spiele der Gast, gerade Spiele der Heimverein.');
    if (playerId) {
      const pid = Number(playerId);
      getPlayer(pid);
      if (g.sides.flat().some((p) => p.id === pid)) throw userError('Ein Spieler kann sein eigenes Spiel nicht schreiben.');
      q('UPDATE games SET marker_id=?, marker_locked=1 WHERE id=?').run(pid, id);
    } else {
      q('UPDATE games SET marker_id=NULL, marker_locked=0 WHERE id=?').run(id);
      assignMarker(id);
    }
    emitGame(id);
    return getGame(id);
  }

  return { entrantPlayers, replanBusyMarkers, isThird, assignMarker, ensureMarker, replanRound, setMarker };
}

module.exports = { createMarkers };
