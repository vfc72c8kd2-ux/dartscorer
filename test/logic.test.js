'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Darts = require('../shared/darts');
const { computeState, buildVisit } = require('../shared/game');
const schedule = require('../server/schedule');
const { openDb } = require('../server/db');
const { createService } = require('../server/service');
const { EventEmitter } = require('node:events');

test('Checkout-Vorschläge', () => {
  assert.deepStrictEqual(Darts.checkoutSuggestion(170), ['T20', 'T20', 'Bull']);
  assert.deepStrictEqual(Darts.checkoutSuggestion(40), ['D20']);
  assert.strictEqual(Darts.checkoutSuggestion(169), null);
  assert.strictEqual(Darts.minCheckoutDarts(100), 2);
  assert.strictEqual(Darts.isCheckoutPossible(1), false);
  assert.strictEqual(Darts.isCheckoutPossible(171), false);
  assert.strictEqual(Darts.isValidVisitScore(179), false);
  assert.strictEqual(Darts.isValidVisitScore(180), true);
});

test('Checkout-Wege nach dartcoach.de-Tabelle', () => {
  const val = (d) => (d === 'Bull' ? 50 : d === '25' ? 25 : { S: 1, D: 2, T: 3 }[d[0]] * Number(d.slice(1)));
  // Beispiele aus der Tabelle
  assert.deepStrictEqual(Darts.checkoutSuggestion(135), ['Bull', 'T15', 'D20']);
  assert.deepStrictEqual(Darts.checkoutSuggestion(110), ['T20', 'S10', 'D20']);
  assert.deepStrictEqual(Darts.checkoutSuggestion(60), ['S20', 'D20']);
  assert.deepStrictEqual(Darts.checkoutSuggestion(50), ['S18', 'D16']);
  assert.deepStrictEqual(Darts.checkoutSuggestion(41), ['S9', 'D16']);
  // Mindest-Darts bleiben unabhängig von der Empfehlung (50 = Bull mit einem Dart)
  assert.strictEqual(Darts.minCheckoutDarts(50), 1);
  assert.strictEqual(Darts.minCheckoutDarts(110), 2);
  // Jeder Weg ergibt genau den Rest, endet auf einem Doppel und gibt es genau für checkbare Reste
  for (let n = 2; n <= 170; n++) {
    const p = Darts.checkoutSuggestion(n);
    assert.strictEqual(!!p, Darts.isCheckoutPossible(n), `Rest ${n}`);
    if (!p) continue;
    assert.strictEqual(p.reduce((a, d) => a + val(d), 0), n, `Summe ${n}`);
    assert.ok(/^D|^Bull$/.test(p[p.length - 1]), `Doppel am Ende ${n}`);
  }
});

const match = { start_score: 101, legs_to_win: 2, double_out: 1 };

function play(m, inputs) {
  const visits = [];
  for (const inp of inputs) {
    const st = computeState(m, visits);
    visits.push({ id: visits.length + 1, ...buildVisit(m, st, inp) });
  }
  return computeState(m, visits);
}

test('Bust, Leg-Gewinn und Anwurfwechsel', () => {
  let st = play(match, [{ score: 60 }, { score: 100 }]); // P2 bust? 101-100=1 -> bust
  assert.strictEqual(st.players[1].remaining, 101);
  assert.strictEqual(st.turn, 0);
  st = play(match, [{ score: 60 }, { score: 0 }, { score: 41, darts: 2 }]);
  assert.strictEqual(st.players[0].legsWon, 1);
  assert.strictEqual(st.currentLeg, 2);
  assert.strictEqual(st.turn, 1, 'Leg 2 beginnt Spieler 2');
  assert.strictEqual(st.players[0].highestFinish, 41);
  assert.strictEqual(st.players[0].average, 60.6); // 101 Punkte / 5 Darts
});

test('Match-Ende', () => {
  const st = play(match, [{ score: 60 }, { score: 0 }, { score: 41 }, { score: 101 }]);
  assert.ok(!st.finished);
  const st2 = play(match, [{ score: 60 }, { score: 0 }, { score: 41 }, { score: 0 }, { score: 101 }]);
  assert.ok(st2.finished);
  assert.strictEqual(st2.winner, 0);
  assert.throws(() => buildVisit(match, st2, { score: 20 }));
});

test('Ungültige Checkout-Darts', () => {
  const st = computeState(match, []);
  assert.throws(() => buildVisit(match, st, { score: 101, darts: 1 }));
});

test('K.-o.-Paarungen mit Freilosen', () => {
  const { rounds, pairs } = schedule.knockoutPairs([1, 2, 3, 4, 5, 6]);
  assert.strictEqual(rounds, 3);
  assert.strictEqual(pairs.length, 4);
  const byes = pairs.filter((p) => p.includes('BYE')).map((p) => p[0]);
  assert.deepStrictEqual(byes.sort(), [1, 2]);
});

test('Jeder gegen jeden & Gruppen', () => {
  const m = schedule.roundRobin([1, 2, 3, 4, 5]);
  assert.strictEqual(m.length, 10);
  assert.strictEqual(new Set(m.map((x) => [x.a, x.b].sort().join('-'))).size, 10);
  assert.strictEqual(schedule.roundRobin([1, 2, 3, 4], true).length, 12);
  assert.deepStrictEqual(schedule.snakeGroups([1, 2, 3, 4, 5, 6, 7, 8], 2), [[1, 4, 5, 8], [2, 3, 6, 7]]);
});

// ---------- Service-Tests ----------
function setup() {
  const db = openDb(':memory:');
  const svc = createService(db, new EventEmitter());
  const player = (n) => svc.savePlayer({ name: n }).id;
  return { svc, player };
}
/** Spielt ein 301er-Leg schnell zu Ende; winnerSide = 0 oder 1. */
function win(svc, gameId, winnerSide) {
  let g = svc.getGame(gameId);
  while (!g.state.finished) {
    const me = g.state.turn === winnerSide;
    const rem = g.state.players[g.state.turn].remaining;
    g = svc.addVisit(gameId, { score: me ? (rem > 170 ? Math.min(180, rem - 40) : rem) : 0 });
  }
  return g;
}
const S301 = { start_score: 301, legs_to_win: 1, ko_legs_to_win: 1 };

test('K.-o.-Turnier: Freilose, Weiterleitung, Undo, Trostrunde', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', consolation: true, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const ko = comp.fixtures.filter((f) => f.stage === 'ko');
  assert.strictEqual(ko.filter((f) => f.status === 'bye').length, 2);
  const cons = comp.fixtures.filter((f) => f.stage === 'consolation');
  assert.strictEqual(cons.length, 1, 'Trostrunde: 2 Erstrunden-Verlierer → 1 Spiel');
  const real = ko.filter((f) => f.round === 1 && f.status === 'pending');
  win(svc, real[0].games[0].id, 0);
  comp = svc.getCompetition(c.id);
  assert.ok(comp.fixtures.find((f) => f.stage === 'consolation').entrant1_id || comp.fixtures.find((f) => f.stage === 'consolation').entrant2_id);
  // Undo nimmt Sieger und Verlierer wieder heraus
  svc.undoVisit(real[0].games[0].id);
  comp = svc.getCompetition(c.id);
  const consF = comp.fixtures.find((f) => f.stage === 'consolation');
  assert.ok(!consF.entrant1_id && !consF.entrant2_id);
  // Alles durchspielen
  for (let guard = 0; guard < 20; guard++) {
    const open = svc.listGames({ status: 'pending,live' });
    if (!open.length) break;
    win(svc, open[0].id, 0);
  }
  comp = svc.getCompetition(c.id);
  assert.strictEqual(comp.status, 'finished');
});

test('Gruppenphase + K.-o. + Trostrunde', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'Gruppen', format: 'groups_ko', groups_count: 2, qualifiers: 2, consolation: true, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  assert.strictEqual(comp.fixtures.filter((f) => f.stage === 'group').length, 12);
  assert.strictEqual(comp.fixtures.filter((f) => f.stage === 'ko').length, 3);
  assert.strictEqual(comp.fixtures.filter((f) => f.stage === 'consolation').length, 3);
  const groupGames = comp.fixtures.filter((f) => f.stage === 'group').map((f) => f.games[0].id);
  groupGames.slice(0, -1).forEach((gid) => win(svc, gid, 0));
  comp = svc.getCompetition(c.id);
  assert.ok(comp.fixtures.filter((f) => f.stage === 'ko').every((f) => f.status === 'waiting'), 'K.-o. wartet auf Gruppenende');
  win(svc, groupGames.at(-1), 0);
  comp = svc.getCompetition(c.id);
  const sf = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
  assert.ok(sf.every((f) => f.status === 'pending'), 'Halbfinale besetzt');
  const g1 = comp.groups[0].standings;
  assert.strictEqual(sf[0].entrant1_id, g1[0].entrantId, '1. Gruppe A im ersten Halbfinale');
  assert.ok(comp.fixtures.filter((f) => f.stage === 'consolation' && f.round === 1).every((f) => f.status === 'pending'));
  // Korrektur in der Gruppe ist möglich, solange die K.-o.-Runde nicht begonnen hat
  svc.undoVisit(groupGames.at(-1));
  assert.ok(svc.getCompetition(c.id).fixtures.filter((f) => f.stage === 'ko').every((f) => f.status === 'waiting'));
  win(svc, groupGames.at(-1), 0);
  svc.addVisit(svc.getCompetition(c.id).fixtures.find((f) => f.stage === 'ko' && f.round === 1).games[0].id, { score: 60 });
  assert.throws(() => svc.undoVisit(groupGames.at(-1)), /Folgebegegnung/);
});

test('Liga-Tabelle', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C'].map(player);
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const s = svc.startCompetition(c.id);
  assert.strictEqual(s.fixtures.length, 3);
  win(svc, s.fixtures[0].games[0].id, 0);
  const table = svc.getCompetition(c.id).standings;
  assert.strictEqual(table[0].entrantId, s.fixtures[0].entrant1_id);
  assert.strictEqual(table[0].points, 2);
});

test('Doppel-Turnier', () => {
  const { svc, player } = setup();
  const p = ['A', 'B', 'C', 'D'].map(player);
  const c = svc.saveCompetition({ name: 'Doppel', mode: 'double', format: 'ko', ...S301 });
  assert.throws(() => svc.setEntrants(c.id, [{ player1_id: p[0], player2_id: p[1] }, { player1_id: p[1], player2_id: p[2] }]), /mehrfach/);
  svc.setEntrants(c.id, [{ player1_id: p[0], player2_id: p[1] }, { player1_id: p[2], player2_id: p[3] }]);
  const comp = svc.startCompetition(c.id);
  const g = comp.fixtures[0].games[0];
  assert.strictEqual(g.kind, 'double');
  assert.strictEqual(g.names[0], 'A / B');
  let st = svc.addVisit(g.id, { score: 60 }).state;
  assert.strictEqual(st.players[0].thrower, 1, 'Partner wechselt');
  st = svc.addVisit(g.id, { score: 60 }).state;
  assert.strictEqual(st.players[0].thrower, 1);
});

test('Mannschaftsliga mit Aufstellung und Unentschieden', () => {
  const { svc, player } = setup();
  const pa = ['A1', 'A2', 'A3'].map(player);
  const pb = ['B1', 'B2', 'B3'].map(player);
  const ta = svc.saveTeam({ name: 'DC Bulls Eye', playerIds: pa }).id;
  const tb = svc.saveTeam({ name: 'DC Tripple Hunter', playerIds: pb }).id;
  const c = svc.saveCompetition({ name: 'Mannschaftsliga', kind: 'league', mode: 'team', game_schema: 'E E D E', ...S301 });
  svc.setEntrants(c.id, [{ team_id: ta }, { team_id: tb }]);
  const comp = svc.startCompetition(c.id);
  const fx = comp.fixtures[0];
  assert.strictEqual(fx.games.length, 4);
  assert.ok(fx.games.every((g) => g.status === 'waiting' && g.needs_lineup));
  const [g1, g2, g3, g4] = fx.games;
  const home = fx.entrant1_id === comp.entrants.find((e) => e.team_id === ta).id ? [pa, pb] : [pb, pa];
  assert.throws(() => svc.setLineup(g1.id, { a: [home[1][0]], b: [home[1][1]] }), /gehört nicht/);
  svc.setLineup(g1.id, { a: [home[0][0]], b: [home[1][0]] });
  svc.setLineup(g2.id, { a: [home[0][1]], b: [home[1][1]] });
  svc.setLineup(g3.id, { a: [home[0][0], home[0][1]], b: [home[1][0], home[1][1]] });
  svc.setLineup(g4.id, { a: [home[0][2]], b: [home[1][2]] });
  win(svc, g1.id, 0); win(svc, g2.id, 1); win(svc, g3.id, 0);
  let f = svc.getCompetition(c.id).fixtures[0];
  assert.strictEqual(f.status, 'live');
  assert.deepStrictEqual([f.score1, f.score2], [2, 1]);
  win(svc, g4.id, 1);
  const done = svc.getCompetition(c.id);
  f = done.fixtures[0];
  assert.strictEqual(f.status, 'finished');
  assert.strictEqual(f.winner_entrant_id, null, '2:2 = Unentschieden');
  assert.ok(done.standings.every((r) => r.points === 1 && r.drawn === 1));
});

test('Boards: Spiel holen, laufendes Spiel nicht übernehmen', () => {
  const { svc, player } = setup();
  const b1 = svc.saveBoard({ name: 'Board 1' }).id;
  const b2 = svc.saveBoard({ name: 'Board 2' }).id;
  const g = svc.createFriendly({ a: [player('A')], b: [player('B')] });
  svc.setBoard(g.id, b1);
  svc.addVisit(g.id, { score: 60 });
  assert.throws(() => svc.setBoard(g.id, b2), /läuft bereits auf Board 1/);
  svc.setBoard(g.id, b2, { force: true });
  assert.strictEqual(svc.listBoards().find((b) => b.id === b2).live.id, g.id);
});

test('Schreiber: Gruppe, fair verteilt, Ersatz wenn Gruppe beschäftigt', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const groupOf = new Map(comp.entrants.map((e) => [e.player1_id, e.group_no]));
  const groupFx = comp.fixtures.filter((f) => f.stage === 'group');
  for (const f of groupFx) {
    const g = f.games[0];
    assert.ok(g.marker_id, 'jedes Spiel hat einen Schreiber');
    assert.ok(![g.a1, g.b1].includes(g.marker_id), 'Schreiber spielt nicht selbst');
    assert.strictEqual(groupOf.get(g.marker_id), f.group_no, 'Schreiber aus derselben Gruppe');
  }
  // fair: in einer 4er-Gruppe mit 6 Spielen schreibt jeder 1–2 Mal
  const counts = {};
  groupFx.forEach((f) => { counts[f.games[0].marker_id] = (counts[f.games[0].marker_id] || 0) + 1; });
  assert.ok(Object.values(counts).every((n) => n >= 1 && n <= 2), JSON.stringify(counts));

  // Gruppe A komplett beschäftigt: zwei Spiele laufen → dritter Start bekommt Schreiber aus Gruppe B
  const a = groupFx.filter((f) => f.group_no === 1);
  const r1 = a.filter((f) => f.round === 1).map((f) => f.games[0]);
  svc.addVisit(r1[0].id, { score: 60 });
  svc.addVisit(r1[1].id, { score: 60 });
  const busy = new Set([r1[0], r1[1]].flatMap((g) => [g.a1, g.b1]));
  assert.strictEqual(busy.size, 4);
  const other = a.find((f) => f.round === 2).games[0];
  const g = svc.addVisit(other.id, { score: 60 });
  assert.ok(!busy.has(g.marker_id), 'kein beschäftigter Spieler schreibt');
  assert.strictEqual(groupOf.get(g.marker_id), 2, 'Ersatz aus der anderen Gruppe');
});

test('Schreiber: K.-o. – Verlierer schreiben die Folgerunde', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'KO', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
  r1.forEach((f) => assert.ok(f.games[0].marker_id && ![f.games[0].a1, f.games[0].b1].includes(f.games[0].marker_id)));
  r1.forEach((f) => win(svc, f.games[0].id, 0));
  comp = svc.getCompetition(c.id);
  const losers = new Set(r1.map((f) => svc.getCompetition(c.id).fixtures.find((x) => x.id === f.id)).map((f) => (f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id))
    .map((eid) => comp.entrants.find((e) => e.id === eid).player1_id));
  const sf = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 2).map((f) => f.games[0]);
  assert.strictEqual(sf.length, 2);
  sf.forEach((g) => assert.ok(losers.has(g.marker_id), 'Halbfinale wird von einem Verlierer der 1. Runde geschrieben'));
  assert.notStrictEqual(sf[0].marker_id, sf[1].marker_id, 'jeder Verlierer schreibt höchstens ein Spiel');
});

