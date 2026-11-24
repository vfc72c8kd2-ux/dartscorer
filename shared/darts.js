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

  /*
   * Empfohlene Checkout-Wege (Double Out, 3 Darts in der Hand) nach der Checkout-Tabelle von
   * dartcoach.de (https://www.dartcoach.de/dart-checkout), jeweils die erste Empfehlung.
   * Schreibweise der Quelle: S/D/T + Feld, S25 = Single Bull, D25 = Bull – angezeigt als „25“ bzw. „Bull“.
   */
  const CHECKOUT_TABLE = [
    '170 T20 T20 D25',
    '167 T20 T19 D25',
    '164 T20 T18 D25',
    '161 T20 T17 D25',
    '160 T20 T20 D20',
    '158 T20 T20 D19',
    '157 T20 T19 D20',
    '156 T20 T20 D18',
    '155 T20 T19 D19',
    '154 T20 T18 D20',
    '153 T20 T19 D18',
    '152 T20 T20 D16',
    '151 T20 T17 D20',
    '150 T20 T18 D18',
    '149 T20 T19 D16',
    '148 T20 T16 D20',
    '147 T20 T17 D18',
    '146 T19 T19 D16',
    '145 T19 T20 D14',
    '144 T20 T20 D12',
    '143 T20 T17 D16',
    '142 T18 T20 D14',
    '141 T20 T19 D12',
    '140 T20 T20 D10',
    '139 T19 T14 D20',
    '138 T20 T18 D12',
    '137 T20 T15 D16',
    '136 T20 T20 D8',
    '135 D25 T15 D20',
    '134 T20 T14 D16',
    '133 T20 T11 D20',
    '132 D25 T14 D20',
    '131 T20 T13 D16',
    '130 T20 T20 D5',
    '129 T19 T16 D12',
    '128 T18 T14 D16',
    '127 T20 T17 D8',
    '126 T19 T19 D6',
    '125 D25 T17 D12',
    '124 T20 T16 D8',
    '123 T19 T16 D9',
    '122 T18 T18 D7',
    '121 T20 T11 D14',
    '120 T20 S20 D20',
    '119 T19 T12 D13',
    '118 T20 S18 D20',
    '117 T20 S17 D20',
    '116 T20 S16 D20',
    '115 T20 S15 D20',
    '114 T20 S14 D20',
    '113 T19 S16 D20',
    '112 T20 S12 D20',
    '111 T20 S11 D20',
    '110 T20 S10 D20',
    '109 T20 S9 D20',
    '108 T20 S16 D16',
    '107 T19 S18 D16',
    '106 T20 S14 D16',
    '105 T20 S13 D16',
    '104 T18 S18 D16',
    '103 T19 S14 D16',
    '102 T20 S10 D16',
    '101 T20 S9 D16',
    '100 T20 D20',
    '99 T19 S10 D16',
    '98 T20 D19',
    '97 T19 D20',
    '96 T20 D18',
    '95 T19 D19',
    '94 T18 D20',
    '93 T19 D18',
    '92 T20 D16',
    '91 T17 D20',
    '90 T20 D15',
    '89 T19 D16',
    '88 T20 D14',
    '87 T17 D18',
    '86 T18 D16',
    '85 T15 D20',
    '84 T20 D12',
    '83 T17 D16',
    '82 D25 D16',
    '81 T19 D12',
    '80 T20 D10',
    '79 T19 D11',
    '78 T18 D12',
    '77 T19 D10',
    '76 T20 D8',
    '75 T17 D12',
    '74 T14 D16',
    '73 T17 D11',
    '72 T16 D12',
    '71 T13 D16',
    '70 T18 D8',
    '69 T15 D12',
    '68 T20 D4',
    '67 T17 D8',
    '66 T10 D18',
    '65 T11 D16',
    '64 T16 D8',
    '63 T13 D12',
    '62 T10 D16',
    '61 T15 D8',
    '60 S20 D20',
    '59 S19 D20',
    '58 S18 D20',
    '57 S17 D20',
    '56 S16 D20',
    '55 S15 D20',
    '54 S14 D20',
    '53 S13 D20',
    '52 S20 D16',
    '51 S19 D16',
    '50 S18 D16',
    '49 S17 D16',
    '48 S16 D16',
    '47 S15 D16',
    '46 S14 D16',
    '45 S13 D16',
    '44 S12 D16',
    '43 S11 D16',
    '42 S10 D16',
    '41 S9 D16',
    '40 D20',
    '39 S7 D16',
    '38 D19',
    '37 S5 D16',
    '36 D18',
    '35 S3 D16',
    '34 D17',
    '33 S1 D16',
    '32 D16',
    '31 S15 D8',
    '30 D15',
    '29 S13 D8',
    '28 D14',
    '27 S11 D8',
    '26 D13',
    '25 S9 D8',
    '24 D12',
    '23 S7 D8',
    '22 D11',
    '21 S5 D8',
    '20 D10',
    '19 S3 D8',
    '18 D9',
    '17 S1 D8',
    '16 D8',
    '15 S7 D4',
    '14 D7',
    '13 S5 D4',
    '12 D6',
    '11 S3 D4',
    '10 D5',
    '9 S1 D4',
    '8 D4',
    '7 S3 D2',
    '6 D3',
    '5 S1 D2',
    '4 D2',
    '3 S1 D1',
    '2 D1',
  ];
  const CHECKOUTS = new Map(CHECKOUT_TABLE.map((row) => {
    const [n, ...path] = row.split(' ');
    return [Number(n), path.map((d) => (d === 'D25' ? 'Bull' : d === 'S25' ? '25' : d))];
  }));

  /** Kürzester Weg (fürs Rechnen: Mindest-Darts, Bull-Finish), unabhängig von der Empfehlung. */
  function shortestPath(remaining, doubleOut = true, maxDarts = 3) {
    if (!Number.isInteger(remaining) || remaining <= 0) return null;
    const finals = doubleOut ? DOUBLE_ORDER : ANY_ORDER;
    for (let darts = 1; darts <= maxDarts; darts++) {
      const found = search(remaining, darts, finals);
      if (found) return found;
    }
    return null;
  }

  /**
   * Checkout-Weg für einen Rest. Liefert z. B. ['T20', 'T20', 'Bull'] oder null.
   * Double Out: empfohlener Weg aus der Tabelle; sonst (Single Out) der kürzeste Weg.
   */
  function checkoutSuggestion(remaining, doubleOut = true, maxDarts = 3) {
    if (doubleOut && maxDarts >= 3 && CHECKOUTS.has(remaining)) return [...CHECKOUTS.get(remaining)];
    return shortestPath(remaining, doubleOut, maxDarts);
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
    const path = shortestPath(remaining, doubleOut);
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

  /**
   * Eingabe Pfeil für Pfeil: ein Dart als { n: 0–20 oder 25, mult: 1–3 }.
   * Gültig: 1–20 einfach/doppelt/dreifach, 25 einfach oder doppelt (Bull), 0 = daneben.
   */
  function dartValue(d) {
    const n = Number(d.n);
    const mult = Number(d.mult) || 1;
    if (n === 0) return 0;
    if (n === 25 && mult <= 2) return 25 * mult;
    if (Number.isInteger(n) && n >= 1 && n <= 20 && mult >= 1 && mult <= 3) return n * mult;
    return null;
  }

  /** Anzeige eines Darts: „T18“, „D16“, „5“, „25“, „Bull“, „0“. */
  function dartLabel(d) {
    if (Number(d.n) === 0) return '0';
    if (Number(d.n) === 25) return d.mult === 2 ? 'Bull' : '25';
    return (d.mult === 3 ? 'T' : d.mult === 2 ? 'D' : '') + d.n;
  }

  /**
   * Stand einer Aufnahme aus einzelnen Darts.
   * status: 'open' (weiterwerfen), 'done' (3 Darts), 'checkout' (Rest 0 regelgerecht), 'bust' (überworfen).
   */
  function evaluateDarts(remaining, darts, doubleOut = true) {
    let sum = 0;
    for (let i = 0; i < darts.length; i++) {
      const v = dartValue(darts[i]);
      if (v == null) throw new Error('Ungültiger Dart.');
      sum += v;
      const rest = remaining - sum;
      const last = darts[i];
      if (rest < 0 || (doubleOut && rest === 1)) return { sum, rest, status: 'bust', count: i + 1 };
      if (rest === 0) {
        if (doubleOut && last.mult !== 2) return { sum, rest, status: 'bust', count: i + 1 };
        return { sum, rest, status: 'checkout', count: i + 1, bullFinish: Number(last.n) === 25 && last.mult === 2 };
      }
    }
    return { sum, rest: remaining - sum, status: darts.length >= 3 ? 'done' : 'open', count: darts.length };
  }

  return {
    dartValue,
    dartLabel,
    evaluateDarts,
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
