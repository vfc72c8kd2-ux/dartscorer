'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Darts = require('../shared/darts');
const { computeState, buildVisit } = require('../server/game');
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

test('K.-o.-Baum mit Freilosen', () => {
  const { rounds, matches } = schedule.knockout([1, 2, 3, 4, 5, 6]);
  assert.strictEqual(rounds, 3);
  assert.strictEqual(matches.filter((m) => m.round === 1).length, 4);
  const byes = matches.filter((m) => m.round === 1 && (!m.player1 || !m.player2));
  assert.deepStrictEqual(byes.map((m) => m.player1).sort(), [1, 2]);
});

test('Jeder gegen jeden', () => {
  const { matches } = schedule.roundRobin([1, 2, 3, 4, 5]);
  assert.strictEqual(matches.length, 10);
  const pairs = new Set(matches.map((m) => [m.player1, m.player2].sort().join('-')));
  assert.strictEqual(pairs.size, 10);
  assert.strictEqual(schedule.roundRobin([1, 2, 3, 4], true).matches.length, 12);
});

test('Turnier-Ablauf mit Weiterleitung und Undo', () => {
  const db = openDb(':memory:');
  const svc = createService(db, new EventEmitter());
  const ids = ['A', 'B', 'C'].map((n) => svc.savePlayer({ name: n }).id);
  const c = svc.saveCompetition({ name: 'Cup', kind: 'tournament', format: 'ko', start_score: 301, legs_to_win: 1, playerIds: ids });
  const started = svc.startCompetition(c.id);
  const final = started.matches.find((m) => m.round === 2);
  assert.strictEqual(final.player1_id, ids[0], 'Nr. 1 hat Freilos');
  const semi = started.matches.find((m) => m.round === 1 && m.status === 'pending');
  for (const s of [180, 0, 121]) svc.addVisit(semi.id, { score: s });
  let comp = svc.getCompetition(c.id);
  const f = comp.matches.find((m) => m.round === 2);
  assert.strictEqual(f.status, 'pending');
  assert.ok(f.player2_id);
  svc.undoVisit(semi.id);
  comp = svc.getCompetition(c.id);
  assert.strictEqual(comp.matches.find((m) => m.round === 2).status, 'waiting');
  svc.addVisit(semi.id, { score: 121 });
  const fid = svc.getCompetition(c.id).matches.find((m) => m.round === 2).id;
  for (const s of [180, 0, 121]) svc.addVisit(fid, { score: s });
  assert.strictEqual(svc.getCompetition(c.id).status, 'finished');
});

test('Liga-Tabelle', () => {
  const db = openDb(':memory:');
  const svc = createService(db, new EventEmitter());
  const ids = ['A', 'B', 'C'].map((n) => svc.savePlayer({ name: n }).id);
  const c = svc.saveCompetition({ name: 'Liga', kind: 'league', start_score: 301, legs_to_win: 1, playerIds: ids });
  const s = svc.startCompetition(c.id);
  assert.strictEqual(s.matches.length, 3);
  const m = s.matches[0];
  for (const sc of [180, 0, 121]) svc.addVisit(m.id, { score: sc });
  const table = svc.getCompetition(c.id).standings;
  assert.strictEqual(table[0].playerId, m.player1_id);
  assert.strictEqual(table[0].points, 2);
});