test('Schreiber: von Hand setzen und zurücksetzen', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C', 'D'].map(player);
  const c = svc.saveCompetition({ name: 'L', kind: 'league', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const g = svc.startCompetition(c.id).fixtures[0].games[0];
  assert.throws(() => svc.setMarker(g.id, g.a1), /eigenes Spiel/);
  const free = ids.find((p) => ![g.a1, g.b1, g.marker_id].includes(p));
  assert.strictEqual(svc.setMarker(g.id, free).marker_id, free);
  assert.strictEqual(svc.getGame(g.id).marker_locked, 1);
  const back = svc.setMarker(g.id, null);
  assert.strictEqual(back.marker_locked, 0);
  assert.ok(back.marker_id && ![g.a1, g.b1].includes(back.marker_id));
});

test('Schreiber: K.-o. – die zuerst ausgeschiedenen Verlierer schreiben', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'KO2', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  // Erste Runde in umgekehrter Reihenfolge beenden
  const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1).reverse();
  const loserIds = [];
  for (const f of r1) {
    const g = win(svc, f.games[0].id, 0);
    loserIds.push(g.b1);
  }
  comp = svc.getCompetition(c.id);
  const markers = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 2).map((f) => f.games[0].marker_id);
  // Nur zwei Halbfinals: die beiden zuerst Ausgeschiedenen schreiben, die anderen sind frei
  assert.deepStrictEqual(new Set(markers), new Set(loserIds.slice(0, 2)));
});

test('Schreiber: in der Gruppe Ausgeschiedene schreiben zuerst ein K.-o.-Spiel', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 12 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'GK', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  // Gruppe B zuerst fertig spielen, dann Gruppe A
  const order = [2, 1].flatMap((gno) => comp.fixtures.filter((f) => f.stage === 'group' && f.group_no === gno));
  order.forEach((f) => win(svc, f.games[0].id, 0));
  comp = svc.getCompetition(c.id);
  const out = (gno) => comp.groups[gno - 1].standings.slice(2).map((r) => comp.entrants.find((e) => e.id === r.entrantId).player1_id);
  const outB = out(2);
  const outA = out(1);
  // 4 Qualifikanten → 2 Halbfinals: die beiden zuerst Ausgeschiedenen (Gruppe B) schreiben
  const sf = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1).map((f) => f.games[0]);
  assert.strictEqual(sf.length, 2);
  sf.forEach((g) => assert.ok(outB.includes(g.marker_id), 'Ausgeschiedener aus Gruppe B schreibt'));
  // Halbfinals spielen → im Finale haben die restlichen Gruppen-Ausgeschiedenen Vorrang vor den Halbfinal-Verlierern
  sf.forEach((g) => win(svc, g.id, 0));
  const fin = svc.getCompetition(c.id).fixtures.find((f) => f.stage === 'ko' && f.round === 2).games[0];
  const owing = [...outB, ...outA].filter((p) => !sf.some((g) => g.marker_id === p));
  assert.ok(owing.includes(fin.marker_id), 'Finale wird von einem noch verpflichteten Gruppen-Ausgeschiedenen geschrieben');
});

test('Anwurf tauschen und Board-Übernahme', () => {
  const { svc, player } = setup();
  const b1 = svc.saveBoard({ name: 'Board 1' }).id;
  const b2 = svc.saveBoard({ name: 'Board 2' }).id;
  const g = svc.createFriendly({ a: [player('A')], b: [player('B')], start_score: 301, legs_to_win: 2 });
  assert.strictEqual(svc.setStarter(g.id, 1).state.turn, 1, 'Seite 2 beginnt');
  let st = svc.addVisit(g.id, { score: 60 }).state;
  assert.strictEqual(st.turn, 0, 'danach Seite 1');
  assert.throws(() => svc.setStarter(g.id, 0), /nach dem ersten Wurf/);
  // Leg 1 an Seite 2 → Leg 2 beginnt Seite 1 (abwechselnd)
  svc.addVisit(g.id, { score: 0 });
  svc.addVisit(g.id, { score: 180 }); svc.addVisit(g.id, { score: 0 }); st = svc.addVisit(g.id, { score: 61 }).state;
  assert.strictEqual(st.currentLeg, 2);
  assert.strictEqual(st.legStarter, 0);
  // Board: schon zugewiesen → nur mit takeOver
  const g2 = svc.createFriendly({ a: [player('C')], b: [player('D')] });
  svc.setBoard(g2.id, b1);
  assert.throws(() => svc.setBoard(g2.id, b2), /Board 1 zugewiesen/);
  assert.strictEqual(svc.setBoard(g2.id, b2, { takeOver: true }).board_id, b2);
});

test('Gruppenphase: 4 Gruppen auf 3 Boards werden gleichmäßig abgearbeitet', () => {
  const { svc, player } = setup();
  const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }).id);
  // ungleiche Gruppen: 17 Spieler → 5/4/4/4
  const ids = Array.from({ length: 17 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'Groß', format: 'groups_ko', groups_count: 4, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const groupTotals = {};
  svc.getCompetition(c.id).fixtures.filter((f) => f.stage === 'group').forEach((f) => { groupTotals[f.group_no] = (groupTotals[f.group_no] || 0) + 1; });
  assert.deepStrictEqual(Object.values(groupTotals).sort(), [10, 6, 6, 6].sort());

  // Simulation wie am Spieltag: freies Board holt sich das erste Spiel, dessen Spieler frei sind
  const done = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const running = new Map(); // board -> game
  const lastFinish = {};
  let step = 0;
  for (; step < 200; step++) {
    for (const b of boards) {
      if (running.has(b)) continue;
      const games = svc.listGames({ status: 'live,pending' });
      const busy = new Set(games.filter((g) => g.status === 'live').flatMap((g) => [g.a1, g.b1]));
      const next = games.find((g) => g.status === 'pending' && g.stage === 'group' && !busy.has(g.a1) && !busy.has(g.b1));
      if (!next) continue;
      svc.setBoard(next.id, b);
      svc.addVisit(next.id, { score: 60 });
      running.set(b, next);
    }
    if (!running.size) break;
    // das am längsten laufende Spiel endet
    const [b, g] = running.entries().next().value;
    running.delete(b);
    win(svc, g.id, 0);
    done[g.group_no]++;
    lastFinish[g.group_no] = step;
    // Fortschritt (Anteil fertiger Spiele) der Gruppen bleibt eng beieinander
    const ratios = Object.keys(done).map((k) => done[k] / groupTotals[k]);
    assert.ok(Math.max(...ratios) - Math.min(...ratios) <= 0.5, `Gruppen laufen auseinander: ${JSON.stringify(done)}`);
  }
  assert.deepStrictEqual(done, { 1: 10, 2: 6, 3: 6, 4: 6 });
  // Alle Gruppen werden in den letzten Spielrunden fertig, keine wartet lange
  const finishes = Object.values(lastFinish);
  assert.ok(Math.max(...finishes) - Math.min(...finishes) <= 3, `Gruppenenden: ${JSON.stringify(lastFinish)}`);
  assert.ok(svc.getCompetition(c.id).fixtures.filter((f) => f.stage === 'ko' && f.round === 1).every((f) => f.status === 'pending'));
});

test('Legs je Gruppengröße: 3er-Gruppe Best of 5, 4er-Gruppe Best of 3', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 11 }, (_, i) => player('P' + i)); // 3 Gruppen: 4/4/3
  const c = svc.saveCompetition({ name: 'Legs', format: 'groups_ko', groups_count: 3, qualifiers: 2, legs_to_win: 2, ko_legs_to_win: 3 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(c.id, { group_legs: { 3: 3, 4: 2 } });
  assert.deepStrictEqual(comp.group_legs, { 3: 3, 4: 2 });
  for (const grp of comp.groups) {
    const size = comp.entrants.filter((e) => e.group_no === grp.group_no).length;
    const legs = comp.fixtures.filter((f) => f.stage === 'group' && f.group_no === grp.group_no).map((f) => f.games[0].legs_to_win);
    assert.ok(legs.every((l) => l === (size === 3 ? 3 : 2)), `${size}er-Gruppe: ${legs}`);
  }
  // Gruppen durchspielen → K.-o.-Spiele haben die K.-o.-Legs (Best of 5)
  comp.fixtures.filter((f) => f.stage === 'group').forEach((f) => win(svc, f.games[0].id, 0));
  const koGames = svc.getCompetition(c.id).fixtures.filter((f) => f.stage === 'ko').flatMap((f) => f.games);
  assert.ok(koGames.length > 0);
  assert.ok(koGames.every((x) => x.legs_to_win === 3));
});

test('K.-o. nach Gruppen: erste Runde ohne Paarungen aus derselben Gruppe', () => {
  for (const [groups, q] of [[2, 2], [3, 2], [4, 2], [3, 3], [5, 2], [6, 2], [4, 3], [8, 2]]) {
    const slots = [];
    for (let r = 1; r <= q; r++) for (let g = 1; g <= groups; g++) slots.push(`G:${g}:${r}`);
    const { pairs } = schedule.knockoutPairs(slots);
    const grp = (s) => (s === 'BYE' ? null : s.split(':')[1]);
    for (const [a, b] of pairs) assert.ok(grp(a) === null || grp(a) !== grp(b), `${groups} Gruppen × ${q}: ${a} vs ${b}`);
    assert.strictEqual(pairs.flat().filter((s) => s !== 'BYE').length, slots.length);
  }
});

test('K.-o.: Best of 3, ab Halbfinale Best of 5', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 16 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'KO', format: 'ko', start_score: 301, ko_legs_to_win: 2, ko_late_from: '1', ko_late_legs: 3 });
  assert.strictEqual(c.ko_late_from, 1);
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id, { shuffle: true });
  for (let guard = 0; guard < 40; guard++) {
    const open = svc.listGames({ status: 'pending' });
    if (!open.length) break;
    win(svc, open[0].id, 0);
  }
  const comp = svc.getCompetition(c.id);
  const legsByRound = {};
  comp.fixtures.filter((f) => f.stage === 'ko').forEach((f) => { legsByRound[f.round] = f.games[0].legs_to_win; });
  assert.deepStrictEqual(legsByRound, { 1: 2, 2: 2, 3: 3, 4: 3 }, 'Achtel/Viertel Bo3, Halbfinale/Finale Bo5');
  assert.strictEqual(comp.status, 'finished');
  // ohne Angabe: alle Runden gleich
  const c2 = svc.saveCompetition({ name: 'KO2', format: 'ko', ko_legs_to_win: 3, ko_late_from: '' });
  assert.strictEqual(c2.ko_late_from, null);
});

test('Ausbullen: Spieldetails kennzeichnen das Leg (nicht „Finish 0“)', () => {
  const { svc, player } = setup();
  const g = svc.createFriendly({ a: [player('A')], b: [player('B')], legs_to_win: 1, bull_after: 9 });
  for (let i = 0; i < 6; i++) svc.addVisit(g.id, { score: 26 });
  svc.addVisit(g.id, { bull: true, winner: 1 });
  const leg = svc.gameDetail(g.id).legs[0];
  assert.strictEqual(leg.bull, true);
  assert.strictEqual(leg.finish, null);
  assert.strictEqual(leg.visits.at(-1).bull, true);
});

test('Ältere Aufnahme im laufenden Leg korrigieren', () => {
  const { svc, player } = setup();
  const g = svc.createFriendly({ a: [player('A')], b: [player('B')], start_score: 301, legs_to_win: 2 });
  const add = (score, extra) => svc.addVisit(g.id, { score, ...extra });
  add(100); add(26); add(60); add(45);
  const v = svc.getGame(g.id).visits;
  // 1. Aufnahme von A war 140 statt 100
  let x = svc.correctVisit(g.id, { visit_id: v[0].id, score: 140 });
  assert.strictEqual(x.state.players[0].remaining, 101);
  assert.strictEqual(x.state.players[1].remaining, 230);
  assert.strictEqual(x.state.turn, 0);
  assert.strictEqual(x.points1, 200);
  assert.throws(() => svc.correctVisit(g.id, { visit_id: v[0].id, score: 179 }), /keine gültige Aufnahme/);
  assert.throws(() => svc.correctVisit(g.id, { visit_id: 9999, score: 60 }), (e) => e.status === 404);
  add(81); add(0);                                                                      // A hat noch 20
  assert.throws(() => svc.correctVisit(g.id, { visit_id: v[0].id, score: 160 }), /späteren Aufnahmen/); // 0
  assert.throws(() => svc.correctVisit(g.id, { visit_id: v[0].id, score: 180 }), /späteren Aufnahmen/); // unter 0
  const third = svc.getGame(g.id).visits[4].id;
  assert.throws(() => svc.correctVisit(g.id, { visit_id: third, score: 101 }), /Leg beendet/);
  x = svc.correctVisit(g.id, { visit_id: third, score: 100 });                          // Rest 1 = überworfen
  assert.strictEqual(x.visits[4].bust, 1);
  assert.strictEqual(x.state.players[0].remaining, 101);
  x = svc.correctVisit(g.id, { visit_id: third, score: 61 });                           // Bust wieder zurück
  assert.strictEqual(x.state.players[0].remaining, 40);
  // Leg vorbei: nicht mehr änderbar
  add(40, { darts: 1 });
  assert.throws(() => svc.correctVisit(g.id, { visit_id: v[0].id, score: 100 }), /laufenden Leg/);
});

test('Freies Spiel mit Anwurf für Seite 2 anlegen (Revanche)', () => {
  const { svc, player } = setup();
  const [a, b] = ['A', 'B'].map(player);
  assert.strictEqual(svc.createFriendly({ a: [a], b: [b] }).state.turn, 0);
  assert.strictEqual(svc.createFriendly({ a: [a], b: [b], starter: 1 }).state.turn, 1);
});

test('An einem Board läuft immer nur ein Spiel', () => {
  const { svc, player } = setup();
  const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(player);
  const [b1, b2] = ['Board 1', 'Board 2'].map((name) => svc.saveBoard({ name }).id);
  const g1 = svc.createFriendly({ a: [a], b: [b], board_id: b1 });
  const g2 = svc.createFriendly({ a: [d], b: [c], board_id: b1 });
  svc.openGame(g1.id);
  assert.throws(() => svc.openGame(g2.id), (e) => e.status === 409 && /Auf Board 1 läuft noch A gegen B/.test(e.message));
  svc.openGame(g1.id); // dasselbe Spiel noch einmal öffnen geht
  svc.addVisit(g1.id, { score: 60 });
  // laufendes Spiel nicht auf ein Board umhängen, an dem schon eins läuft
  svc.setBoard(g2.id, b2, { takeOver: true });
  svc.openGame(g2.id);
  svc.addVisit(g2.id, { score: 60 });
  assert.throws(() => svc.setBoard(g2.id, b1, { force: true }), /läuft noch/);
  svc.abortGame(g1.id);
  assert.strictEqual(svc.setBoard(g2.id, b1, { force: true }).board_id, b1);
});

test('Ausbullen ab 45 Darts', () => {
  const { svc, player } = setup();
  const g0 = svc.createFriendly({ a: [player('A')], b: [player('B')], start_score: 501, legs_to_win: 2, bull_after: 45 });
  assert.strictEqual(g0.bull_after, 45);
  // Beide werfen nur 20er-Aufnahmen: nach je 15 Aufnahmen (45 Darts) muss ausgebullt werden
  let g = g0;
  for (let i = 0; i < 29; i++) g = svc.addVisit(g0.id, { score: 20 });
  assert.strictEqual(g.state.bullOff, false, 'erst A hat 45 Darts');
  g = svc.addVisit(g0.id, { score: 20 });
  assert.strictEqual(g.state.bullOff, true, 'beide haben 45 Darts');
  assert.throws(() => svc.addVisit(g0.id, { score: 20 }), /ausgebullt/);
  g = svc.addVisit(g0.id, { bull: true, winner: 1 });
  assert.strictEqual(g.state.players[1].legsWon, 1, 'B gewinnt das Leg per Bull');
  assert.strictEqual(g.state.currentLeg, 2);
  assert.strictEqual(g.state.bullOff, false);
  assert.ok(g.state.lastVisit.bull);
  // Undo nimmt den Bullwurf zurück
  g = svc.undoVisit(g0.id);
  assert.strictEqual(g.state.bullOff, true);
  // Bull ohne Grenze nicht erlaubt; Wettbewerb gibt die Einstellung an die Spiele weiter
  const g2 = svc.createFriendly({ a: [player('C')], b: [player('D')] });
  assert.throws(() => svc.addVisit(g2.id, { bull: true, winner: 0 }), /erst nötig/);
  const c = svc.saveCompetition({ name: 'L', kind: 'league', bull_after: '60' });
  svc.setEntrants(c.id, [player('E'), player('F')].map((p) => ({ player1_id: p })));
  assert.strictEqual(svc.startCompetition(c.id).fixtures[0].games[0].bull_after, 60);
});

