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
 * @param {object} match  { start_score, legs_to_win, double_out, starter, bull_after, draw_ok }
 *   draw_ok: Best of 2 Legs (legs_to_win = 2) – nach 1:1 endet das Spiel unentschieden (Nutzerwunsch 15.12.2026).
 * @param {Array}  visits [{ leg, slot, score, darts, bust, bull }] in Wurfreihenfolge
 *                 bull = 1: Ausbullen – slot hat den Bullwurf und damit das Leg gewonnen
 */
function computeState(match, visits) {
  const start = match.start_score;
  const doubleOut = !!match.double_out;
  const legsWon = [0, 0];
  const stats = [0, 1].map(() => ({
    points: 0, darts: 0, first9Points: 0, first9Darts: 0,
    count180: 0, count171: 0, count140: 0, count100: 0, highestFinish: 0,
    checkoutAttempts: 0, checkouts: 0, bestLeg: null,
  }));
  const legs = [];

  // Anwurf im 1. Leg (0 = Seite 1, 1 = Seite 2), danach abwechselnd
  const firstStarter = match.starter ? 1 : 0;
  let leg = newLeg(1, firstStarter, start);
  legs.push(leg);
  let winner = null;
  let draw = false;
  // Unentschieden möglich (Best of 2): Stand legs_to_win − 1 beidseitig beendet das Spiel
  const drawAt = match.draw_ok ? match.legs_to_win - 1 : null;
  const isDraw = () => drawAt != null && legsWon[0] === drawAt && legsWon[1] === drawAt;

  for (const v of visits) {
    const slot = v.slot;
    const st = stats[slot];
    if (v.bull) {
      // Ausbullen entscheidet das Leg (keine Darts, keine Punkte)
      leg.visits.push({ id: v.id, slot, score: 0, points: 0, darts: 0, bust: false, bull: true, remaining: leg.remaining[slot] });
      leg.winner = slot;
      leg.bull = true;
      legsWon[slot]++;
      if (legsWon[slot] >= match.legs_to_win) { winner = slot; break; }
      if (isDraw()) { draw = true; break; }
      leg = newLeg(leg.number + 1, (firstStarter + leg.number) % 2, start);
      legs.push(leg);
      continue;
    }
    const before = leg.remaining[slot];
    const points = v.bust ? 0 : v.score;

    leg.visits.push({ id: v.id, slot, score: v.score, points, darts: v.darts, bust: !!v.bust, remaining: before - points });
    leg.remaining[slot] = before - points;
    leg.darts[slot] += v.darts;

    st.points += points;
    st.darts += v.darts;
    if (leg.darts[slot] <= 9) { st.first9Points += points; st.first9Darts += v.darts; }
    // Jede Aufnahme zählt in genau einem Bereich: 180 · 171–179 · 140–170 · 100–139
    if (points === 180) st.count180++;
    else if (points >= 171) st.count171++;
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
      if (isDraw()) { draw = true; break; }
      leg = newLeg(leg.number + 1, (firstStarter + leg.number) % 2, start);
      legs.push(leg);
    } else {
      leg.turn = 1 - slot;
    }
  }

  // Ausbullen nötig: beide haben im Leg die Grenze erreicht, ohne zu checken
  const bullAfter = Number(match.bull_after) || 0;
  const bullOff = winner === null && !draw && bullAfter > 0 && leg.darts[0] >= bullAfter && leg.darts[1] >= bullAfter;

  // Ergebnis von der Turnierleitung eingetragen (z. B. Spieler musste weg): zählt statt der Aufnahmen.
  // Geworfene Aufnahmen bleiben für die Statistik (Average usw.) erhalten.
  const manual = match.manual_legs1 != null && match.manual_legs2 != null;
  if (manual) {
    legsWon[0] = Number(match.manual_legs1);
    legsWon[1] = Number(match.manual_legs2);
    draw = !!match.draw_ok && legsWon[0] === legsWon[1];
    winner = draw ? null : legsWon[0] > legsWon[1] ? 0 : 1;
  }

  const players = stats.map((s, i) => ({
    remaining: leg.remaining[i],
    legsWon: legsWon[i],
    dartsInLeg: leg.darts[i],
    average: s.darts ? round2((s.points / s.darts) * 3) : 0,
    // Leg-Average: Punkte im laufenden Leg je 3 Darts (Nutzerwunsch, Scorer und Live)
    legAverage: leg.darts[i] ? round2(((start - leg.remaining[i]) / leg.darts[i]) * 3) : 0,
    first9Average: s.first9Darts ? round2((s.first9Points / s.first9Darts) * 3) : 0,
    dartsThrown: s.darts,
    count180: s.count180,
    count171: s.count171,
    count140: s.count140,
    count100: s.count100,
    highestFinish: s.highestFinish,
    checkouts: s.checkouts,
    checkoutAttempts: s.checkoutAttempts,
    checkoutRate: s.checkoutAttempts ? round2((s.checkouts / s.checkoutAttempts) * 100) : 0,
    bestLeg: s.bestLeg,
    suggestion: winner === null && !draw ? Darts.checkoutSuggestion(leg.remaining[i], doubleOut) : null,
    // Doppel: welcher Partner (0/1) ist bei dieser Seite als Nächstes dran?
    // Die Partner wechseln sich ab; im nächsten Leg beginnt der jeweils andere.
    thrower: match.kind === 'double' ? (leg.visits.filter((v) => v.slot === i).length + leg.number - 1) % 2 : 0,
  }));

  return {
    finished: winner !== null || draw,
    draw,
    manual,
    bullOff: bullOff && !manual,
    bullAfter,
    winner,
    currentLeg: leg.number,
    legStarter: leg.starter,
    turn: winner === null && !draw ? leg.turn : null,
    players,
    legs: legs.map((l) => ({ number: l.number, starter: l.starter, winner: l.winner, bull: !!l.bull, visits: l.visits })),
    lastVisit: visits.length ? pickVisit(visits[visits.length - 1]) : null,
  };
}

