/*
 * Reine Dart-Logik, die sowohl im Server (require) als auch im Browser
 * (window.Darts) verwendet wird.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Darts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Mit 3 Darts nicht erreichbare Aufnahmen
  const IMPOSSIBLE_SCORES = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);
  // Mit Double-Out nicht checkbare Reste <= 170
  const BOGEY_FINISHES = new Set([159, 162, 163, 165, 166, 168, 169]);

  function isValidVisitScore(score) {
    return Number.isInteger(score) && score >= 0 && score <= 180 && !IMPOSSIBLE_SCORES.has(score);
  }

  // Alle Segmente: { label, value, double }
  const SEGMENTS = [];
  for (let n = 1; n <= 20; n++) {
    SEGMENTS.push({ label: 'S' + n, value: n, double: false });
    SEGMENTS.push({ label: 'D' + n, value: 2 * n, double: true });
    SEGMENTS.push({ label: 'T' + n, value: 3 * n, double: false });
  }
  SEGMENTS.push({ label: '25', value: 25, double: false });
  SEGMENTS.push({ label: 'Bull', value: 50, double: true });

  // Bevorzugte Reihenfolge für Setup-Darts und Doppel
  const SETUP_ORDER = [
    'T20', 'T19', 'T18', 'T17', 'T16', 'T15', 'T14', 'T13', 'T12', 'T11', 'T10',
    'S20', 'S19', 'S18', 'S17', 'S16', 'S15', 'S14', 'S13', 'S12', 'S11', 'S10',
    'S9', 'S8', 'S7', 'S6', 'S5', 'S4', 'S3', 'S2', 'S1', '25', 'Bull',
    'T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2', 'T1',
    'D20', 'D19', 'D18', 'D17', 'D16', 'D15', 'D14', 'D13', 'D12', 'D11', 'D10',
    'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1',
  ].map((l) => SEGMENTS.find((s) => s.label === l));
  const DOUBLE_ORDER = [
    'D20', 'D16', 'D18', 'D12', 'D10', 'D8', 'D19', 'D17', 'D15', 'D14', 'D13',
    'D11', 'D9', 'D6', 'D4', 'D7', 'D5', 'D3', 'D2', 'D1', 'Bull',
  ].map((l) => SEGMENTS.find((s) => s.label === l));
  const ANY_ORDER = SETUP_ORDER;

  /**
   * Checkout-Weg für einen Rest. Liefert z. B. ['T20', 'T20', 'Bull'] oder null.
   */
  function checkoutSuggestion(remaining, doubleOut = true, maxDarts = 3) {
    if (!Number.isInteger(remaining) || remaining <= 0) return null;
    const finals = doubleOut ? DOUBLE_ORDER : ANY_ORDER;
    for (let darts = 1; darts <= maxDarts; darts++) {
      const found = search(remaining, darts, finals);
      if (found) return found;
    }
    return null;
  }

  function search(remaining, darts, finals) {
    if (darts === 1) {
      const f = finals.find((s) => s.value === remaining);
      return f ? [f.label] : null;
    }
    for (const s of SETUP_ORDER) {
      const rest = remaining - s.value;
      if (rest <= 0) continue;
      const tail = search(rest, darts - 1, finals);
      if (tail) return [s.label, ...tail];
    }
    return null;
  }

  /** Minimale Anzahl Darts, um den Rest zu checken (1-3) oder null. */
  function minCheckoutDarts(remaining, doubleOut = true) {
    const path = checkoutSuggestion(remaining, doubleOut);
    return path ? path.length : null;
  }

  function isCheckoutPossible(remaining, doubleOut = true) {
    if (remaining > 170 || remaining < 1) return false;
    if (doubleOut && (remaining === 1 || BOGEY_FINISHES.has(remaining))) return false;
    return minCheckoutDarts(remaining, doubleOut) !== null;
  }

  /** Kann der Rest mit genau `darts` Darts auf Bull (50) beendet werden? */
  function bullFinishPossible(remaining, darts = 3) {
    if (remaining === 50) return true;
    if (darts < 2 || remaining <= 50) return false;
    return search(remaining - 50, Math.min(darts - 1, 2), SETUP_ORDER) !== null
      || (darts >= 3 && search(remaining - 50, 1, SETUP_ORDER) !== null);
  }

  /** Muss der Rest (mit Double-Out) zwingend über Bull beendet werden (z. B. 170, 167, 161, 50 mit 1 Dart)? */
  function bullFinishRequired(remaining, darts = 3) {
    const noBull = DOUBLE_ORDER.filter((s) => s.label !== 'Bull');
    for (let d = 1; d <= darts; d++) if (search(remaining, d, noBull)) return false;
    return bullFinishPossible(remaining, darts);
  }

  return {
    bullFinishPossible,
    bullFinishRequired,
    IMPOSSIBLE_SCORES,
    BOGEY_FINISHES,
    isValidVisitScore,
    checkoutSuggestion,
    minCheckoutDarts,
    isCheckoutPossible,
  };
});