test('Schreiber: Spieler eines gerade aufs Board geholten Spiels schreiben nicht woanders', () => {
  const { svc, player } = setup();
  const b1 = svc.saveBoard({ name: 'Board 1' }).id;
  const b2 = svc.saveBoard({ name: 'Board 2' }).id;
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const games = svc.listGames({ status: 'pending' });
  const g1 = svc.setBoard(games[0].id, b1);              // Tablet 1 holt Spiel 1 (noch kein Wurf)
  const playing = new Set([g1.a1, g1.b1]);
  const g2 = games.find((g) => g.id !== g1.id && !playing.has(g.a1) && !playing.has(g.b1));
  const started = svc.addVisit(svc.setBoard(g2.id, b2).id, { score: 60 });
  assert.ok(!playing.has(started.marker_id), 'Schreiber von Spiel 2 spielt nicht gerade auf Board 1');
  // Spiele, die jetzt an einem Board dran sind: Schreiber ist gerade nicht beschäftigt
  const busy = new Set([g1.a1, g1.b1, started.a1, started.b1, started.marker_id, svc.getGame(g1.id).marker_id]);
  for (const n of svc.liveNext()) { const g = svc.getGame(n.game_id); if (g.id !== g1.id) assert.ok(!busy.has(g.marker_id), `${g.label}: ${g.marker_name}`); }
  // Spätere Gruppenspiele: Schreiber aus der eigenen Gruppe geplant (ob er frei ist, zählt erst beim Holen)
  const groupOf = new Map(svc.getCompetition(c.id).entrants.map((e) => [e.player1_id, e.group_no]));
  for (const g of svc.listGames({ status: 'pending' }).filter((x) => !x.board_id)) assert.strictEqual(groupOf.get(g.marker_id), groupOf.get(g.a1), `${g.label}: ${g.marker_name}`);
});

test('Nächste Begegnung je Board (Tablet und Live gleich)', () => {
  const { svc, player } = setup();
  const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }).id);
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  let next = svc.liveNext();
  // 8 Spieler auf 3 Boards: alle Boards werden genutzt (6 spielen), die 2 Übrigen schreiben, ein Spiel ohne Schreiber
  assert.strictEqual(next.length, 3, 'alle Boards bekommen ein Spiel');
  const ps = next.map((n) => svc.getGame(n.game_id)).flatMap((g) => [g.a1, g.b1]);
  assert.strictEqual(new Set(ps).size, ps.length, 'keine gemeinsamen Spieler');
  const markers = next.map((n) => svc.getGame(n.game_id).marker_id);
  assert.strictEqual(markers.filter(Boolean).length, 2, 'wer frei ist, schreibt');
  assert.ok(markers.filter(Boolean).every((m) => !ps.includes(m)), 'kein Schreiber spielt gleichzeitig');
  assert.strictEqual(new Set(markers.filter(Boolean)).size, 2, 'niemand schreibt zwei Spiele');
  assert.deepStrictEqual(svc.listBoards().map((b) => b.next_game_id).filter(Boolean), next.map((n) => n.game_id));
  // Board 1 startet seinen Vorschlag → Board 1 hat dann keinen „freien“ Vorschlag mehr
  svc.setBoard(next[0].game_id, boards[0]);
  svc.addVisit(next[0].game_id, { score: 60 });
  next = svc.liveNext();
  assert.ok(!next.some((n) => n.board_id === boards[0]), 'Board 1 spielt gerade');
  const live = svc.getGame(svc.listGames({ status: 'live' })[0].id);
  assert.ok(next.every((n) => { const g = svc.getGame(n.game_id); return ![g.a1, g.b1].some((p) => [live.a1, live.b1].includes(p)); }));
  // Turnierleitung legt ein Spiel auf Board 1 → erst sichtbar, wenn das laufende Spiel an Board 1 vorbei ist (Nutzerwunsch)
  const queued = svc.listGames({ status: 'pending' }).find((g) => !next.some((n) => n.game_id === g.id) && ![g.a1, g.b1].some((p) => [live.a1, live.b1].includes(p)));
  svc.setBoard(queued.id, boards[0], { force: true });
  assert.ok(!svc.liveNext().some((n) => n.board_id === boards[0]), 'Board 1 spielt noch – nichts anzeigen');
  win(svc, live.id, 0);
  const b1 = svc.liveNext().find((n) => n.board_id === boards[0]);
  assert.ok(b1 && !b1.after && b1.game_id === queued.id, 'Board 1 frei → zugewiesenes Spiel erscheint');
});

test('Nächste Begegnungen: verschiedene Gruppen, Schreiber laufender Spiele sind beschäftigt', () => {
  const { svc, player } = setup();
  const boards = [1, 2, 3, 4].map((i) => svc.saveBoard({ name: 'Board ' + i }).id);
  const ids = Array.from({ length: 12 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 3, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id, { shuffle: true });
  const next = svc.liveNext();
  const groups = next.slice(0, 3).map((n) => svc.getGame(n.game_id).group_no);
  assert.strictEqual(new Set(groups).size, 3, `die ersten drei Boards bekommen drei verschiedene Gruppen: ${groups}`);
  // Zwei Vorschläge starten; danach darf niemand vorgeschlagen werden, der in einem laufenden Spiel spielt oder schreibt
  for (const n of next.slice(0, 2)) { svc.setBoard(n.game_id, n.board_id); svc.addVisit(n.game_id, { score: 60 }); }
  const busy = new Set(svc.listGames({ status: 'live' }).flatMap((g) => [g.a1, g.b1, g.marker_id]));
  for (const n of svc.liveNext().filter((x) => !x.after)) {
    const g = svc.getGame(n.game_id);
    assert.ok(![g.a1, g.b1].some((p) => busy.has(p)), `${n.board_name}: ${n.names.join(' – ')} enthält beschäftigte Person`);
  }
});

test('Nächste Begegnungen: niemand ist an zwei Boards eingeplant (als Spieler oder Schreiber)', () => {
  for (let run = 0; run < 30; run++) {
    const { svc, player } = setup();
    [1, 2, 3, 4].forEach((i) => svc.saveBoard({ name: 'Board ' + i }));
    const ids = Array.from({ length: 12 }, (_, i) => player('P' + i));
    const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 3, qualifiers: 2, ...S301 });
    svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
    svc.startCompetition(c.id, { shuffle: true });
    const people = svc.liveNext().flatMap((n) => { const g = svc.getGame(n.game_id); return [g.a1, g.b1, g.marker_id]; }).filter(Boolean);
    assert.strictEqual(new Set(people).size, people.length, `Durchlauf ${run}: doppelt eingeplant`);
  }
});

test('Bestleistungen und Spieldetails', () => {
  const { svc, player } = setup();
  const [a, b, c] = ['Anna', 'Bernd', 'Carla'].map(player);
  const comp = svc.saveCompetition({ name: 'Cup', kind: 'league', start_score: 501, legs_to_win: 2 });
  svc.setEntrants(comp.id, [a, b, c].map((p) => ({ player1_id: p })));
  const f = svc.startCompetition(comp.id).fixtures.find((x) => x.games[0].a1 === a || x.games[0].b1 === a);
  const g = f.games[0];
  const annaSide = g.a1 === a ? 0 : 1;
  const play = (score, opts = {}) => svc.addVisit(g.id, { score, ...opts });
  // Leg 1: Anna 180, 180, 141 (9-Darter mit 141-Finish) – Anna muss werfen, wenn sie dran ist
  const turn = () => svc.getGame(g.id).state.turn;
  const annaThrows = (s, o) => { if (turn() !== annaSide) play(0); play(s, o); };
  annaThrows(180); annaThrows(180); annaThrows(141);
  // Leg 2: Anna 177, 174, 150 (Finish 150, Bull über den Schalter – wäre auch über D15 möglich)
  annaThrows(177); annaThrows(174); annaThrows(150, { darts: 3, bull_finish: true });
  const r = svc.records(comp.id);
  assert.deepStrictEqual(r.highscore.map((x) => x.value), [180, 180, 177, 174]);
  assert.ok(r.highscore.every((x) => x.name === 'Anna'));
  assert.deepStrictEqual(r.highfinish.map((x) => x.value), [150, 141]);
  assert.deepStrictEqual(r.shortgame.map((x) => x.value), [9, 9]);
  assert.deepStrictEqual(r.bullfinish.map((x) => x.value), [150]);
  // Zwingendes Bull-Finish wird automatisch erkannt (170)
  const d = svc.gameDetail(g.id);
  assert.strictEqual(d.state.finished, true);
  assert.strictEqual(d.legs.length, 2);
  assert.strictEqual(d.legs[0].finish, 141);
  assert.strictEqual(d.legs[1].bullFinish, true);
  // Jede Aufnahme zählt nur einmal: 180, 180 bei „180“; 177, 174 bei „171+“; 141, 150 bei „140+“
  const ap = d.state.players[annaSide];
  assert.deepStrictEqual([ap.count180, ap.count171, ap.count140], [2, 2, 2]);
  assert.ok(!('visits' in d) || !d.visits.some((v) => 'client_id' in v));
  const g2 = svc.createFriendly({ a: [player('X')], b: [player('Y')] });
  svc.addVisit(g2.id, { score: 171 }); svc.addVisit(g2.id, { score: 0 }); svc.addVisit(g2.id, { score: 160 }); svc.addVisit(g2.id, { score: 0 });
  const last = svc.addVisit(g2.id, { score: 170 });
  assert.strictEqual(svc.gameDetail(g2.id).legs[0].bullFinish, true, '170 geht nur über Bull');
  assert.ok(last);
});

test('Spielerstatistik (Rangliste)', () => {
  const { svc, player } = setup();
  const [a, b, c] = ['Anna', 'Bernd', 'Carla'].map(player);
  const comp = svc.saveCompetition({ name: 'Cup', kind: 'league', start_score: 501, legs_to_win: 1 });
  svc.setEntrants(comp.id, [a, b, c].map((p) => ({ player1_id: p })));
  const fx = svc.startCompetition(comp.id).fixtures;
  // Anna gewinnt beide Spiele mit 180, 180, 141 (9 Darts); Gegner werfen 60er
  for (const f of fx.filter((x) => [x.games[0].a1, x.games[0].b1].includes(a))) {
    const g = f.games[0];
    const annaSide = g.a1 === a ? 0 : 1;
    for (const s of [180, 180, 141]) {
      if (svc.getGame(g.id).state.turn !== annaSide) svc.addVisit(g.id, { score: 60 });
      svc.addVisit(g.id, { score: s });
    }
  }
  const stats = svc.playerStats(comp.id);
  const anna = stats[0];
  assert.strictEqual(anna.name, 'Anna', 'Anna führt nach Average');
  assert.strictEqual(anna.average, 167);
  assert.deepStrictEqual([anna.games, anna.won, anna.count180, anna.count171, anna.count140, anna.highFinish, anna.bestLeg, anna.checkouts], [2, 2, 4, 0, 2, 141, 9, 2]);
  assert.strictEqual(anna.first9, 167);
  assert.ok(stats.find((s) => s.name === 'Bernd').average === 60);
  assert.strictEqual(svc.playerStats(comp.id, 'ko').length, 0, 'Liga hat keine K.-o.-Spiele');
});

test('Schreiber: spätere Gruppenspiele behalten einen Schreiber der eigenen Gruppe', () => {
  const { svc, player } = setup();
  const board = svc.saveBoard({ name: 'Board 1' }).id;
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(c.id);
  const groupOf = new Map(comp.entrants.map((e) => [e.player1_id, e.group_no]));
  const a = comp.fixtures.filter((f) => f.stage === 'group' && f.group_no === 1);
  const r1 = a.filter((f) => f.round === 1).map((f) => f.games[0]);
  // Ganze Gruppe A spielt gleichzeitig (z. B. von Hand gestartet)
  svc.addVisit(r1[0].id, { score: 60 });
  svc.addVisit(r1[1].id, { score: 60 });
  // Spätere Spiele der Gruppe A: geplanter Schreiber bleibt aus Gruppe A
  const later = a.filter((f) => f.round > 1).map((f) => svc.getGame(f.games[0].id));
  for (const g of later) assert.strictEqual(groupOf.get(g.marker_id), 1, `${g.label}: ${g.marker_name}`);
  // Wird ein solches Spiel aufs Board gelegt, während alle aus Gruppe A spielen, schreibt niemand aus der Gruppe (das Spiel wartet)
  const g = svc.setBoard(later[0].id, board);
  assert.notStrictEqual(groupOf.get(g.marker_id), 1, 'aus der eigenen Gruppe ist niemand frei');
  // Erstes Spiel ist fertig → Spieler der Gruppe A sind frei und übernehmen
  win(svc, r1[0].id, 0);
  const after = svc.getGame(later[0].id);
  assert.strictEqual(groupOf.get(after.marker_id), 1, 'jetzt Schreiber aus der eigenen Gruppe');
});

test('K.-o. nach Gruppen: Freilose an Gruppensieger, unter ihnen wenigste Gegenlegs, dann Average', () => {
  for (let run = 0; run < 5; run++) {
    const { svc, player } = setup();
    const skill = new Map();
    const ids = Array.from({ length: 9 }, (_, i) => { const p = player('P' + i); skill.set(p, 60 + 12 * i); return p; });
    const c = svc.saveCompetition({ name: 'F', format: 'groups_ko', groups_count: 3, qualifiers: 2, ...S301 });
    svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
    let comp = svc.startCompetition(c.id);
    // Der Stärkere gewinnt; seine Aufnahmen bestimmen den Average (höhere „skill“ = höherer Average)
    for (const f of comp.fixtures.filter((x) => x.stage === 'group')) {
      let g = svc.getGame(f.games[0].id);
      const side = skill.get(g.a1) > skill.get(g.b1) ? 0 : 1;
      const s = skill.get(side ? g.b1 : g.a1);
      while (!g.state.finished) {
        const rem = g.state.players[g.state.turn].remaining;
        let sc = g.state.turn === side ? (rem > 170 ? Math.min(s, rem - 2) : rem) : 0;
        while (!Darts.isValidVisitScore(sc) || (rem - sc > 0 && rem - sc < 2)) sc--;
        if (sc === rem && !Darts.isCheckoutPossible(rem)) sc = rem - 40;
        g = svc.addVisit(g.id, { score: sc });
      }
    }
    comp = svc.getCompetition(c.id);
    const quali = comp.groups.flatMap((gr) => gr.standings.slice(0, 2).map((r, i) => ({ id: r.entrantId, against: r.legsAgainst, avg: r.average, place: i, group: gr.group_no })));
    const best = [...quali].sort((a, b) => a.place - b.place || a.against - b.against || b.avg - a.avg).slice(0, 2).map((q) => q.id).sort();
    const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
    const byeHolders = r1.filter((f) => f.src1 === 'BYE' || f.src2 === 'BYE').map((f) => f.entrant1_id ?? f.entrant2_id).sort();
    assert.deepStrictEqual(byeHolders, best, 'Freilose: Gruppensieger, wenigste Gegenlegs, dann Average');
    const grp = new Map(quali.map((q) => [q.id, q.group]));
    for (const f of r1.filter((x) => x.entrant1_id && x.entrant2_id)) assert.notStrictEqual(grp.get(f.entrant1_id), grp.get(f.entrant2_id), 'keine Paarung aus derselben Gruppe');
  }
});

