'use strict';
/* Mannschaften: Aufstellung je Spiel und Halbzeit, Spieltagskader, Heim und Gast tauschen. Teil von server/service.js. */
const { tx } = require('./db');
const { userError } = require('../shared/game');

function createLineups({
  db, q, events, getComp, getFx, getGame, gamesOf, getCompetition,
  syncFixture, emitGame, assignMarker, replanBusyMarkers, notFound,
}) {
  /** Aufstellung für ein Mannschaftsspiel: a/b = Spieler-IDs von Heim- und Gastmannschaft. */
  function setLineup(id, data) {
    const g = getGame(id);
    if (!g.is_team) throw userError('Aufstellungen gibt es nur bei Mannschaftsspielen.');
    if (g.visits.length) throw userError('Das Spiel hat bereits begonnen.');
    const n = g.kind === 'double' ? 2 : 1;
    // Fehlt eine Seite in der Anfrage, bleibt sie, wie sie ist (Auswahl direkt in der Spieleliste, Seite für Seite)
    const a = 'a' in data ? (data.a || []).map(Number).filter(Boolean) : [g.a1, g.a2].filter(Boolean);
    const b = 'b' in data ? (data.b || []).map(Number).filter(Boolean) : [g.b1, g.b2].filter(Boolean);
    if (![0, n].includes(a.length) || ![0, n].includes(b.length)) throw userError(`Bitte ${n === 2 ? 'je zwei Spieler' : 'je einen Spieler'} pro Mannschaft wählen.`);
    if (new Set([...a, ...b]).size !== a.length + b.length) throw userError('Ein Spieler kann nicht mehrfach im selben Spiel stehen.');
    const roster = (teamId) => new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(teamId).map((r) => r.player_id));
    const ra = roster(g.team1_id);
    const rb = roster(g.team2_id);
    if (!a.every((p) => ra.has(p))) throw userError(`Spieler gehört nicht zu ${g.team1_name}.`);
    if (!b.every((p) => rb.has(p))) throw userError(`Spieler gehört nicht zu ${g.team2_name}.`);
    const [sqA, sqB] = [squadOf(g.fixture_id, 0), squadOf(g.fixture_id, 1)];
    if ((sqA && !a.every((p) => sqA.includes(p))) || (sqB && !b.every((p) => sqB.includes(p)))) throw userError('Ein Spieler steht nicht im Spieltagskader.');
    tx(db, () => {
      q(`UPDATE games SET a1=?, a2=?, b1=?, b2=?, status=? WHERE id=?`).run(a[0] ?? null, a[1] ?? null, b[0] ?? null, b[1] ?? null, a.length && b.length ? 'pending' : 'waiting', id);
      if (g.marker_locked && [...a, ...b].includes(g.marker_id)) q('UPDATE games SET marker_locked=0 WHERE id=?').run(id);
      if (a.length && b.length) assignMarker(id);
      replanBusyMarkers(0);
      syncFixture(g.fixture_id);
    });
    emitGame(id);
    return getGame(id);
  }

  // =====================================================================
  // Aufstellung je Halbzeit (Mannschaft, z. B. Liga-Format EEEEDDEEEEDD)
  //   1. Halbzeit: Heim Position i gegen Gast Position i, Doppel 1 gegen Doppel 1 …
  //   2. Halbzeit: die Gastmannschaft rückt eine Position weiter: Heim 1 – Gast 4, Heim 2 – Gast 1 …
  //   Jede Mannschaft trägt ihre Aufstellung für sich ein; die Spiele der Halbzeit werden daraus besetzt.
  // =====================================================================
  /** Aufbau einer Halbzeit, wenn beide Halbzeiten gleich aufgebaut sind (sonst null). */
  function halfPlan(schema) {
    const s = String(schema || '');
    if (!s || s.length % 2) return null;
    const half = s.slice(0, s.length / 2);
    if (half !== s.slice(s.length / 2)) return null;
    return { size: half.length, singles: [...half].filter((t) => t === 'E').length, doubles: [...half].filter((t) => t === 'D').length, pattern: half };
  }

  function fixtureLineups(fxId) {
    const out = {};
    for (const r of q('SELECT half, side, data FROM fixture_lineups WHERE fixture_id=? AND half>0').all(fxId)) {
      (out[r.half] ||= {})[r.side] = JSON.parse(r.data);
    }
    return out;
  }

  /** Spieler eines Spiels der Halbzeit für eine Seite: k = Nummer des Einzels bzw. Doppels in der Halbzeit. */
  function lineupPlayers(lineup, kind, k, half, side, plan) {
    if (kind === 'double') return lineup.doubles[k];
    // 2. Halbzeit: Gast rückt einen weiter (Heim 1 gegen Gast 4, Heim 2 gegen Gast 1 …)
    const pos = half === 2 && side === 1 ? (k - 1 + plan.singles) % plan.singles : k;
    return [lineup.singles[pos]];
  }

  // Spieltagskader: höchstens 8 Spieler je Mannschaft und Begegnung (in fixture_lineups als half = 0)
  const SQUAD_MAX = 8;
  function squadOf(fxId, side) {
    const r = q('SELECT data FROM fixture_lineups WHERE fixture_id=? AND half=0 AND side=?').get(fxId, side);
    return r ? JSON.parse(r.data).players : null;
  }

  function teamOfSide(f, side) {
    const eid = side === 0 ? f.entrant1_id : f.entrant2_id;
    const teamId = eid ? q('SELECT team_id FROM entrants WHERE id=?').get(eid)?.team_id : null;
    if (!teamId) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    return { id: teamId, name: q('SELECT name FROM teams WHERE id=?').get(teamId).name };
  }

  function setSquad(fxId, data = {}) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Einen Spieltagskader gibt es nur bei Mannschaften.');
    const side = Number(data.side);
    if (![0, 1].includes(side)) throw userError('Ungültige Mannschaft.');
    const team = teamOfSide(f, side);
    const players = (data.players || []).map(Number).filter(Boolean);
    if (!players.length) throw userError('Bitte mindestens einen Spieler für den Spieltag auswählen.');
    if (new Set(players).size !== players.length) throw userError('Ein Spieler steht doppelt im Spieltagskader.');
    if (players.length > SQUAD_MAX) throw userError(`Für einen Spieltag können höchstens ${SQUAD_MAX} Spieler gemeldet werden.`);
    const roster = new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(team.id).map((r) => r.player_id));
    if (!players.every((p) => roster.has(p))) throw userError(`Ein Spieler gehört nicht zur Mannschaft ${team.name}.`);
    // Wer schon in einem Spiel steht, das begonnen hat, muss im Kader bleiben
    const games = gamesOf(fxId);
    const used = new Set(games.filter((g) => g.status === 'live' || g.status === 'finished')
      .flatMap((g) => (side === 0 ? [g.a1, g.a2] : [g.b1, g.b2])).filter(Boolean));
    const missing = [...used].filter((p) => !players.includes(p));
    if (missing.length) {
      const n = q('SELECT name FROM players WHERE id=?').get(missing[0]).name;
      throw userError(`${n} hat an diesem Spieltag schon gespielt und muss im Kader bleiben.`);
    }
    tx(db, () => {
      q(`INSERT INTO fixture_lineups (fixture_id, half, side, data) VALUES (?,0,?,?)
         ON CONFLICT(fixture_id, half, side) DO UPDATE SET data=excluded.data`).run(fxId, side, JSON.stringify({ players }));
      // Halbzeit-Aufstellungen und offene Spiele mit Spielern, die nicht mehr im Kader sind, wieder freigeben
      for (const half of [1, 2]) {
        const r = q('SELECT data FROM fixture_lineups WHERE fixture_id=? AND half=? AND side=?').get(fxId, half, side);
        if (!r) continue;
        const l = JSON.parse(r.data);
        if (![...l.singles, ...l.doubles.flat()].every((p) => players.includes(p))) {
          q('DELETE FROM fixture_lineups WHERE fixture_id=? AND half=? AND side=?').run(fxId, half, side);
        }
      }
      for (const g of games) {
        if (g.status === 'live' || g.status === 'finished') continue;
        const cur = (side === 0 ? [g.a1, g.a2] : [g.b1, g.b2]).filter(Boolean);
        if (cur.length && !cur.every((p) => players.includes(p))) {
          q(`UPDATE games SET ${side === 0 ? 'a1=NULL, a2=NULL' : 'b1=NULL, b2=NULL'}, status='waiting' WHERE id=?`).run(g.id);
        }
      }
      syncFixture(fxId);
      replanBusyMarkers(0);
    });
    for (const g of games) emitGame(g.id);
    return { squad: squadOf(fxId, side), lineups: fixtureLineups(fxId) };
  }

  /**
   * Heim und Gast einer Mannschaftsbegegnung tauschen (der offizielle Spielplan kann anders aussehen als der ausgeloste).
   * Nur solange kein Spiel begonnen hat. Kader und Aufstellungen bleiben bei ihrer Mannschaft; die 2. Halbzeit wird
   * neu besetzt, weil dort der Gast eine Position weiterrückt.
   */
  function swapHomeAway(fxId) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Heim und Gast tauschen gibt es nur bei Mannschaften.');
    if (f.entrant1_id == null || f.entrant2_id == null) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    const games = gamesOf(fxId);
    if (games.some((g) => g.status === 'live' || g.status === 'finished')) throw userError('Die Begegnung hat schon begonnen – Heim und Gast lassen sich nicht mehr tauschen.');
    tx(db, () => {
      q('UPDATE fixtures SET entrant1_id=?, entrant2_id=?, src1=?, src2=? WHERE id=?').run(f.entrant2_id, f.entrant1_id, f.src2, f.src1, fxId);
      for (const g of games) q('UPDATE games SET a1=?, a2=?, b1=?, b2=? WHERE id=?').run(g.b1, g.b2, g.a1, g.a2, g.id);
      // Kader und Aufstellungen wandern mit ihrer Mannschaft auf die andere Seite
      // in zwei Schritten, sonst kollidiert der Schlüssel (fixture_id, half, side) beim Umschreiben
      q('UPDATE fixture_lineups SET side = side + 2 WHERE fixture_id=?').run(fxId);
      q('UPDATE fixture_lineups SET side = 3 - side WHERE fixture_id=?').run(fxId);
    });
    // 2. Halbzeit neu besetzen (Weiterrücken hängt davon ab, wer Gast ist)
    const l2 = fixtureLineups(fxId)[2] || {};
    for (const side of [0, 1]) if (l2[side]) setHalfLineup(fxId, { half: 2, side, ...l2[side] });
    for (const g of games) emitGame(g.id);
    events.emit('competition', c.id);
    return getCompetition(c.id).fixtures.find((x) => x.id === fxId);
  }

  function setHalfLineup(fxId, data = {}) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Aufstellungen je Halbzeit gibt es nur bei Mannschaften.');
    const plan = halfPlan(c.game_schema);
    if (!plan) throw userError('Aufstellung je Halbzeit geht nur, wenn beide Halbzeiten gleich aufgebaut sind (z. B. EEEEDDEEEEDD).');
    const half = Number(data.half);
    const side = Number(data.side);
    if (![1, 2].includes(half) || ![0, 1].includes(side)) throw userError('Ungültige Halbzeit oder Mannschaft.');
    const teamId = side === 0 ? q('SELECT team_id FROM entrants WHERE id=?').get(f.entrant1_id)?.team_id
      : q('SELECT team_id FROM entrants WHERE id=?').get(f.entrant2_id)?.team_id;
    if (!teamId) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    const team = q('SELECT name FROM teams WHERE id=?').get(teamId);
    const roster = new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(teamId).map((r) => r.player_id));
    const singles = (data.singles || []).map(Number);
    const doubles = (data.doubles || []).map((d) => (d || []).map(Number));
    if (singles.length !== plan.singles || singles.some((p) => !p)) throw userError(`Bitte alle ${plan.singles} Einzel-Positionen besetzen.`);
    if (new Set(singles).size !== singles.length) throw userError('Ein Spieler kann in einer Halbzeit nur ein Einzel spielen.');
    // Doppel dürfen noch leer sein (z. B. nach „In den Spielbericht übernehmen“), aber nicht halb besetzt
    while (doubles.length < plan.doubles) doubles.push([]);
    for (let j = 0; j < doubles.length; j++) {
      const d = doubles[j].filter(Boolean);
      if (d.length === 1) throw userError(`Doppel ${j + 1}: Bitte beide Spieler wählen oder beide leer lassen.`);
      doubles[j] = d;
    }
    if (doubles.length !== plan.doubles) throw userError(`Es gibt nur ${plan.doubles} Doppel pro Halbzeit.`);
    if (doubles.some((d) => d.length === 2 && d[0] === d[1])) throw userError('Ein Doppel braucht zwei verschiedene Spieler.');
    const inDoubles = doubles.flat();
    if (new Set(inDoubles).size !== inDoubles.length) throw userError('Ein Spieler kann in einer Halbzeit nur ein Doppel spielen.');
    if (![...singles, ...inDoubles].every((p) => roster.has(p))) throw userError(`Ein Spieler gehört nicht zur Mannschaft ${team.name}.`);
    const squad = squadOf(fxId, side);
    if (squad && ![...singles, ...inDoubles].every((p) => squad.includes(p))) throw userError(`Ein Spieler steht nicht im Spieltagskader von ${team.name}.`);
    const lineup = { singles, doubles };
    // Spiele dieser Halbzeit in Reihenfolge; Nummern laufen 1 … 2 × Halbzeitgröße
    const games = gamesOf(fxId).filter((g) => g.game_no > (half - 1) * plan.size && g.game_no <= half * plan.size);
    const counter = { single: 0, double: 0 };
    const changes = games.map((g) => {
      const k = counter[g.kind]++;
      const ps = lineupPlayers(lineup, g.kind, k, half, side, plan);
      return { g, ps };
    });
    // Begonnene Spiele dürfen sich nicht mehr ändern
    for (const { g, ps } of changes) {
      const cur = side === 0 ? [g.a1, g.a2] : [g.b1, g.b2];
      const same = !ps.length || (ps.every((p, i) => cur[i] === p) && (ps.length === 2 || !cur[1]));
      if (g.status === 'live' || g.status === 'finished') {
        if (!same) throw userError(`Spiel ${g.game_no} hat bereits begonnen – dort kann die Aufstellung nicht mehr geändert werden.`);
      }
    }
    tx(db, () => {
      q(`INSERT INTO fixture_lineups (fixture_id, half, side, data) VALUES (?,?,?,?)
         ON CONFLICT(fixture_id, half, side) DO UPDATE SET data=excluded.data`).run(fxId, half, side, JSON.stringify(lineup));
      for (const { g, ps } of changes) {
        if (g.status === 'live' || g.status === 'finished') continue;
        const cols = side === 0 ? 'a1=?, a2=?' : 'b1=?, b2=?';
        q(`UPDATE games SET ${cols} WHERE id=?`).run(ps[0] ?? null, ps[1] ?? null, g.id);
        const n = q('SELECT * FROM games WHERE id=?').get(g.id);
        q('UPDATE games SET status=? WHERE id=?').run(n.a1 && n.b1 ? 'pending' : 'waiting', g.id);
        if (n.marker_locked && [n.a1, n.a2, n.b1, n.b2].includes(n.marker_id)) q('UPDATE games SET marker_locked=0 WHERE id=?').run(g.id);
        if (n.a1 && n.b1) assignMarker(g.id);
      }
      syncFixture(fxId);
      replanBusyMarkers(0);
    });
    for (const { g } of changes) emitGame(g.id);
    events.emit('boards');
    return { lineups: fixtureLineups(fxId), games: gamesOf(fxId).map((g) => getGame(g.id)) };
  }

  return { setLineup, halfPlan, fixtureLineups, squadOf, setSquad, swapHomeAway, setHalfLineup };
}

module.exports = { createLineups };