function newLeg(number, starter, start) {
  return { number, starter, turn: starter, remaining: [start, start], darts: [0, 0], visits: [], winner: null };
}

function pickVisit(v) { return { id: v.id, leg: v.leg, slot: v.slot, score: v.score, darts: v.darts, bust: !!v.bust, bull: !!v.bull }; }

function round2(n) { return Math.round(n * 100) / 100; }

/**
 * Prüft eine neue Aufnahme gegen den aktuellen Stand und liefert den
 * zu speichernden Datensatz. Wirft bei ungültigen Eingaben.
 */
function buildVisit(match, state, input) {
  if (state.finished) throw userError('Das Spiel ist bereits beendet.');
  if (input.bull) {
    if (!state.bullOff) throw userError('Ausbullen ist erst nötig, wenn beide Spieler die Dart-Grenze erreicht haben.');
    const w = Number(input.winner);
    if (w !== 0 && w !== 1) throw userError('Bitte den Gewinner des Bullwurfs wählen.');
    return { leg: state.currentLeg, slot: w, score: 0, darts: 0, bust: 0, bull: 1 };
  }
  if (state.bullOff) throw userError(`Beide Spieler haben ${state.bullAfter} Darts geworfen – jetzt wird ausgebullt.`);
  const score = Number(input.score);
  if (!Darts.isValidVisitScore(score)) throw userError(`${input.score} ist keine gültige Aufnahme.`);

  const slot = state.turn;
  const remaining = state.players[slot].remaining;
  const doubleOut = !!match.double_out;
  const after = remaining - score;

  // input.bust: bei Eingabe Pfeil für Pfeil erkannt (z. B. Rest 0 ohne Doppel)
  let bust = !!input.bust;
  let darts = 3;
  if (bust) {
    // überworfen – zählt mit 3 Darts
  } else if (after < 0 || (doubleOut && after === 1)) {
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
  // Bull-Finish: zwingend über Bull → automatisch, sonst Angabe des Schreibers
  let bullFinish = 0;
  if (!bust && after === 0 && doubleOut) {
    bullFinish = Darts.bullFinishRequired(remaining, darts) ? 1 : input.bull_finish && Darts.bullFinishPossible(remaining, darts) ? 1 : 0;
  }
  return { leg: state.currentLeg, slot, score, darts, bust: bust ? 1 : 0, bull_finish: bullFinish };
}

/**
 * Ältere Aufnahme im laufenden Leg korrigieren (Nutzerwunsch 21.12.2026, nur laufendes Leg).
 * Liefert { score, darts, bust, bull_finish } für die Aufnahme an Stelle index. Wirft, wenn die späteren Aufnahmen des
 * Spielers dann nicht mehr passen oder das Leg damit beendet wäre (dafür gibt es Undo). Ein als Bust eingetragener
 * späterer Wurf bleibt Bust; er lässt sich selbst korrigieren.
 */
function editVisit(match, visits, index, scoreInput) {
  const state = computeState(match, visits);
  const v = visits[index];
  if (!v) throw userError('Diese Aufnahme gibt es nicht mehr.');
  if (state.finished) throw userError('Das Spiel ist bereits beendet.');
  if (v.leg !== state.currentLeg) throw userError('Nur Aufnahmen im laufenden Leg lassen sich korrigieren.');
  const score = scoreInput === '' || scoreInput == null ? NaN : Number(scoreInput);
  if (!Darts.isValidVisitScore(score)) throw userError(`${scoreInput ?? ''} ist keine gültige Aufnahme.`);
  const min = match.double_out ? 2 : 1; // kleinster Rest, mit dem es weitergeht
  let rem = match.start_score;
  let bust = 0;
  visits.forEach((x, i) => {
    if (x.leg !== v.leg || x.slot !== v.slot) return;
    if (i === index) {
      if (rem - score === 0) throw userError('Damit wäre das Leg beendet. Bitte mit Undo zurückgehen und den Checkout neu eintragen.');
      if (rem - score < min) bust = 1; else rem -= score;
    } else if (!x.bust) {
      rem -= x.score;
      if (i > index && rem < min) throw userError('Das passt nicht zu den späteren Aufnahmen: Der Rest würde zu klein. Bitte zuerst die spätere Aufnahme korrigieren.');
    }
  });
  return { score, darts: 3, bust, bull_finish: 0 };
}

function userError(msg) {
  const e = new Error(msg);
  e.status = 400;
  return e;
}

return { computeState, buildVisit, editVisit, userError };
});