test('Freilos-Vergabe: Gruppensieger zuerst, unter ihnen Gegenlegs, dann Average', () => {
  // 6 Plätze: 2 Freilose (fx 1 und 3), 2 Paarungen; 3 Gruppensieger
  const slots = [
    { fx: 1, n: 1, position: 0, bye: true, entrantId: 11 },
    { fx: 2, n: 1, position: 1, bye: false, entrantId: 12 }, { fx: 2, n: 2, position: 1, bye: false, entrantId: 13 },
    { fx: 3, n: 1, position: 2, bye: true, entrantId: 14 },
    { fx: 4, n: 1, position: 3, bye: false, entrantId: 15 }, { fx: 4, n: 2, position: 3, bye: false, entrantId: 16 },
  ];
  const info = new Map([
    [11, { legsAgainst: 3, average: 70, place: 1, group: 1 }], // Sieger, aber meiste Gegenlegs → kein Freilos
    [12, { legsAgainst: 0, average: 45, place: 2, group: 2 }], // Zweiter: trotz 0 Gegenlegs kein Freilos
    [13, { legsAgainst: 2, average: 60, place: 1, group: 3 }], // Sieger, 2 Gegenlegs, Ø 60
    [14, { legsAgainst: 2, average: 55, place: 2, group: 1 }],
    [15, { legsAgainst: 2, average: 65, place: 1, group: 2 }], // Sieger, 2 Gegenlegs, Ø 65 → vor 13
    [16, { legsAgainst: 4, average: 80, place: 2, group: 3 }],
  ]);
  const out = schedule.byesByRecord(slots, (e) => info.get(e));
  const byes = out.filter((s) => s.bye).map((s) => s.entrantId).sort();
  assert.deepStrictEqual(byes, [13, 15]);
  // Rest: keine Paarung aus derselben Gruppe
  const pairs = [2, 4].map((fx) => out.filter((s) => s.fx === fx).map((s) => info.get(s.entrantId).group));
  for (const [a, b] of pairs) assert.notStrictEqual(a, b);
});

test('Partie abbrechen: freies Spiel gelöscht, Turnierspiel wieder offen', () => {
  const { svc, player } = setup();
  const board = svc.saveBoard({ name: 'Board 1' }).id;
  // Freies Spiel wird gelöscht
  const f = svc.createFriendly({ a: [player('A')], b: [player('B')] });
  svc.setBoard(f.id, board);
  svc.addVisit(f.id, { score: 60 });
  assert.deepStrictEqual(svc.abortGame(f.id), { deleted: true });
  assert.throws(() => svc.getGame(f.id), /nicht gefunden|Spiel/);
  // Turnierspiel: Würfe weg, Board frei, wieder offen, kann neu gestartet werden
  const ids = ['C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(c.id);
  const gid = comp.fixtures.find((x) => x.stage === 'ko' && x.round === 1).games[0].id;
  svc.setBoard(gid, board);
  svc.addVisit(gid, { score: 100 });
  svc.addVisit(gid, { score: 45 });
  assert.strictEqual(svc.getGame(gid).status, 'live');
  const g = svc.abortGame(gid);
  assert.strictEqual(g.status, 'pending');
  assert.strictEqual(g.visits.length, 0);
  assert.strictEqual(g.board_id, null);
  assert.strictEqual(g.started_at, null);
  assert.strictEqual(svc.getCompetition(c.id).fixtures.find((x) => x.games[0].id === gid).status, 'pending');
  win(svc, gid, 1);
  // Beendete Spiele lassen sich nicht abbrechen
  assert.throws(() => svc.abortGame(gid), /bereits beendet/);
});

test('Eingabe Pfeil für Pfeil: Summe, Checkout und Bust', () => {
  const D = (n, mult = 1) => ({ n, mult });
  // normale Aufnahme
  assert.deepStrictEqual(Darts.evaluateDarts(501, [D(18, 3), D(5), D(20, 3)]), { sum: 119, rest: 382, status: 'done', count: 3 });
  assert.strictEqual(Darts.evaluateDarts(501, [D(18, 3)]).status, 'open');
  assert.strictEqual(Darts.dartLabel(D(18, 3)), 'T18');
  assert.strictEqual(Darts.dartLabel(D(25, 2)), 'Bull');
  assert.strictEqual(Darts.dartValue(D(25, 3)), null, 'Triple 25 gibt es nicht');
  // Checkout mit Doppel nach 2 Darts
  assert.deepStrictEqual(Darts.evaluateDarts(56, [D(16), D(20, 2)]), { sum: 56, rest: 0, status: 'checkout', count: 2, bullFinish: false });
  // Bull-Finish
  assert.strictEqual(Darts.evaluateDarts(50, [D(25, 2)]).bullFinish, true);
  // Rest 0 ohne Doppel = Bust (Double Out), bei Single Out ein Checkout
  assert.strictEqual(Darts.evaluateDarts(40, [D(20), D(20)]).status, 'bust');
  assert.strictEqual(Darts.evaluateDarts(40, [D(20), D(20)], false).status, 'checkout');
  // Überworfen und Rest 1
  assert.deepStrictEqual(Darts.evaluateDarts(20, [D(20, 3)]), { sum: 60, rest: -40, status: 'bust', count: 1 });
  assert.strictEqual(Darts.evaluateDarts(21, [D(20)]).status, 'bust');

  // Server: Bust-Kennzeichen wird übernommen, auch wenn die Punkte genau den Rest ergeben
  const { svc, player } = setup();
  const g = svc.createFriendly({ a: [player('A')], b: [player('B')], start_score: 301, legs_to_win: 1 });
  svc.addVisit(g.id, { score: 180 });
  svc.addVisit(g.id, { score: 0 });
  let m = svc.addVisit(g.id, { score: 121, bust: 1 });
  assert.strictEqual(m.state.players[0].remaining, 121, 'Bust zählt nicht');
  assert.strictEqual(m.visits.at(-1).bust, 1);
  svc.addVisit(g.id, { score: 0 });
  m = svc.addVisit(g.id, { score: 121, darts: 3 });
  assert.strictEqual(m.state.finished, true);
});

test('Ergebnis von Hand eintragen (Spieler muss weg)', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C', 'D'].map(player);
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', start_score: 301, legs_to_win: 2, ko_legs_to_win: 2 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const [sf1, sf2] = comp.fixtures.filter((f) => f.round === 1);
  const gid = sf1.games[0].id;
  // Es wurde schon geworfen: 1:1 nach Legs, dann muss Seite 2 weg → 2:1 für Seite 1
  const legWin = (side) => {
    const before = svc.getGame(gid).state.players[side].legsWon;
    let m = svc.getGame(gid);
    while (m.state.players[side].legsWon === before) {
      const rem = m.state.players[m.state.turn].remaining;
      m = svc.addVisit(gid, { score: m.state.turn === side ? (rem > 170 ? Math.min(180, rem - 40) : rem) : 0 });
    }
  };
  legWin(0);
  legWin(1);
  svc.addVisit(gid, { score: 100 });
  assert.throws(() => svc.setResult(gid, { legs1: 2, legs2: 2 }), /Ungültiges Ergebnis/);
  assert.throws(() => svc.setResult(gid, { legs1: 1, legs2: 0 }), /Ungültiges Ergebnis/);
  let g = svc.setResult(gid, { legs1: 2, legs2: 1 });
  assert.strictEqual(g.status, 'finished');
  assert.deepStrictEqual([g.legs1, g.legs2, g.winner_side], [2, 1, 0]);
  assert.strictEqual(g.state.finished, true);
  assert.strictEqual(g.state.manual, true);
  assert.ok(g.darts1 > 0, 'Geworfene Aufnahmen bleiben für die Statistik');
  // Sieger steht im Finale
  comp = svc.getCompetition(c.id);
  const fin = comp.fixtures.find((f) => f.round === 2);
  assert.strictEqual(fin.entrant1_id, sf1.entrant1_id);
  // Am Tablet: weder weiterwerfen noch Aufnahmen zurücknehmen
  assert.throws(() => svc.addVisit(gid, { score: 60 }), /beendet/);
  assert.throws(() => svc.undoVisit(gid), /Turnierleitung/);
  // Ergebnis zurücknehmen → Spiel läuft wieder mit dem geworfenen Stand
  g = svc.clearResult(gid);
  assert.strictEqual(g.status, 'live');
  assert.deepStrictEqual([g.legs1, g.legs2], [1, 1]);
  assert.strictEqual(svc.getCompetition(c.id).fixtures.find((f) => f.round === 2).entrant1_id, null);
  // Kampflos (noch kein Wurf) im anderen Halbfinale
  g = svc.setResult(sf2.games[0].id, { legs1: 0, legs2: 2 });
  assert.strictEqual(g.winner_side, 1);
  // Freie Spiele: kein Eintragen
  const f = svc.createFriendly({ a: [player('X')], b: [player('Y')] });
  assert.throws(() => svc.setResult(f.id, { legs1: 3, legs2: 0 }), /Turnier- und Ligaspielen/);
});

test('Schreiber: wer in einem nächsten Spiel an einem Board steht, schreibt kein anderes nächstes Spiel', () => {
  // Ganze Turniere durchspielen (auch mit wartenden Spielen hinter laufenden) und nach jedem Schritt prüfen
  for (let run = 0; run < 12; run++) {
    const { svc, player } = setup();
    const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }).id);
    const ids = Array.from({ length: 11 }, (_, i) => player('P' + i));
    const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 3, qualifiers: 2, ...S301 });
    svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
    svc.startCompetition(c.id, { shuffle: true });
    let r = run + 1; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    const check = (step) => {
      const live = svc.listGames({ status: 'live' });
      const soon = svc.liveNext().map((n) => svc.getGame(n.game_id));
      for (const g of soon) {
        if (!g.marker_id) continue;
        for (const o of [...live, ...soon].filter((x) => x.id !== g.id)) {
          const people = [o.a1, o.a2, o.b1, o.b2, o.marker_id];
          assert.ok(!people.includes(g.marker_id), `Lauf ${run}, Schritt ${step}: ${g.label} – Schreiber ${g.marker_name} steht auch in ${o.label} (${o.names.join(' – ')}, Schreiber ${o.marker_name})`);
        }
      }
    };
    for (let step = 0; step < 200; step++) {
      check(step);
      const live = svc.listGames({ status: 'live' });
      const next = svc.liveNext();
      const startable = next.filter((n) => !n.after);
      // Zufällig: Spiel beenden, nächstes Spiel starten oder ein Spiel hinter ein laufendes legen
      const x = rnd();
      if (live.length && (x < 0.45 || !startable.length)) win(svc, live[Math.floor(rnd() * live.length)].id, rnd() < 0.5 ? 0 : 1);
      else if (startable.length && x < 0.9) { const n = startable[0]; svc.setBoard(n.game_id, n.board_id); svc.addVisit(n.game_id, { score: 60 }); }
      else {
        const busyBoard = boards.find((b) => live.some((g) => g.board_id === b) && !svc.listGames({ status: 'pending' }).some((g) => g.board_id === b));
        const free = svc.listGames({ status: 'pending' }).find((g) => !g.board_id && !next.some((n) => n.game_id === g.id));
        if (busyBoard && free) svc.setBoard(free.id, busyBoard, { force: true });
        else if (live.length) win(svc, live[0].id, 0);
      }
      if (svc.getCompetition(c.id).status === 'finished') break;
    }
  }
});

test('Tabelle: bei Punkt- und Leg-Gleichstand entscheidet der direkte Vergleich, danach der Average', () => {
  const ents = ['A', 'B', 'C', 'D'].map((name, i) => ({ id: i + 1, name }));
  let fid = 0;
  const fx = (e1, e2, l1, l2, avg1 = 60, avg2 = 60) => ({
    id: ++fid, status: 'finished', entrant1_id: e1, entrant2_id: e2, score1: l1, score2: l2, legs1: l1, legs2: l2,
    winner_entrant_id: l1 > l2 ? e1 : e2, points1: avg1 * 10, darts1: 30, points2: avg2 * 10, darts2: 30,
  });
  // A und B: je 2 Siege, Legs 5:4 – B hat A geschlagen, A hat den höheren Average
  const fixtures = [fx(1, 2, 1, 2, 90, 40), fx(1, 3, 2, 1, 90, 40), fx(1, 4, 2, 1, 90, 40),
    fx(2, 3, 2, 1, 40, 40), fx(2, 4, 1, 2, 40, 40), fx(3, 4, 2, 0, 40, 40)];
  const t = schedule.standings(ents, fixtures);
  const a = t.find((r) => r.name === 'A'); const b = t.find((r) => r.name === 'B');
  assert.deepStrictEqual([a.points, a.legDiff], [b.points, b.legDiff], 'A und B sind punkt- und leggleich');
  assert.ok(a.average > b.average);
  assert.ok(t.indexOf(b) < t.indexOf(a), 'B vor A wegen des direkten Vergleichs');
  assert.ok(b.byH2h && a.byH2h);
  // Dreier-Gleichstand im Kreis (jeder schlägt einen): direkter Vergleich gleich → Average entscheidet
  const ring = [fx(1, 2, 2, 1, 50, 40), fx(2, 3, 2, 1, 40, 70), fx(3, 1, 2, 1, 70, 50)];
  assert.deepStrictEqual(schedule.standings(ents.slice(0, 3), ring).map((r) => r.name), ['C', 'A', 'B']);
});

test('Spieler zieht zurück: Gruppe – Rest kampflos verloren, hinten in der Tabelle, schreibt nicht; aufheben', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 2, qualifiers: 2, ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const e = comp.entrants.find((x) => x.group_no === 1);
  const mine = (cc) => cc.fixtures.filter((f) => f.stage === 'group' && [f.entrant1_id, f.entrant2_id].includes(e.id));
  // Er gewinnt sein erstes Spiel, ein weiteres läuft gerade (er führt), dann zieht er zurück
  const [f1, f2, f3] = mine(comp);
  win(svc, f1.games[0].id, f1.entrant1_id === e.id ? 0 : 1);
  svc.addVisit(f2.games[0].id, { score: 60 });
  comp = svc.withdrawEntrant(c.id, e.id);
  const after = mine(comp);
  assert.ok(after.every((f) => f.status === 'finished'), 'alle seine Spiele sind gewertet');
  assert.strictEqual(after.find((f) => f.id === f1.id).winner_entrant_id, e.id, 'gespieltes Ergebnis bleibt');
  for (const f of [f2, f3]) assert.notStrictEqual(after.find((x) => x.id === f.id).winner_entrant_id, e.id, 'offene Spiele gewinnt der Gegner');
  const table = comp.groups[0].standings;
  assert.strictEqual(table[table.length - 1].entrantId, e.id, 'steht hinten');
  assert.ok(table[table.length - 1].withdrawn);
  assert.ok(!svc.listGames({ status: 'pending' }).some((g) => g.marker_id === e.player1_id), 'schreibt nicht mehr');
  assert.throws(() => svc.withdrawEntrant(c.id, e.id), /bereits/);
  // Versehentlich? Rückzug aufheben → seine offenen Spiele sind wieder offen, das gespielte bleibt
  comp = svc.reinstateEntrant(c.id, e.id);
  const back = mine(comp);
  assert.strictEqual(back.find((f) => f.id === f1.id).status, 'finished');
  assert.ok([f2, f3].every((f) => back.find((x) => x.id === f.id).status !== 'finished'), 'wieder offen');
  assert.strictEqual(svc.getGame(f2.games[0].id).visits.length, 1, 'Aufnahmen des laufenden Spiels sind noch da');
});

