'use strict';
/* Erzeugung von K.-o.-Bäumen und Jeder-gegen-jeden-Spielplänen. */

/** Standard-Setzreihenfolge für einen Baum der Größe n (Zweierpotenz). */
function seedOrder(n) {
  let order = [1];
  while (order.length < n) {
    const size = order.length * 2;
    order = order.flatMap((s) => [s, size + 1 - s]);
  }
  return order;
}

/**
 * K.-o.-Baum. playerIds in Setzreihenfolge (Index 0 = Nr. 1).
 * Liefert Matches mit round (1..), position (0..) und Spielern; null = Freilos.
 */
function knockout(playerIds) {
  if (playerIds.length < 2) throw new Error('Mindestens 2 Spieler erforderlich.');
  let size = 1;
  while (size < playerIds.length) size *= 2;
  const order = seedOrder(size);
  const rounds = Math.log2(size);
  const matches = [];
  for (let p = 0; p < size / 2; p++) {
    const a = playerIds[order[2 * p] - 1] ?? null;
    const b = playerIds[order[2 * p + 1] - 1] ?? null;
    matches.push({ round: 1, position: p, player1: a, player2: b });
  }
  for (let r = 2; r <= rounds; r++) {
    for (let p = 0; p < size / 2 ** r; p++) matches.push({ round: r, position: p, player1: null, player2: null });
  }
  return { rounds, matches };
}

/** Jeder gegen jeden (Kreismethode). doubleRound = Hin- und Rückrunde. */
function roundRobin(playerIds, doubleRound = false) {
  if (playerIds.length < 2) throw new Error('Mindestens 2 Spieler erforderlich.');
  const list = [...playerIds];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const matches = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      let a = list[i];
      let b = list[n - 1 - i];
      if (a === null || b === null) continue;
      if (r % 2 === 1 && i === 0) [a, b] = [b, a];
      matches.push({ round: r + 1, position: i, player1: a, player2: b });
    }
    list.splice(1, 0, list.pop());
  }
  if (doubleRound) {
    const first = matches.length;
    for (let k = 0; k < first; k++) {
      const m = matches[k];
      matches.push({ round: m.round + n - 1, position: m.position, player1: m.player2, player2: m.player1 });
    }
  }
  return { rounds: doubleRound ? 2 * (n - 1) : n - 1, matches };
}

/** Tabelle aus beendeten Matches. Punkte: Sieg 2, Niederlage 0. */
function standings(playerRows, matches) {
  const table = new Map(playerRows.map((p) => [p.id, {
    playerId: p.id, name: p.name, played: 0, won: 0, lost: 0,
    legsFor: 0, legsAgainst: 0, points: 0, pointsScored: 0, darts: 0,
  }]));
  for (const m of matches) {
    if (m.status !== 'finished' || m.player1_id == null || m.player2_id == null) continue;
    const a = table.get(m.player1_id);
    const b = table.get(m.player2_id);
    if (!a || !b) continue;
    a.played++; b.played++;
    a.legsFor += m.legs1; a.legsAgainst += m.legs2;
    b.legsFor += m.legs2; b.legsAgainst += m.legs1;
    const [w, l] = m.winner_id === m.player1_id ? [a, b] : [b, a];
    w.won++; w.points += 2; l.lost++;
    a.pointsScored += m.points1 || 0; a.darts += m.darts1 || 0;
    b.pointsScored += m.points2 || 0; b.darts += m.darts2 || 0;
  }
  return [...table.values()]
    .map((r) => ({ ...r, legDiff: r.legsFor - r.legsAgainst, average: r.darts ? Math.round((r.pointsScored / r.darts) * 300) / 100 : 0 }))
    .sort((x, y) => y.points - x.points || y.legDiff - x.legDiff || y.legsFor - x.legsFor || y.average - x.average || x.name.localeCompare(y.name));
}

module.exports = { seedOrder, knockout, roundRobin, standings };
