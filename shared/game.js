/*
 * X01-Spiellogik. Der Spielstand wird immer vollständig aus der Liste der
 * Aufnahmen (visits) berechnet – dadurch sind Undo, Live-Ansicht und der
 * Offline-Modus des Scorers (gleicher Code im Browser) trivial.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./darts'));
  else root.Game = factory(root.Darts);
})(typeof self !== 'undefined' ? self : this, function (Darts) {
'use strict';

/**
 * @param {object} match  { start_score, legs_to_win, double_out }
 * @param {Array}  visits [{ leg, slot, score, darts, bust }] in Wurfreihenfolge
 */
function computeState(match, visits) {
  const start = match.start_score;
  const doubleOut = !!match.double_out;
  const legsWon = [0, 0];
  const stats = [0, 1].map(() => ({
    points: 0, darts: 0, first9Points: 0, first9Darts: 0,
    count180: 0, count140: 0, count100: 0, highestFinish: 0,
    checkoutAttempts: 0, checkouts: 0, bestLeg: null,
  }));
  const legs = [];

  // Anwurf im 1. Leg (0 = Seite 1, 1 = Seite 2), danach abwechselnd
  const firstStarter = match.starter ? 1 : 0;
  let leg = newLeg(1, firstStarter, start);
  legs.push(leg);
  let winner = null;

  for (const v of visits) {
    const slot = v.slot;
    const st = stats[slot];
    const before = leg.remaining[slot];
    const points = v.bust ? 0 : v.score;

    leg.visits.push({ id: v.id, slot, score: v.score, points, darts: v.darts, bust: !!v.bust, remaining: before - points });
    leg.remaining[slot] = before - points;
    leg.darts[slot] += v.darts;

    st.points += points;
    st.darts += v.darts;
    if (leg.darts[slot] <= 9) { st.first9Points += points; st.first9Darts += v.darts; }
    if (points === 180) st.count180++;
    else if (points >= 140) st.count140++;
    else if (points >= 100) st.count100++;
    if (Darts.isCheckoutPossible(before, doubleOut)) st.checkoutAttempts++;

    if (leg.remaining[slot] === 0) {
      st.checkouts++;
      st.highestFinish = Math.max(st.highestFinish, points);
      if (st.bestLeg === null || leg.darts[slot] < st.bestLeg) st.bestLeg = leg.darts[slot];
      leg.winner = slot;
      legsWon[slot]++;
      if (legsWon[slot] >= match.legs_to_win) { winner = slot; break; }
      leg = newLeg(leg.number + 1, (firstStarter + leg.number) % 2, start);
      legs.push(leg);
    } else {
      leg.turn = 1 - slot;
    }
  }

  const players = stats.map((s, i) => ({
    remaining: leg.remaining[i],
    legsWon: legsWon[i],
    dartsInLeg: leg.darts[i],
    average: s.darts ? round2((s.points / s.darts) * 3) : 0,
    first9Average: s.first9Darts ? round2((s.first9Points / s.first9Darts) * 3) : 0,
    dartsThrown: s.darts,
    count180: s.count180,
    count140: s.count140,
    count100: s.count100,
    highestFinish: s.highestFinish,
    checkouts: s.checkouts,
    checkoutAttempts: s.checkoutAttempts,
    checkoutRate: s.checkoutAttempts ? round2((s.checkouts / s.checkoutAttempts) * 100) : 0,
    bestLeg: s.bestLeg,
    suggestion: winner === null ? Darts.checkoutSuggestion(leg.remaining[i], doubleOut) : null,
    // Doppel: welcher Partner (0/1) ist bei dieser Seite als Nächstes dran?
    // Die Partner wechseln sich ab; im nächsten Leg beginnt der jeweils andere.
    thrower: match.kind === 'double' ? (leg.visits.filter((v) => v.slot === i).length + leg.number - 1) % 2 : 0,
  }));

  return {
    finished: winner !== null,
    winner,
    currentLeg: leg.number,
    legStarter: leg.starter,
    turn: winner === null ? leg.turn : null,
    players,
    legs: legs.map((l) => ({ number: l.number, starter: l.starter, winner: l.winner, visits: l.visits })),
    lastVisit: visits.length ? pickVisit(visits[visits.length - 1]) : null,
  };
}

function newLeg(number, starter, start) {
  return { number, starter, turn: starter, remaining: [start, start], darts: [0, 0], visits: [], winner: null };
}

function pickVisit(v) { return { id: v.id, leg: v.leg, slot: v.slot, score: v.score, darts: v.darts, bust: !!v.bust }; }

function round2(n) { return Math.round(n * 100) / 100; }

/**
 * Prüft eine neue Aufnahme gegen den aktuellen Stand und liefert den
 * zu speichernden Datensatz. Wirft bei ungültigen Eingaben.
 */
function buildVisit(match, state, input) {
  if (state.finished) throw userError('Das Spiel ist bereits beendet.');
  const score = Number(input.score);
  if (!Darts.isValidVisitScore(score)) throw userError(`${input.score} ist keine gültige Aufnahme.`);

  const slot = state.turn;
  const remaining = state.players[slot].remaining;
  const doubleOut = !!match.double_out;
  const after = remaining - score;

  let bust = false;
  let darts = 3;
  if (after < 0 || (doubleOut && after === 1)) {
    bust = true;
  } else if (after === 0) {
    if (!Darts.isCheckoutPossible(remaining, doubleOut)) {
      bust = true;
    } else {
      const min = Darts.minCheckoutDarts(remaining, doubleOut);
      darts = input.darts == null ? min : Number(input.darts);
      if (!Number.isInteger(darts) || darts < min || darts > 3) {
        throw userError(`Für ${remaining} werden mindestens ${min} Darts benötigt.`);
      }
    }
  }
  return { leg: state.currentLeg, slot, score, darts, bust: bust ? 1 : 0 };
}

function userError(msg) {
  const e = new Error(msg);
  e.status = 400;
  return e;
}

return { computeState, buildVisit, userError };
});