test('Spieler zieht zurück: K.-o. – auch das nächste Spiel gewinnt der Gegner kampflos', () => {
  const { svc, player } = setup();
  const ids = Array.from({ length: 8 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'K', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
  // Sieger von Spiel 1 zieht zurück, bevor sein Viertelfinal-Gegner feststeht
  win(svc, r1[0].games[0].id, 0);
  comp = svc.withdrawEntrant(c.id, r1[0].entrant1_id);
  win(svc, r1[1].games[0].id, 1);
  comp = svc.getCompetition(c.id);
  const sf = comp.fixtures.find((f) => f.stage === 'ko' && f.round === 2 && [f.entrant1_id, f.entrant2_id].includes(r1[0].entrant1_id));
  assert.strictEqual(sf.status, 'finished', 'kampflos gewertet, sobald der Gegner feststeht');
  assert.strictEqual(sf.winner_entrant_id, r1[1].entrant2_id);
  assert.ok(sf.games[0].walkover);
  assert.ok(svc.listBoards().every(() => true));
});

test('Freilos gegen Freilos: Begegnung der nächsten Runde ist sofort ein spielbares Spiel', () => {
  const { svc, player } = setup();
  [1, 2].forEach((i) => svc.saveBoard({ name: 'Board ' + i }));
  const ids = ['A', 'B', 'C', 'D', 'E'].map(player);
  const c = svc.saveCompetition({ name: 'K', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(c.id);
  const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
  const byes = r1.filter((f) => f.status === 'bye').map((f) => f.winner_entrant_id);
  const r2 = comp.fixtures.find((f) => f.round === 2 && byes.includes(f.entrant1_id) && byes.includes(f.entrant2_id));
  assert.ok(r2, 'zwei Freilos-Gewinner treffen aufeinander');
  assert.strictEqual(r2.status, 'pending');
  assert.strictEqual(r2.games.length, 1);
  assert.ok(svc.listGames({ status: 'pending' }).some((g) => g.id === r2.games[0].id), 'steht in der Spieleliste');
  assert.ok(svc.liveNext().some((n) => n.game_id === r2.games[0].id), 'wird an einem Board vorgeschlagen');
});

test('Jeder gegen jeden, 6 Spieler auf 3 Boards: alle spielen gleichzeitig, Spieler schreiben selbst', () => {
  const { svc, player } = setup();
  [1, 2, 3].forEach((i) => svc.saveBoard({ name: 'Board ' + i }));
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'JgJ', format: 'roundrobin', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const next = svc.liveNext();
  assert.strictEqual(next.length, 3, 'alle drei Boards bekommen ein Spiel');
  for (const n of next) { svc.setBoard(n.game_id, n.board_id); svc.addVisit(n.game_id, { score: 60 }); }
  const live = svc.listGames({ status: 'live' });
  assert.strictEqual(live.length, 3);
  assert.ok(live.every((g) => !g.marker_id), 'niemand ist frei → kein Schreiber');
  // Ein Spiel endet: die beiden sind frei. Ihr nächstes Spiel kommt nur, wenn beide Gegner frei sind –
  // spätestens am Ende wurden alle 15 Spiele gespielt
  let played = 0;
  for (let i = 0; i < 40; i++) {
    const l = svc.listGames({ status: 'live' });
    for (const n of svc.liveNext().filter((x) => !x.after)) { svc.setBoard(n.game_id, n.board_id); svc.addVisit(n.game_id, { score: 60 }); }
    const now = svc.listGames({ status: 'live' });
    if (!now.length) break;
    // Wer schreibt, spielt nicht gleichzeitig
    const playing = new Set(now.flatMap((g) => [g.a1, g.b1]));
    assert.ok(now.every((g) => !g.marker_id || !playing.has(g.marker_id)));
    win(svc, now[0].id, 0); played++;
    void l;
  }
  assert.strictEqual(played, 15);
  assert.strictEqual(svc.getCompetition(c.id).status, 'finished');
});

test('Niemand an zwei Boards: Start abgelehnt, zugewiesenes Spiel wartet und das Board bekommt ein anderes', () => {
  const { svc, player } = setup();
  const [b1, b2, b3] = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }));
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'JgJ', format: 'roundrobin', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const pl = (g) => [g.a1, g.b1];
  const open = () => svc.listGames({ status: 'pending' });
  const next = (b) => svc.listBoards().find((x) => x.id === b.id).next_game_id;
  const first = open()[0];
  svc.setBoard(first.id, b1.id); svc.openGame(first.id);
  // Turnierleitung weist Board 2 ein Spiel mit einem Spieler von Board 1 zu
  const clash = open().find((g) => pl(g).some((p) => pl(first).includes(p)));
  svc.setBoard(clash.id, b2.id);
  assert.throws(() => svc.openGame(clash.id), (e) => e.status === 409 && /spielt noch auf Board 1/.test(e.message));
  assert.strictEqual(svc.getGame(clash.id).status, 'pending');
  const other = svc.getGame(next(b2));
  assert.ok(!pl(other).some((p) => pl(first).includes(p)), 'Board 2 bekommt eine andere Begegnung');
  // Zwei zugewiesene Spiele mit demselben Spieler an zwei freien Boards: nur eines wird gezeigt
  const rest = open().filter((g) => !g.board_id && !pl(g).some((p) => pl(first).includes(p)));
  const x = rest[0];
  const y = rest.find((g) => g.id !== x.id && pl(g).some((p) => pl(x).includes(p)));
  svc.setBoard(clash.id, null, { force: true }); svc.setBoard(x.id, b2.id); svc.setBoard(y.id, b3.id);
  assert.strictEqual(next(b2), x.id);
  assert.notStrictEqual(next(b3), y.id);
  // Sobald die Spieler frei sind, ist das zugewiesene Spiel wieder dran
  svc.openGame(x.id); win(svc, x.id, 0);
  assert.strictEqual(next(b3), y.id);
  svc.openGame(y.id);
  assert.strictEqual(svc.getGame(y.id).status, 'live');
});

test('Wer zuerst angezeigt wird, behält sein Spiel – das andere Board sucht sich ein neues', () => {
  // Jedes Board einmal als das, das stehen bleiben muss (auch gegen die Board-Reihenfolge)
  for (const keep of [0, 1, 2]) {
    const { svc, player } = setup();
    const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }));
    const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(player);
    const c = svc.saveCompetition({ name: 'JgJ', format: 'roundrobin', ...S301 });
    svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
    svc.startCompetition(c.id);
    const next = (b) => svc.listBoards().find((x) => x.id === b.id).next_game_id;
    const shown = svc.getGame(next(boards[keep]));
    const pl = (g) => [g.a1, g.b1];
    // Einem anderen Board wird ein Spiel mit einem der angezeigten Spieler zugewiesen
    const other = boards[(keep + 1) % 3];
    const clash = svc.listGames({ status: 'pending' }).find((g) => g.id !== shown.id && pl(g).some((p) => pl(shown).includes(p)));
    svc.setBoard(clash.id, other.id);
    assert.strictEqual(next(boards[keep]), shown.id, `Board ${keep + 1} behält sein Spiel`);
    const repl = svc.getGame(next(other));
    assert.ok(!pl(repl).some((p) => pl(shown).includes(p)), 'das andere Board zeigt ein Spiel mit freien Spielern');
    // Ein Tablet will das angezeigte Spiel bzw. einen der Spieler holen: Hinweis; am eigenen Board nicht
    assert.match(svc.announcedElsewhere(shown.id, other.id), new RegExp(`steht schon an Board ${keep + 1}`));
    assert.match(svc.announcedElsewhere(clash.id, other.id), /steht schon an Board/);
    assert.strictEqual(svc.announcedElsewhere(shown.id, boards[keep].id), null);
    // Gestartet: läuft weiter, egal was danach zugewiesen wird
    svc.setBoard(shown.id, boards[keep].id); svc.openGame(shown.id);
    assert.strictEqual(svc.getGame(shown.id).status, 'live');
    assert.notStrictEqual(next(other), clash.id);
  }
});

test('Kein Leerlauf: andere offene Spiele werden vorgezogen, solange die angezeigten nicht gestartet sind', () => {
  const { svc, player } = setup();
  const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }));
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'JgJ', format: 'roundrobin', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const start = (n) => { svc.setBoard(n.game_id, n.board_id); svc.openGame(n.game_id); };
  const finish = (b) => svc.setResult(svc.listGames({ status: 'live' }).find((g) => g.board_id === b.id).id, { legs1: S301.legs_to_win, legs2: 0 });
  svc.liveNext().forEach(start);
  finish(boards[0]); finish(boards[2]);
  assert.deepStrictEqual(svc.liveNext().map((n) => n.board_id), [boards[0].id, boards[2].id]);
  finish(boards[1]);
  const next = svc.liveNext();
  assert.strictEqual(next.length, 3, 'alle drei Boards');
  assert.strictEqual(new Set(next.flatMap((n) => n.names)).size, 6);
  assert.deepStrictEqual(svc.liveNext(), next, 'bleibt danach stehen');
  // Eines gestartet: Das bleibt, auch die anderen beiden springen nicht mehr
  start(next[0]);
  assert.deepStrictEqual(svc.liveNext().map((n) => n.game_id), next.slice(1).map((n) => n.game_id));
  // Beide neuen Spiele laufen schon, wenn das dritte endet: laufende bleiben, das Board wartet
  next.slice(1).forEach(start);
  finish(boards[0]); finish(boards[2]);
  svc.liveNext().forEach(start);
  const running = svc.listGames({ status: 'live' }).map((g) => g.id).sort();
  finish(boards[1]);
  assert.deepStrictEqual(svc.liveNext(), []);
  assert.strictEqual(svc.listGames({ status: 'live' }).filter((g) => running.includes(g.id)).length, 2);
});

test('Mannschaft: Aufstellung je Halbzeit, 2. Halbzeit rückt der Gast eine Position weiter', () => {
  const { svc, player } = setup();
  const heim = ['H1', 'H2', 'H3', 'H4', 'H5'].map(player);
  const gast = ['G1', 'G2', 'G3', 'G4', 'G5'].map(player);
  const t1 = svc.saveTeam({ name: 'Heim', playerIds: heim });
  const t2 = svc.saveTeam({ name: 'Gast', playerIds: gast });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: t1.id }, { team_id: t2.id }]);
  let comp = svc.startCompetition(c.id);
  assert.deepStrictEqual(comp.half_plan, { size: 6, singles: 4, doubles: 2, pattern: 'EEEEDD' });
  const f = comp.fixtures[0];
  const heimSide = comp.entrants.find((e) => e.id === f.entrant1_id).team_id === t1.id ? 0 : 1;
  const [H, G] = heimSide === 0 ? [heim, gast] : [gast, heim];   // H = Spieler der Seite 0, G = Seite 1
  const lineup = (ps) => ({ singles: ps.slice(0, 4), doubles: [[ps[0], ps[4]], [ps[1], ps[2]]] });
  // Nur eine Seite eingetragen: Spiele noch nicht spielbereit
  let r = svc.setHalfLineup(f.id, { half: 1, side: 0, ...lineup(H) });
  assert.ok(r.games.slice(0, 6).every((g) => g.status === 'waiting'));
  r = svc.setHalfLineup(f.id, { half: 1, side: 1, ...lineup(G) });
  const g1 = r.games;
  for (let i = 0; i < 4; i++) assert.deepStrictEqual([g1[i].a1, g1[i].b1], [H[i], G[i]], `Einzel ${i + 1}: Position ${i + 1} gegen ${i + 1}`);
  assert.deepStrictEqual([g1[4].a1, g1[4].a2, g1[4].b1, g1[4].b2], [H[0], H[4], G[0], G[4]], 'Doppel 1');
  assert.deepStrictEqual([g1[5].a1, g1[5].a2, g1[5].b1, g1[5].b2], [H[1], H[2], G[1], G[2]], 'Doppel 2');
  assert.ok(g1.slice(0, 6).every((g) => g.status === 'pending'));
  assert.ok(g1.slice(6).every((g) => g.status === 'waiting'), '2. Halbzeit noch offen');
  // 2. Halbzeit: Heim 1 – Gast 4, Heim 2 – Gast 1, Heim 3 – Gast 2, Heim 4 – Gast 3
  svc.setHalfLineup(f.id, { half: 2, side: 0, ...lineup(H) });
  r = svc.setHalfLineup(f.id, { half: 2, side: 1, ...lineup(G) });
  const pairs = r.games.slice(6, 10).map((g) => [H.indexOf(g.a1) + 1, G.indexOf(g.b1) + 1]);
  assert.deepStrictEqual(pairs, [[1, 4], [2, 1], [3, 2], [4, 3]]);
  // Prüfungen
  assert.throws(() => svc.setHalfLineup(f.id, { half: 1, side: 0, singles: [H[0], H[0], H[2], H[3]], doubles: lineup(H).doubles }), /nur ein Einzel/);
  assert.throws(() => svc.setHalfLineup(f.id, { half: 1, side: 0, singles: [G[0], H[1], H[2], H[3]], doubles: lineup(H).doubles }), /gehört nicht/);
  // Begonnenes Spiel lässt sich nicht mehr umstellen, unverändert neu speichern geht
  svc.addVisit(g1[0].id, { score: 60 });
  assert.throws(() => svc.setHalfLineup(f.id, { half: 1, side: 0, singles: [H[4], H[1], H[2], H[3]], doubles: lineup(H).doubles }), /bereits begonnen/);
  svc.setHalfLineup(f.id, { half: 1, side: 0, ...lineup(H) });
  assert.deepStrictEqual(svc.getCompetition(c.id).fixtures[0].lineups[1][0], lineup(H));
});

test('Spielbericht: Highlights einer Begegnung (Highscore, Highfinish, Shortleg)', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B'].map(player);
  const c = svc.saveCompetition({ name: 'K', format: 'ko', start_score: 501, legs_to_win: 1, ko_legs_to_win: 1 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const f = svc.startCompetition(c.id).fixtures[0];
  const g = f.games[0];
  for (const s of [180, 26, 180, 45, 141]) svc.addVisit(g.id, { score: s, darts: 3 });
  const hl = svc.fixtureHighlights(f.id);
  const thrower = svc.getGame(g.id).sides[0][0].name;
  assert.deepStrictEqual(hl.highscore.map((e) => [e.name, e.value, e.game_no, e.side]), [[thrower, 180, 1, 0], [thrower, 180, 1, 0]]);
  assert.deepStrictEqual(hl.highfinish.map((e) => [e.value, e.side]), [[141, 0]]);
  assert.deepStrictEqual(hl.shortgame.map((e) => [e.value, e.game_no]), [[9, 1]]);
  assert.strictEqual(hl.bullfinish.length, 0);
});

test('Mannschaft: Spieltagskader (höchstens 8) begrenzt die Auswahl', () => {
  const { svc, player } = setup();
  const heim = Array.from({ length: 10 }, (_, i) => player('H' + i));
  const gast = Array.from({ length: 5 }, (_, i) => player('G' + i));
  const t1 = svc.saveTeam({ name: 'Heim', playerIds: heim });
  const t2 = svc.saveTeam({ name: 'Gast', playerIds: gast });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: t1.id }, { team_id: t2.id }]);
  const comp = svc.startCompetition(c.id);
  const f = comp.fixtures[0];
  const side = comp.entrants.find((e) => e.id === f.entrant1_id).team_id === t1.id ? 0 : 1;
  // höchstens 8
  assert.throws(() => svc.setSquad(f.id, { side, players: heim.slice(0, 9) }), /höchstens 8/);
  const kader = heim.slice(0, 6);
  svc.setSquad(f.id, { side, players: kader });
  assert.deepStrictEqual(svc.getCompetition(c.id).fixtures[0].squads[side], kader);
  assert.deepStrictEqual(svc.getGame(f.games[0].id).squads[side], kader, 'Spiel kennt den Kader (Tablet-Auswahl)');
  // Aufstellung nur aus dem Kader
  const outsider = heim[8];
  const lu = (ps) => ({ singles: ps.slice(0, 4), doubles: [[ps[0], ps[4]], [ps[1], ps[5]]] });
  assert.throws(() => svc.setHalfLineup(f.id, { half: 1, side, ...lu([outsider, ...kader.slice(1)]) }), /Spieltagskader/);
  svc.setHalfLineup(f.id, { half: 1, side, ...lu(kader) });
  // Kader verkleinert: Halbzeit-Aufstellung mit dem Entfernten fällt weg, seine Spiele sind wieder offen
  svc.setSquad(f.id, { side, players: kader.slice(1) });
  const after = svc.getCompetition(c.id).fixtures[0];
  assert.ok(!after.lineups[1]?.[side], 'Halbzeit-Aufstellung muss neu eingetragen werden');
  const col = side === 0 ? 'a1' : 'b1';
  assert.strictEqual(svc.getGame(f.games[0].id)[col], null, 'Spiel 1 wieder offen');
  assert.strictEqual(svc.getGame(f.games[1].id)[col], kader[1], 'andere Spiele bleiben besetzt');
  // doppelt im Kader → Fehler
  assert.throws(() => svc.setSquad(f.id, { side, players: [kader[1], kader[1]] }), /doppelt/);
  // „In den Spielbericht übernehmen“: Einzel aus Spieler 1–4, Doppel leer
  const k2 = kader.slice(1);
  svc.setHalfLineup(f.id, { half: 1, side, singles: k2.slice(0, 4), doubles: [] });
  const gs = svc.getCompetition(c.id).fixtures[0].games;
  assert.deepStrictEqual(gs.slice(0, 4).map((g) => g[col]), k2.slice(0, 4), 'Einzel 1–4 = Spieler 1–4');
  assert.ok(gs.slice(4, 6).every((g) => g[col] === null && g.status === 'waiting'), 'Doppel bleiben offen');
  assert.throws(() => svc.setHalfLineup(f.id, { half: 1, side, singles: k2.slice(0, 4), doubles: [[k2[0]], []] }), /beide Spieler/);
  // Auswahl direkt in der Spieleliste: Seite für Seite, nur aus dem Kader
  const g7 = gs[6];
  const key = side === 0 ? 'a' : 'b';
  const other = side === 0 ? 'b' : 'a';
  let g = svc.setLineup(g7.id, { [key]: [k2[4]] });
  assert.strictEqual(g.status, 'waiting', 'nur eine Seite gewählt');
  assert.throws(() => svc.setLineup(g7.id, { [key]: [heim[9]] }), /Spieltagskader/);
  g = svc.setLineup(g7.id, { [other]: [gast[0]] });
  assert.strictEqual(g.status, 'pending', 'beide Seiten gewählt');
  assert.strictEqual(g[side === 0 ? 'a1' : 'b1'], k2[4], 'erste Seite bleibt erhalten');
  g = svc.setLineup(g7.id, { [key]: [] });
  assert.strictEqual(g.status, 'waiting', 'Seite wieder geleert');
});

test('Mannschaft: Heim und Gast tauschen, Aufstellungen bleiben bei ihrer Mannschaft', () => {
  const { svc, player } = setup();
  const A = ['A1', 'A2', 'A3', 'A4', 'A5'].map(player);
  const B = ['B1', 'B2', 'B3', 'B4', 'B5'].map(player);
  const tA = svc.saveTeam({ name: 'A-Team', playerIds: A });
  const tB = svc.saveTeam({ name: 'B-Team', playerIds: B });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: tA.id }, { team_id: tB.id }]);
  let comp = svc.startCompetition(c.id);
  const f = comp.fixtures[0];
  const sideOf = (cc, teamId) => (cc.entrants.find((e) => e.id === cc.fixtures[0].entrant1_id).team_id === teamId ? 0 : 1);
  const aSide = sideOf(comp, tA.id);
  const lu = (ps) => ({ singles: ps.slice(0, 4), doubles: [[ps[0], ps[4]], [ps[1], ps[2]]] });
  for (const half of [1, 2]) { svc.setHalfLineup(f.id, { half, side: aSide, ...lu(A) }); svc.setHalfLineup(f.id, { half, side: 1 - aSide, ...lu(B) }); }
  svc.swapHomeAway(f.id);
  comp = svc.getCompetition(c.id);
  const f2 = comp.fixtures[0];
  assert.strictEqual(sideOf(comp, tA.id), 1 - aSide, 'A-Team hat die Seite gewechselt');
  assert.deepStrictEqual(f2.lineups[1][1 - aSide], lu(A), 'Aufstellung wandert mit');
  // Heim = Seite 0; 2. Halbzeit: Heim 1 – Gast 4, Heim 2 – Gast 1 …
  const [H, G] = aSide === 0 ? [B, A] : [A, B];   // nach dem Tausch
  const pairs = f2.games.slice(6, 10).map((g) => [H.indexOf(g.a1) + 1, G.indexOf(g.b1) + 1]);
  assert.deepStrictEqual(pairs, [[1, 4], [2, 1], [3, 2], [4, 3]]);
  assert.deepStrictEqual(f2.games.slice(0, 4).map((g) => [H.indexOf(g.a1) + 1, G.indexOf(g.b1) + 1]), [[1, 1], [2, 2], [3, 3], [4, 4]]);
  // nach Spielbeginn nicht mehr
  svc.addVisit(f2.games[0].id, { score: 60 });
  assert.throws(() => svc.swapHomeAway(f.id), /schon begonnen/);
});

test('Mannschaft (Liga): Board 1 und 2 im Wechsel, Schreiber = Gast bei ungeraden, Heim bei geraden Spielen', () => {
  const { svc, player } = setup();
  const b1 = svc.saveBoard({ name: 'Board 1', sort: 1 }).id;
  const b2 = svc.saveBoard({ name: 'Board 2', sort: 2 }).id;
  svc.saveBoard({ name: 'Board 3', sort: 3 });
  const H = Array.from({ length: 4 }, (_, i) => player('H' + i));
  const G = Array.from({ length: 4 }, (_, i) => player('G' + i));
  const tH = svc.saveTeam({ name: 'Heimteam', playerIds: H });
  const tG = svc.saveTeam({ name: 'Gastteam', playerIds: G });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: tH.id }, { team_id: tG.id }]);
  let f = svc.startCompetition(c.id).fixtures[0];
  const fx = () => svc.getCompetition(c.id).fixtures.find((x) => x.id === f.id);
  // Einzel der 1. Halbzeit besetzen
  const homeIsH = f.games[0].team1_id === tH.id;
  for (let i = 0; i < 4; i++) svc.setLineup(f.games[i].id, { a: [homeIsH ? H[i] : G[i]], b: [homeIsH ? G[i] : H[i]] });
  f = fx();
  const home = f.games[0].team1_name, away = f.games[0].team2_name;
  // Schreiber: ungerade Spiele der Gast, gerade der Heimverein – keine Person
  assert.strictEqual(svc.getGame(f.games[0].id).marker_name, `${away} (Gast)`);
  assert.strictEqual(svc.getGame(f.games[1].id).marker_name, `${home} (Heim)`);
  assert.ok(f.games.every((g) => !g.marker_id), 'kein Spieler als Schreiber eingetragen');
  assert.throws(() => svc.setMarker(f.games[0].id, H[0]), /Mannschaft:/);
  // Boards: Spiel 1 → Board 1, Spiel 2 → Board 2, Board 3 bekommt nichts
  let next = svc.liveNext();
  const on = (b) => next.find((n) => n.board_id === b)?.game_id;
  assert.strictEqual(on(b1), f.games[0].id);
  assert.strictEqual(on(b2), f.games[1].id);
  assert.strictEqual(next.length, 2, 'drittes Board bleibt frei');
  // Spiel 1 läuft auf Board 1: Board 2 bleibt bei Spiel 2 (nimmt nicht Spiel 3)
  svc.setBoard(f.games[0].id, b1);
  svc.addVisit(f.games[0].id, { score: 60 });
  next = svc.liveNext();
  assert.strictEqual(on(b1), undefined);
  assert.strictEqual(on(b2), f.games[1].id);
  // Spiel 1 fertig, Spiel 2 noch nicht begonnen: Board 1 nimmt nicht Spiel 2, sondern Spiel 3
  win(svc, f.games[0].id, 0);
  next = svc.liveNext();
  assert.strictEqual(on(b1), f.games[2].id);
  assert.strictEqual(on(b2), f.games[1].id);
});

test('Boards je Wettbewerb: nur gewählte Boards bekommen Spiele, auch nach dem Start änderbar', () => {
  const { svc, player } = setup();
  const [b1, b2, b3] = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i, sort: i }).id);
  const ps = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'Klein', kind: 'tournament', format: 'roundrobin', boards: [b1, b2], ...S301 });
  assert.deepStrictEqual(svc.getCompetition(c.id).boards, [b1, b2]);
  assert.throws(() => svc.saveCompetition({ name: 'X', kind: 'tournament', boards: [] }, c.id), /mindestens ein Board/);
  svc.setEntrants(c.id, ps.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  let next = svc.liveNext();
  assert.deepStrictEqual(next.map((n) => n.board_id).sort(), [b1, b2], 'Board 3 bekommt nichts');
  // nach dem Start auf alle Boards erweitern
  svc.saveCompetition({ name: 'Klein', boards: [b1, b2, b3] }, c.id);
  assert.strictEqual(svc.getCompetition(c.id).boards, null, 'alle gewählt = alle Boards');
  next = svc.liveNext();
  assert.deepStrictEqual(next.map((n) => n.board_id).sort(), [b1, b2, b3]);
  // Liga mit Mannschaften: die ersten beiden gewählten Boards im Wechsel
  svc.saveCompetition({ name: 'Klein', boards: [b1] }, c.id);   // Turnier nur noch an Board 1
  const H = ['H1', 'H2', 'H3', 'H4'].map(player), G = ['G1', 'G2', 'G3', 'G4'].map(player);
  const tH = svc.saveTeam({ name: 'Heim', playerIds: H }), tG = svc.saveTeam({ name: 'Gast', playerIds: G });
  const l = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1, boards: [b2, b3] });
  svc.setEntrants(l.id, [{ team_id: tH.id }, { team_id: tG.id }]);
  const f = svc.startCompetition(l.id).fixtures[0];
  const homeIsH = f.games[0].team1_id === tH.id;
  for (let i = 0; i < 2; i++) svc.setLineup(f.games[i].id, { a: [homeIsH ? H[i] : G[i]], b: [homeIsH ? G[i] : H[i]] });
  next = svc.liveNext();
  const on = (b) => next.find((n) => n.board_id === b)?.game_id;
  assert.strictEqual(on(b2), f.games[0].id, 'Spiel 1 auf dem ersten gewählten Board');
  assert.ok(on(b3) === f.games[1].id, 'Spiel 2 auf dem zweiten gewählten Board');
  assert.strictEqual(next.find((n) => n.board_id === b1)?.competition_name, 'Klein', 'Board 1 bleibt beim Turnier');
});

test('Internetadresse für den QR-Code: wird bereinigt und gespeichert, leer = Adresse im Vereinsheim', () => {
  const { svc } = setup();
  assert.strictEqual(svc.tvSettings().public_url, '');
  assert.strictEqual(svc.savePublicUrl({ public_url: 'dart.meinverein.de/' }).public_url, 'https://dart.meinverein.de');
  assert.strictEqual(svc.savePublicUrl({ public_url: ' https://dart.meinverein.de ' }).public_url, 'https://dart.meinverein.de');
  assert.throws(() => svc.savePublicUrl({ public_url: 'https://dart verein.de' }), /Adresse wie/);
  assert.strictEqual(svc.tvSettings().public_url, 'https://dart.meinverein.de', 'ungültige Eingabe ändert nichts');
  assert.strictEqual(svc.savePublicUrl({ public_url: '' }).public_url, '');
});

test('Nächste Begegnung: Vorschläge anderer Boards bleiben stehen, wenn ein Tablet sein Spiel startet', () => {
  // Testabend: 11 Spieler, 3 Gruppen, 3 Boards – Board 1 startete, Board 2 und 3 zeigten plötzlich andere Spiele
  const { svc, player } = setup();
  const boards = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i }).id);
  const ids = Array.from({ length: 11 }, (_, i) => player('P' + i));
  const c = svc.saveCompetition({ name: 'G', format: 'groups_ko', groups_count: 3, qualifiers: 2, start_score: 301, legs_to_win: 2, ko_legs_to_win: 3 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  svc.startCompetition(c.id);
  const shown = () => Object.fromEntries(svc.listBoards().map((b) => [b.id, b.next_game_id]));
  for (const b of boards) {
    const before = shown();
    assert.ok(before[b], 'Board hat einen Vorschlag');
    svc.setBoard(before[b], b);                 // „Spiel starten“ am Tablet
    const held = shown();
    svc.addVisit(before[b], { score: 60 });     // erster Wurf
    const live = shown();
    for (const o of boards.filter((x) => x !== b && before[x])) {
      assert.strictEqual(held[o], before[o], `Board ${o} nach dem Holen`);
      assert.strictEqual(live[o], before[o], `Board ${o} nach dem ersten Wurf`);
    }
  }
});

/** Spielt die Gruppenphase mit zufälligen (aber festen) Siegern durch und liefert Gruppenplatz/Gruppe je Teilnehmer. */
function playGroups(svc, compId, seed) {
  let x = seed;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  for (const f of svc.getCompetition(compId).fixtures.filter((y) => y.stage === 'group')) for (const g of f.games) win(svc, g.id, rnd() < 0.5 ? 0 : 1);
  const comp = svc.getCompetition(compId);
  const where = new Map();
  for (const gr of comp.groups) gr.standings.forEach((r, i) => where.set(r.entrantId, { group: gr.group_no, place: i + 1 }));
  return { comp, where };
}

test('K.-o. nach Gruppen über Kreuz: 2 Fünfergruppen, alle weiter (Testabend)', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { svc, player } = setup();
    const c = svc.saveCompetition({ name: 'T', format: 'groups_ko', groups_count: 2, qualifiers: 5, ...S301 });
    svc.setEntrants(c.id, Array.from({ length: 10 }, (_, i) => ({ player1_id: player('P' + i) })));
    svc.startCompetition(c.id, { shuffle: true });
    const { comp, where } = playGroups(svc, c.id, seed);
    const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1).sort((a, b) => a.position - b.position);
    // Turnierbaum: je Hälfte (Begegnung 0–3 bzw. 4–7) die Plätze 1–5, Gruppen abwechselnd
    const half = (h) => r1.slice(h * 4, h * 4 + 4).flatMap((f) => [f.entrant1_id, f.entrant2_id]).filter(Boolean).map((e) => where.get(e));
    for (const h of [0, 1]) {
      const ps = half(h).sort((a, b) => a.place - b.place);
      assert.deepStrictEqual(ps.map((p) => p.place), [1, 2, 3, 4, 5], `Hälfte ${h}: je ein Spieler jedes Platzes`);
      for (let i = 1; i < 5; i++) assert.notStrictEqual(ps[i].group, ps[i - 1].group, `Hälfte ${h}: Gruppen abwechselnd (Platz ${i}/${i + 1})`);
    }
    // Freilose: die Plätze 1–3; Runde 1 nur 4. gegen 5. der anderen Gruppe
    for (const f of r1) {
      if (f.status === 'bye') assert.ok(where.get(f.entrant1_id ?? f.entrant2_id).place <= 3);
      else {
        const [a, b] = [where.get(f.entrant1_id), where.get(f.entrant2_id)];
        assert.notStrictEqual(a.group, b.group);
        assert.deepStrictEqual([a.place, b.place].sort(), [4, 5]);
      }
    }
    // Runde 2 zwischen zwei Freilos-Inhabern: nie dieselbe Gruppe
    for (const f of comp.fixtures.filter((y) => y.stage === 'ko' && y.round === 2 && y.entrant1_id && y.entrant2_id)) {
      assert.notStrictEqual(where.get(f.entrant1_id).group, where.get(f.entrant2_id).group, 'Runde 2 aus derselben Gruppe');
    }
  }
});

test('K.-o. nach Gruppen über Kreuz: verschiedene Gruppenzahlen, Sieger getrennt, Runde 1 nie dieselbe Gruppe', () => {
  const cases = [[2, 8, 2], [2, 8, 4], [2, 6, 3], [3, 12, 2], [3, 12, 4], [3, 11, 3], [4, 16, 2], [4, 16, 3], [4, 20, 4]];
  for (const [groups, players, qual] of cases) {
    for (let seed = 1; seed <= 4; seed++) {
      const { svc, player } = setup();
      const c = svc.saveCompetition({ name: 'T', format: 'groups_ko', groups_count: groups, qualifiers: qual, consolation: true, ...S301 });
      svc.setEntrants(c.id, Array.from({ length: players }, (_, i) => ({ player1_id: player('P' + i) })));
      svc.startCompetition(c.id, { shuffle: true });
      const { comp, where } = playGroups(svc, c.id, seed * 7 + groups);
      const label = `${groups} Gruppen, ${players} Spieler, ${qual} weiter, Lauf ${seed}`;
      for (const stage of ['ko', 'consolation']) {
        const r1 = comp.fixtures.filter((f) => f.stage === stage && f.round === 1);
        for (const f of r1.filter((y) => y.entrant1_id && y.entrant2_id)) {
          assert.notStrictEqual(where.get(f.entrant1_id).group, where.get(f.entrant2_id).group, `${label}, ${stage}: Runde 1 aus derselben Gruppe`);
        }
      }
      // Gruppensieger: bei 2 Gruppen in verschiedenen Hälften, bei 3–4 Gruppen in verschiedenen Vierteln
      const r1 = comp.fixtures.filter((f) => f.stage === 'ko' && f.round === 1);
      const size = r1.length * 2;
      const part = size / (groups <= 2 ? 2 : 4);
      const winners = r1.flatMap((f) => [[f.entrant1_id, f.position * 2], [f.entrant2_id, f.position * 2 + 1]])
        .filter(([e]) => e && where.get(e).place === 1).map(([, i]) => Math.floor(i / part));
      if (size >= 4) assert.strictEqual(new Set(winners).size, winners.length, `${label}: Gruppensieger zu früh gegeneinander`);
    }
  }
});

test('Liga: nächstes Spiel erst, wenn ein Spiel vorbei ist – auch wenn Spiele ohne Board laufen', () => {
  const { svc, player } = setup();
  const [b1, b2] = [1, 2, 3].map((i) => svc.saveBoard({ name: 'Board ' + i, sort: i }).id);
  const H = ['H1', 'H2', 'H3', 'H4'].map(player), G = ['G1', 'G2', 'G3', 'G4'].map(player);
  const tH = svc.saveTeam({ name: 'Heim', playerIds: H }), tG = svc.saveTeam({ name: 'Gast', playerIds: G });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: tH.id }, { team_id: tG.id }]);
  const f = svc.startCompetition(c.id).fixtures[0];
  const A = f.games[0].team1_id === tH.id ? H : G, B = A === H ? G : H;
  for (const [side, P] of [[0, A], [1, B]]) svc.setHalfLineup(f.id, { half: 1, side, singles: P, doubles: [] });
  const ids = f.games.map((g) => g.id);
  const next = () => svc.liveNext().map((n) => [n.board_id, svc.getGame(n.game_id).game_no]);
  // Spiel 1 und 2 laufen ohne Board (z. B. über „Im Scorer starten“ in der Verwaltung)
  svc.addVisit(ids[0], { score: 60 });
  svc.addVisit(ids[1], { score: 60 });
  assert.deepStrictEqual(next(), [], 'zwei Spiele laufen – kein weiteres anzeigen');
  // Spiel 1 ist vorbei → genau ein neues Spiel (Spiel 3 an Board 1)
  win(svc, ids[0], 0);
  assert.deepStrictEqual(next(), [[b1, 3]]);
  // Spiel 2 auch vorbei → Spiel 3 und 4
  win(svc, ids[1], 0);
  assert.deepStrictEqual(next(), [[b1, 3], [b2, 4]]);
  // Spiel 3 und 4 laufen an Board 1 und 2, Spiel 5 und 6 sind schon fest zugewiesen (Spielbericht) → noch nicht anzeigen
  svc.setBoard(ids[2], b1); svc.addVisit(ids[2], { score: 60 });
  svc.setBoard(ids[3], b2); svc.addVisit(ids[3], { score: 60 });
  svc.setLineup(ids[4], { a: [A[0], A[1]], b: [B[0], B[1]] });
  svc.setLineup(ids[5], { a: [A[2], A[3]], b: [B[2], B[3]] });
  svc.setBoard(ids[4], b1);
  svc.setBoard(ids[5], b2);
  assert.deepStrictEqual(next(), [], 'zugewiesene Spiele erst zeigen, wenn am Board ein Spiel vorbei ist');
  win(svc, ids[2], 0);
  assert.deepStrictEqual(next(), [[b1, 5]], 'Board 1 frei → Spiel 5');
});

test('Liga: wartendes Spiel hinter dem laufenden blockiert das andere Board nicht', () => {
  const { svc, player } = setup();
  const [b1, b2] = [1, 2].map((i) => svc.saveBoard({ name: 'Board ' + i, sort: i }).id);
  const H = ['H1', 'H2', 'H3', 'H4'].map(player), G = ['G1', 'G2', 'G3', 'G4'].map(player);
  const tH = svc.saveTeam({ name: 'Heim', playerIds: H }), tG = svc.saveTeam({ name: 'Gast', playerIds: G });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EEEEDDEEEEDD', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: tH.id }, { team_id: tG.id }]);
  const f = svc.startCompetition(c.id).fixtures[0];
  const A = f.games[0].team1_id === tH.id ? H : G, B = A === H ? G : H;
  for (const [side, P] of [[0, A], [1, B]]) svc.setHalfLineup(f.id, { half: 1, side, singles: P, doubles: [] });
  const ids = f.games.map((g) => g.id);
  // Im Spielbericht Board 1 schon für Spiel 3 eingetragen, dann Spiel 1 an Board 1 gestartet
  svc.setBoard(ids[2], b1);
  svc.setBoard(ids[0], b1, { force: true }); svc.addVisit(ids[0], { score: 60 });
  const next = svc.liveNext().map((n) => [n.board_id, svc.getGame(n.game_id).game_no]);
  assert.deepStrictEqual(next, [[b2, 2]], 'Board 2 zeigt Spiel 2');
});

test('Doppel: Werfer eines Highlights am Tablet auswählbar (180, 171er, Highfinish, Bullfinish), Shortgame zählt fürs Doppel', () => {
  const { svc, player } = setup();
  const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(player);
  const c = svc.saveCompetition({ name: 'Doppel', mode: 'double', format: 'ko', start_score: 501, legs_to_win: 1, ko_legs_to_win: 1 });
  svc.setEntrants(c.id, [{ player1_id: A, player2_id: B }, { player1_id: C, player2_id: D }]);
  const g = svc.startCompetition(c.id).fixtures[0].games[0];
  const home = [g.a1, g.a2];                       // Seite 0 (Reihenfolge: erste Aufnahme wirft home[0])
  const away = [g.b1, g.b2];
  const who = (list) => list.map((e) => e.player_id);
  // 1. Aufnahme Seite 0: laut Reihenfolge home[0] – am Tablet wurde aber home[1] gewählt
  svc.addVisit(g.id, { score: 180, client_id: 'v1', thrower: home[1] });
  svc.addVisit(g.id, { score: 26, client_id: 'v2' });
  // 2. Aufnahme Seite 0: laut Reihenfolge home[1] – nachträglich home[0] gesetzt (Operation wie bei Bull-Finish)
  svc.addVisit(g.id, { score: 171, client_id: 'v3' });
  svc.setThrower(g.id, { client_id: 'v3', player_id: home[0] });
  svc.addVisit(g.id, { score: 26, client_id: 'v4' });
  // Rest 150 → Checkout 150 (Highfinish) ohne Auswahl → Reihenfolge (home[0], 3. Aufnahme)
  svc.addVisit(g.id, { score: 150, darts: 3, client_id: 'v5' });
  let r = svc.records(c.id);
  assert.deepStrictEqual(who(r.highscore.filter((e) => e.value === 180)), [home[1]], '180 beim ausgewählten Spieler');
  assert.deepStrictEqual(who(r.highscore.filter((e) => e.value === 171)), [home[0]], '171 nachträglich korrigiert');
  assert.deepStrictEqual(who(r.highfinish), [home[0]], 'ohne Auswahl nach Reihenfolge');
  svc.setThrower(g.id, { client_id: 'v5', player_id: home[1] });
  r = svc.records(c.id);
  assert.deepStrictEqual(who(r.highfinish), [home[1]], 'Highfinish beim ausgewählten Spieler');
  assert.strictEqual(r.shortgame.length, 1);
  assert.ok(/ \/ /.test(r.shortgame[0].name), 'Shortgame zählt fürs Doppel');
  // Spielerstatistik folgt der Auswahl
  const st = svc.playerStats(c.id, 'alle');
  assert.strictEqual(st.find((p) => p.player_id === home[1]).count180, 1);
  // Nur Spieler dieser Seite erlaubt
  assert.throws(() => svc.setThrower(g.id, { client_id: 'v1', player_id: away[0] }), /nicht in diesem Doppel/);
});

test('Leg-Average: Punkte im laufenden Leg je 3 Darts, im neuen Leg wieder von vorn', () => {
  const m = { start_score: 301, legs_to_win: 2, double_out: 1, starter: 0 };
  const v = (slot, score, extra = {}) => ({ leg: 1, slot, score, darts: 3, bust: 0, ...extra });
  let st = computeState(m, [v(0, 100), v(1, 60), v(0, 41)]);
  assert.strictEqual(st.players[0].legAverage, 70.5);          // 141 Punkte / 6 Darts × 3
  assert.strictEqual(st.players[1].legAverage, 60);
  // Bust zählt 0 Punkte, die Darts aber schon
  st = computeState(m, [v(0, 100), v(1, 60), v(0, 41), v(1, 0, { bust: 1 })]);
  assert.strictEqual(st.players[1].legAverage, 30);
  // Leg 1 gewonnen (301 = 180 + 121 mit 3 Darts) → im neuen Leg noch keine Darts, Gesamt-Average bleibt
  st = computeState(m, [v(0, 180), v(1, 60), v(0, 121)]);
  assert.strictEqual(st.currentLeg, 2);
  assert.strictEqual(st.players[0].dartsInLeg, 0);
  assert.strictEqual(st.players[0].legAverage, 0);
  assert.strictEqual(st.players[0].average, 150.5);
});

test('Best of 2 Legs: 1:1 ist unentschieden', () => {
  const m = { start_score: 101, legs_to_win: 2, double_out: 1, draw_ok: 1 };
  // Leg 1 an Seite 0, Leg 2 an Seite 1 → Spiel vorbei, kein Sieger
  let st = play(m, [{ score: 101, darts: 3 }, { score: 101, darts: 3 }]);
  assert.strictEqual(st.finished, true);
  assert.strictEqual(st.draw, true);
  assert.strictEqual(st.winner, null);
  assert.strictEqual(st.turn, null);
  // 2:0 → normaler Sieg
  st = play(m, [{ score: 101, darts: 3 }, { score: 0 }, { score: 101, darts: 3 }]);
  assert.strictEqual(st.finished, true);
  assert.strictEqual(st.draw, false);
  assert.strictEqual(st.winner, 0);
  // ohne draw_ok geht es nach 1:1 weiter (Best of 3)
  st = play({ ...m, draw_ok: 0 }, [{ score: 101, darts: 3 }, { score: 101, darts: 3 }]);
  assert.strictEqual(st.finished, false);
});

test('Best of 2 Legs: Jeder gegen jeden mit Unentschieden, nicht im K.-o./Liga/Mannschaft', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C'].map(player);
  assert.throws(() => svc.saveCompetition({ name: 'K', kind: 'tournament', format: 'ko', legs_to_win: 0 }), /Best of 2/);
  assert.throws(() => svc.saveCompetition({ name: 'L', kind: 'league', legs_to_win: 0 }), /Best of 2/);
  assert.throws(() => svc.saveCompetition({ name: 'M', kind: 'tournament', mode: 'team', format: 'roundrobin', legs_to_win: 0 }), /Best of 2/);
  const c = svc.saveCompetition({ name: 'RR', kind: 'tournament', format: 'roundrobin', start_score: 301, legs_to_win: 0 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const games = comp.fixtures.map((f) => f.games[0]);
  assert.ok(games.every((g) => g.draw_ok === 1 && g.legs_to_win === 2));
  // Spiel 1: 1:1 am Tablet
  const gid = games[0].id;
  const legWin = (side) => {
    const before = svc.getGame(gid).state.players[side].legsWon;
    let m = svc.getGame(gid);
    while (m.state.players[side].legsWon === before) {
      const rem = m.state.players[m.state.turn].remaining;
      m = svc.addVisit(gid, { score: m.state.turn === side ? (rem > 170 ? Math.min(180, rem - 40) : rem) : 0 });
    }
    return m;
  };
  legWin(0);
  const g = legWin(1);
  assert.strictEqual(g.status, 'finished');
  assert.strictEqual(g.winner_side, null);
  assert.throws(() => svc.addVisit(gid, { score: 60 }), /beendet/);
  // Spiel 2 von Hand 1:1, Spiel 3 von Hand 2:0
  assert.throws(() => svc.setResult(games[1].id, { legs1: 2, legs2: 1 }), /Best of 2/);
  svc.setResult(games[1].id, { legs1: 1, legs2: 1 });
  svc.setResult(games[2].id, { legs1: 2, legs2: 0 });
  comp = svc.getCompetition(c.id);
  assert.strictEqual(comp.status, 'finished');
  const fx = comp.fixtures;
  assert.ok(fx.slice(0, 2).every((f) => f.status === 'finished' && f.winner_entrant_id == null));
  const rows = comp.standings;
  assert.strictEqual(rows.reduce((a, r) => a + r.points, 0), 6, 'je Spiel 2 Punkte verteilt');
  assert.ok(rows.some((r) => r.drawn === 2), 'wer zweimal 1:1 spielt, hat 2 Unentschieden');
  // Freies Spiel Best of 2
  const f = svc.createFriendly({ a: [player('X')], b: [player('Y')], legs_to_win: 0 });
  assert.strictEqual(f.draw_ok, 1);
  assert.strictEqual(f.legs_to_win, 2);
});

test('Turnierspiel ohne Wurf verlassen: bleibt bestehen und ist wieder offen', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B'].map(player);
  const board = svc.saveBoard({ name: 'Board 1' });
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', ...S301 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const gid = svc.startCompetition(c.id).fixtures[0].games[0].id;
  svc.setBoard(gid, board.id);
  assert.strictEqual(svc.openGame(gid).status, 'live');
  const g = svc.closeGame(gid);
  assert.strictEqual(g.id, gid);
  assert.strictEqual(g.status, 'pending');
  assert.strictEqual(svc.deleteIdleFriendlies().deleted, 0, 'Aufräumen lässt Turnierspiele in Ruhe');
  assert.ok(svc.getGame(gid));
});

test('Spiel um Platz 3: Halbfinal-Verlierer, Legs wie Finale, vor dem Finale, Sieger = Platz 3', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map(player);
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', third_place: true, start_score: 301, legs_to_win: 1, ko_legs_to_win: 1, ko_late_from: 0, ko_late_legs: 2 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  let comp = svc.startCompetition(c.id);
  const third = comp.fixtures.find((f) => f.is_third);
  assert.ok(third, 'Spiel um Platz 3 angelegt');
  assert.strictEqual(third.round, comp.rounds.ko);
  assert.strictEqual(third.placeholder1, 'Verlierer Halbfinale 1');
  // Bis zum Ende der Halbfinals spielen
  const semis = () => svc.getCompetition(c.id).fixtures.filter((f) => f.stage === 'ko' && f.round === comp.rounds.ko - 1);
  for (let guard = 0; guard < 20 && semis().some((f) => f.status !== 'finished'); guard++) {
    win(svc, svc.listGames({ status: 'pending,live' }).filter((g) => g.round < comp.rounds.ko)[0].id, 0);
  }
  comp = svc.getCompetition(c.id);
  const t = comp.fixtures.find((f) => f.is_third);
  const losers = semis().map((f) => (f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id));
  assert.deepStrictEqual([t.entrant1_id, t.entrant2_id], losers);
  assert.strictEqual(t.games[0].legs_to_win, 2, 'gleiche Legs wie das Finale');
  assert.strictEqual(t.games[0].label, 'Spiel um Platz 3');
  // Schreiber: keiner der Halbfinal-Verlierer schreibt sein eigenes Spiel
  assert.ok(!losers.includes(t.games[0].marker_id));
  const open = svc.listGames({ status: 'pending,live' });
  assert.strictEqual(open.length, 2);
  assert.strictEqual(open[0].label, 'Spiel um Platz 3', 'Platz 3 wird vor dem Finale vorgeschlagen');
  win(svc, open[0].id, 1);
  assert.strictEqual(svc.getCompetition(c.id).status, 'running', 'Finale fehlt noch');
  win(svc, open[1].id, 0);
  comp = svc.getCompetition(c.id);
  assert.strictEqual(comp.status, 'finished');
  assert.strictEqual(comp.fixtures.find((f) => f.is_third).winner_entrant_id, losers[1]);
  // Öffentliche Seite: Plätze 1 bis 3 und Sieger in der Turnierliste
  const name = (id) => comp.entrants.find((e) => e.id === id).name;
  const final = comp.fixtures.find((f) => f.round === comp.rounds.ko && !f.is_third);
  assert.deepStrictEqual(svc.publicCompetition(c.id).podium, [
    { place: 1, names: [name(final.entrant1_id)] }, { place: 2, names: [name(final.entrant2_id)] }, { place: 3, names: [name(losers[1])] }]);
  assert.strictEqual(svc.publicCompetitions()[0].winner, name(final.entrant1_id));
});

test('Endstand: ohne Spiel um Platz 3 beide Halbfinal-Verlierer, Liga nach Tabelle, erst am Ende', () => {
  const { svc, player } = setup();
  const ids = ['A', 'B', 'C', 'D'].map(player);
  const play = (id) => { for (let g; (g = svc.listGames({ status: 'pending,live' }).find((x) => x.competition_id === id));) win(svc, g.id, 0); };
  const start = (format) => {
    const c = svc.saveCompetition({ name: format, format, ...S301 });
    svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
    svc.startCompetition(c.id);
    assert.deepStrictEqual(svc.publicCompetition(c.id).podium, []);
    assert.strictEqual(svc.publicCompetitions().find((x) => x.id === c.id).winner, null);
    play(c.id);
    return svc.publicCompetition(c.id);
  };
  const ko = start('ko');
  assert.deepStrictEqual(ko.podium.map((p) => p.names.length), [1, 1, 2]);
  assert.strictEqual(new Set(ko.podium.flatMap((p) => p.names)).size, 4);
  const rr = start('roundrobin');
  assert.deepStrictEqual(rr.podium.map((p) => p.names[0]), rr.standings.slice(0, 3).map((r) => r.name));
});

test('Spiel um Platz 3: nur mit mindestens 4 im K.-o., auch nach Gruppen', () => {
  const { svc, player } = setup();
  const three = svc.saveCompetition({ name: 'Drei', format: 'ko', third_place: true, ...S301 });
  svc.setEntrants(three.id, ['A', 'B', 'C'].map(player).map((p) => ({ player1_id: p })));
  assert.ok(!svc.startCompetition(three.id).fixtures.some((f) => f.is_third));
  const gr = svc.saveCompetition({ name: 'Gruppen', format: 'groups_ko', groups_count: 2, qualifiers: 2, third_place: true, ...S301 });
  svc.setEntrants(gr.id, ['D', 'E', 'F', 'G', 'H', 'I'].map(player).map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(gr.id);
  assert.strictEqual(comp.fixtures.filter((f) => f.is_third).length, 1);
  for (let guard = 0; guard < 40; guard++) {
    const open = svc.listGames({ status: 'pending,live' });
    if (!open.length) break;
    win(svc, open[0].id, 0);
  }
  const done = svc.getCompetition(gr.id);
  assert.strictEqual(done.status, 'finished');
  assert.ok(done.fixtures.find((f) => f.is_third).winner_entrant_id);
  // Ohne Häkchen kein Spiel um Platz 3
  const plain = svc.saveCompetition({ name: 'Ohne', format: 'ko', ...S301 });
  svc.setEntrants(plain.id, ['J', 'K', 'L', 'M'].map(player).map((p) => ({ player1_id: p })));
  assert.ok(!svc.startCompetition(plain.id).fixtures.some((f) => f.is_third));
});

test('Highlights je Spiel und Seite in der öffentlichen Turnieransicht (Stern)', () => {
  const { svc, player } = setup();
  const c = svc.saveCompetition({ name: 'Cup', format: 'ko', start_score: 501, legs_to_win: 1, ko_legs_to_win: 1 });
  svc.setEntrants(c.id, ['A', 'B'].map(player).map((p) => ({ player1_id: p })));
  const g = svc.startCompetition(c.id).fixtures[0].games[0];
  const first = g.state ? g.state.turn : 0;
  for (const score of [180, 0, 180, 0]) svc.addVisit(g.id, { score });
  svc.addVisit(g.id, { score: 141, darts: 3 });
  const pub = svc.publicCompetition(c.id).fixtures[0].games[0];
  const mine = pub.highlights.filter((e) => e.side === first).map((e) => `${e.kind}:${e.value}`).sort();
  assert.deepStrictEqual(mine, ['highfinish:141', 'highscore:180', 'highscore:180', 'shortgame:9']);
  assert.ok(!pub.highlights.some((e) => e.side !== first), 'Gegner hat keine Highlights');
});

test('Spielerseite: Bilanz, Abende, Bestwerte; ohne freie Spiele, Kopie nur mit beendeten Turnieren', () => {
  const db = openDb(':memory:');
  const svc = createService(db, new EventEmitter());
  const [a, b] = ['A', 'B'].map((name) => svc.savePlayer({ name }).id);
  const cup = (name, wins) => {
    const c = svc.saveCompetition({ name, format: 'roundrobin', start_score: 301, legs_to_win: 1 });
    svc.setEntrants(c.id, [a, b].map((p) => ({ player1_id: p })));
    const g = svc.startCompetition(c.id).fixtures[0].games[0];
    if (wins != null) win(svc, g.id, svc.getGame(g.id).sides[0][0].id === wins ? 0 : 1);
    return g.id;
  };
  const g1 = cup('Erstes', a);
  const g2 = cup('Zweites', b);
  // Spiel um 23:30 UTC und nach Mitternacht gehören zum selben Abend
  db.prepare('UPDATE games SET started_at=? WHERE id=?').run('2026-11-04 23:30:00', g1);
  db.prepare('UPDATE games SET started_at=? WHERE id=?').run('2026-11-05 00:30:00', g2);
  const free = svc.createFriendly({ a: [a], b: [b], legs_to_win: 1, start_score: 301 });
  win(svc, free.id, 0);
  const p = svc.playerProfile(a);
  assert.deepStrictEqual([p.stats.games, p.stats.won], [2, 1], 'freies Spiel zählt nicht');
  assert.deepStrictEqual(p.days.map((d) => [d.day, d.games]), [['2026-11-04', 2]]);
  assert.deepStrictEqual(p.opponents.map((o) => [o.player_id, o.won, o.draw, o.lost, o.legsWon, o.legsLost]), [[b, 1, 0, 1, 1, 1]]);
  assert.deepStrictEqual(p.competitions.map((c) => c.name).sort(), ['Erstes', 'Zweites']);
  // Laufendes Turnier: am Vereinsrechner sofort, in der Kopie erst nach dem Ende
  const g3 = cup('Läuft', null);
  svc.addVisit(g3, { score: 180 });
  assert.strictEqual(svc.playerProfile(a).competitions.length, 3);
  assert.strictEqual(svc.playerProfile(a, { doneOnly: true }).competitions.length, 2);
  assert.deepStrictEqual(svc.publicPlayers().map((x) => x.name), ['A', 'B']);
  assert.throws(() => svc.playerProfile(9999), /nicht gefunden/);
});

test('Jahresstatistik: Spiele nach Jahr des Abends, Abende je Spieler, ohne freie Spiele', () => {
  const db = openDb(':memory:');
  const svc = createService(db, new EventEmitter());
  const [a, b] = ['A', 'B'].map((name) => svc.savePlayer({ name }).id);
  const cup = (at, finish = true) => {
    const c = svc.saveCompetition({ name: at, format: 'roundrobin', start_score: 301, legs_to_win: 1 });
    svc.setEntrants(c.id, [a, b].map((p) => ({ player1_id: p })));
    const g = svc.startCompetition(c.id).fixtures[0].games[0];
    if (finish) win(svc, g.id, svc.getGame(g.id).sides[0][0].id === a ? 0 : 1); else svc.addVisit(g.id, { score: 60 });
    db.prepare('UPDATE games SET started_at=? WHERE id=?').run(at, g.id);
  };
  assert.deepStrictEqual(svc.publicYears(), []);
  cup('2026-11-04 19:00:00');
  cup('2026-11-04 21:00:00');
  cup('2027-01-01 00:30:00'); // Silvesterabend, nach Mitternacht: zählt noch zu 2026
  cup('2027-01-08 19:00:00');
  cup('2028-01-07 19:00:00', false); // läuft noch: nicht in der Kopie
  const free = svc.createFriendly({ a: [a], b: [b], legs_to_win: 1, start_score: 301 });
  win(svc, free.id, 0);
  db.prepare('UPDATE games SET started_at=? WHERE id=?').run('2025-05-05 19:00:00', free.id);
  assert.deepStrictEqual(svc.publicYears(), [2028, 2027, 2026]);
  assert.deepStrictEqual(svc.publicYears({ doneOnly: true }), [2027, 2026]);
  const row = (year) => { const r = svc.yearStats(year).find((x) => x.player_id === a); return [r.games, r.won, r.days]; };
  assert.deepStrictEqual(row(2026), [3, 3, 2]);
  assert.deepStrictEqual(row(2027), [1, 1, 1]);
  assert.deepStrictEqual(svc.yearStats(2025), []);
});

test('Spielmodus 170: wählbar, aber kein Shortleg und kein bestes Leg neben längeren Spielen', () => {
  const { svc, player } = setup();
  const [a, b] = ['A', 'B'].map(player);
  const free = svc.createFriendly({ a: [a], b: [b], start_score: 170, legs_to_win: 1 });
  assert.strictEqual(svc.getGame(free.id).state.players[0].remaining, 170);
  assert.strictEqual(svc.createFriendly({ a: [a], b: [b], start_score: 171, legs_to_win: 1 }).start_score, 501, 'andere Werte: 501');
  const comp = (start, scores) => {
    const c = svc.saveCompetition({ name: `T${start}`, format: 'roundrobin', start_score: start, legs_to_win: 1 });
    svc.setEntrants(c.id, [a, b].map((id) => ({ player1_id: id })));
    svc.startCompetition(c.id, {});
    const g = svc.getCompetition(c.id).fixtures[0].games[0];
    for (const v of scores) svc.addVisit(g.id, v);
    return c.id;
  };
  const kurz = comp(170, [{ score: 170, darts: 3 }]);
  const r = svc.records(kurz);
  assert.strictEqual(r.shortgame.length, 0);
  assert.strictEqual(r.highfinish[0].value, 170);
  assert.strictEqual(svc.playerStats(kurz).find((s) => s.highFinish).bestLeg, 3, 'im reinen 170er-Turnier sichtbar');
  const lang = comp(301, [{ score: 180 }, { score: 0 }, { score: 121, darts: 3 }]);
  assert.strictEqual(svc.records(lang).shortgame.length, 1);
  const jahr = svc.yearStats(svc.publicYears()[0]);
  assert.deepStrictEqual(jahr.map((s) => s.bestLeg).filter((x) => x != null).includes(3), false);
  assert.strictEqual(Math.min(...jahr.map((s) => s.bestLeg || 99)), 6);
});

test('Spieler löschen: überall weg, Ergebnisse der Gegner bleiben, laufende Wettbewerbe sperren, gleicher Name kommt zurück', () => {
  const { svc, player } = setup();
  const [a, b, c, frei] = ['Änne', 'Ben', 'Cem', 'Neu'].map(player);
  const comp = svc.saveCompetition({ name: 'Cup', format: 'roundrobin', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(comp.id, [a, b, c].map((id) => ({ player1_id: id })));
  svc.startCompetition(comp.id, {});
  assert.throws(() => svc.deletePlayer(a), /Änne ist noch in „Cup“ dabei/);
  for (const f of svc.getCompetition(comp.id).fixtures) win(svc, f.games[0].id, 0);
  const before = svc.getCompetition(comp.id);
  assert.strictEqual(before.status, 'finished');
  const stats = () => svc.playerStats(comp.id);
  const benBefore = stats().find((s) => s.player_id === b);
  const highlights = () => Object.values(svc.records(comp.id)).flat();
  assert.ok(highlights().some((x) => x.name === 'Änne') && highlights().some((x) => x.name !== 'Änne'));
  // offene freie Spiele und Entwürfe werden bereinigt, ein laufendes freies Spiel sperrt
  const draft = svc.saveCompetition({ name: 'Nächstes', format: 'roundrobin' });
  svc.setEntrants(draft.id, [a, b].map((id) => ({ player1_id: id })));
  const live = svc.createFriendly({ a: [a], b: [b], start_score: 301, legs_to_win: 1 });
  svc.addVisit(live.id, { score: 60 });
  assert.throws(() => svc.deletePlayer(a), /spielt gerade ein freies Spiel/);
  assert.strictEqual(svc.getCompetition(draft.id).entrants.length, 2, 'abgelehnt: nichts verändert');
  svc.abortGame(live.id);
  const idle = svc.createFriendly({ a: [a], b: [b] });
  svc.deletePlayer(a);
  assert.throws(() => svc.getGame(idle.id));
  assert.deepStrictEqual(svc.getCompetition(draft.id).entrants.map((e) => e.name), ['Ben']);
  assert.ok(!svc.listPlayers().some((p) => p.id === a));
  assert.ok(!svc.publicPlayers().some((p) => p.player_id === a));
  assert.throws(() => svc.setEntrants(draft.id, [{ player1_id: a }]), /nicht gefunden/);
  assert.throws(() => svc.createFriendly({ a: [a], b: [b] }), /nicht gefunden/);
  const after = svc.getCompetition(comp.id);
  const neutral = (rows) => rows.map((r) => (r.name === 'Änne' ? { ...r, name: 'Gelöschter Spieler' } : r));
  assert.deepStrictEqual(after.standings, neutral(before.standings), 'Tabelle: gleiche Zahlen, nur ohne Namen');
  assert.throws(() => svc.playerProfile(a), /nicht gefunden/);
  assert.deepStrictEqual(svc.playerProfile(b).opponents.map((o) => o.name), ['Cem']);
  assert.deepStrictEqual(svc.yearStats(svc.publicYears()[0]).map((s) => s.name).sort(), ['Ben', 'Cem']);
  assert.deepStrictEqual(stats().map((s) => s.name).sort(), ['Ben', 'Cem']);
  assert.deepStrictEqual(stats().find((s) => s.player_id === b), benBefore);
  assert.ok(highlights().length && highlights().every((x) => x.player_id !== a));
  const all = JSON.stringify([svc.publicCompetitions(), svc.publicCompetition(comp.id), svc.listPlayers(), after.fixtures.map((f) => svc.gameDetail(f.games[0].id))]);
  assert.ok(!all.includes('Änne'), 'der Name kommt nirgends mehr vor');
  // gleicher Name: derselbe Spieler samt Ergebnissen; ohne Spiele wird wirklich gelöscht
  const back = svc.savePlayer({ name: 'änne' });
  assert.deepStrictEqual([back.id, back.restored], [a, true]);
  assert.strictEqual(svc.listPlayers().find((p) => p.id === a).played, 2);
  assert.ok(stats().some((s) => s.name === 'änne'));
  assert.notStrictEqual(svc.savePlayer({ name: 'Änne' }).id, a, 'zweiter Spieler gleichen Namens bleibt möglich');
  svc.deletePlayer(frei);
  assert.notStrictEqual(svc.savePlayer({ name: 'Neu' }).id, frei);
});

test('Spieler löschen nach Rückzug im laufenden Turnier: kein Schreiber mehr, Aufheben gesperrt', () => {
  const { svc, player } = setup();
  const ps = ['A', 'B', 'C', 'D', 'E'].map(player);
  const comp = svc.saveCompetition({ name: 'Cup', format: 'roundrobin', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(comp.id, ps.map((id) => ({ player1_id: id })));
  const e = svc.startCompetition(comp.id, {}).entrants.find((x) => x.player1_id === ps[0]);
  svc.withdrawEntrant(comp.id, e.id);
  svc.deletePlayer(ps[0]);
  assert.throws(() => svc.reinstateEntrant(comp.id, e.id), /gelöscht/);
  for (const f of svc.getCompetition(comp.id).fixtures) {
    if (f.status === 'finished') continue;
    assert.notStrictEqual(f.games[0].marker_id, ps[0]);
    win(svc, f.games[0].id, 0);
  }
  const done = svc.getCompetition(comp.id);
  assert.strictEqual(done.status, 'finished');
  assert.strictEqual(done.standings.length, 5);
});

test('Mannschaft und ihre Spieler löschen: alter Spielbericht bleibt vollständig', () => {
  const { svc, player } = setup();
  const [h1, h2, g1, g2] = ['H1', 'H2', 'G1', 'G2'].map(player);
  const t1 = svc.saveTeam({ name: 'Heim', playerIds: [h1, h2] });
  const t2 = svc.saveTeam({ name: 'Gast', playerIds: [g1, g2] });
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', mode: 'team', game_schema: 'EE', start_score: 301, legs_to_win: 1 });
  svc.setEntrants(c.id, [{ team_id: t1.id }, { team_id: t2.id }]);
  const f = svc.startCompetition(c.id).fixtures[0];
  const home = f.name1 === 'Heim';
  svc.setSquad(f.id, { side: home ? 0 : 1, players: [h1, h2] });
  assert.throws(() => svc.deleteTeam(t1.id), /Heim ist noch in „Liga“ dabei/);
  assert.throws(() => svc.deletePlayer(h1), /H1 ist für .* noch aufgestellt/);
  f.games.forEach((g, i) => {
    svc.setLineup(g.id, home ? { a: [[h1, h2][i]], b: [[g1, g2][i]] } : { a: [[g1, g2][i]], b: [[h1, h2][i]] });
    win(svc, g.id, 0);
  });
  const before = svc.getCompetition(c.id);
  assert.strictEqual(before.status, 'finished');
  svc.deletePlayer(h1);
  assert.deepStrictEqual(svc.getTeam(t1.id).players.map((p) => p.name), ['H2']);
  svc.deleteTeam(t1.id);
  assert.deepStrictEqual(svc.listTeams().map((t) => t.name), ['Gast']);
  assert.ok(svc.listPlayers().some((p) => p.id === h2), 'Spieler der Mannschaft bleiben');
  const after = svc.getCompetition(c.id);
  assert.deepStrictEqual([after.standings, after.squad_names], [before.standings, { [h1]: 'Gelöschter Spieler', [h2]: 'H2' }]);
  assert.deepStrictEqual(after.fixtures[0].games.map((g) => g.names),
    before.fixtures[0].games.map((g) => g.names.map((n) => (n === 'H1' ? 'Gelöschter Spieler' : n))));
  const back = svc.saveTeam({ name: 'heim', playerIds: [h2] });
  assert.deepStrictEqual([back.id, back.restored], [t1.id, true]);
});
