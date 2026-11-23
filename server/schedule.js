'use strict';
/* Reine Planungsfunktionen: Setzung, K.-o.-Paarungen, Jeder-gegen-jeden, Gruppen, Tabellen. */

/** Standard-Setzreihenfolge für einen Baum der Größe n (Zweierpotenz). */
function seedOrder(n) {
  let order = [1];
  while (order.length < n) {
    const size = order.length * 2;
    order = order.flatMap((s) => [s, size + 1 - s]);
  }
  return order;
}

function nextPow2(n) {
  let s = 1;
  while (s < n) s *= 2;
  return s;
}

/**
 * Erste K.-o.-Runde: slots in Setzreihenfolge (Index 0 = Nr. 1).
 * Leere Plätze werden zu Freilosen ('BYE'). Liefert [[slotA, slotB], ...].
 */
function knockoutPairs(slots) {
  const size = Math.max(2, nextPow2(slots.length));
  const order = seedOrder(size);
  const pairs = [];
  for (let p = 0; p < size / 2; p++) {
    pairs.push([slots[order[2 * p] - 1] ?? 'BYE', slots[order[2 * p + 1] - 1] ?? 'BYE']);
  }
  avoidSameGroup(pairs);
  return { size, rounds: Math.log2(size), pairs };
}

/**
 * Gruppenplätze ('G:<gruppe>:<platz>'): In der ersten K.-o.-Runde sollen sich keine zwei
 * Teilnehmer derselben Gruppe treffen. Betroffene Paarungen tauschen ihren zweiten Platz
 * mit einer anderen Paarung (Freilose bleiben, wo sie sind).
 */
function avoidSameGroup(pairs) {
  const grp = (s) => (typeof s === 'string' && s.startsWith('G:') ? s.split(':')[1] : null);
  const clash = (a, b) => grp(a) !== null && grp(a) === grp(b);
  for (let i = 0; i < pairs.length; i++) {
    if (!clash(pairs[i][0], pairs[i][1])) continue;
    for (let j = 0; j < pairs.length; j++) {
      if (j === i || pairs[j][1] === 'BYE' || pairs[j][0] === 'BYE') continue;
      if (!clash(pairs[i][0], pairs[j][1]) && !clash(pairs[j][0], pairs[i][1])) {
        [pairs[i][1], pairs[j][1]] = [pairs[j][1], pairs[i][1]];
        break;
      }
    }
  }
  return pairs;
}

/**
 * K.-o. nach Gruppen: Freilose bekommen zuerst die Gruppensieger (dann die Zweiten …). Innerhalb desselben
 * Gruppenplatzes entscheiden die wenigsten abgegebenen Legs der Gruppenphase, bei Gleichstand der höhere Average.
 * slots: [{ fx, n, position, bye, entrantId }] – bye = Gegner ist ein Freilos.
 * info(entrantId) → { legsAgainst, average, place, group }. Liefert neue Zuordnung (entrantId je Platz).
 * Ablauf: Die Besten tauschen ihren Platz mit dem bisherigen Inhaber eines Freilos-Platzes;
 * danach werden Paarungen aus derselben Gruppe durch Tausch wieder aufgelöst.
 */
function byesByRecord(slots, info) {
  const out = slots.map((s) => ({ ...s }));
  const byes = out.filter((s) => s.bye).sort((a, b) => a.position - b.position);
  if (!byes.length) return out;
  const rank = out.map((s) => s.entrantId).filter((e) => e != null)
    .sort((a, b) => info(a).place - info(b).place || info(a).legsAgainst - info(b).legsAgainst || info(b).average - info(a).average || a - b);
  rank.slice(0, byes.length).forEach((want, i) => {
    const holder = out.find((s) => s.entrantId === want);
    if (holder !== byes[i]) [holder.entrantId, byes[i].entrantId] = [byes[i].entrantId, holder.entrantId];
  });
  // Paarungen ohne Freilos: niemand gegen jemanden aus derselben Gruppe
  const byFx = new Map();
  for (const s of out) if (!s.bye) byFx.set(s.fx, [...(byFx.get(s.fx) || []), s]);
  const pairs = [...byFx.values()].filter((p) => p.length === 2).map((p) => p.sort((a, b) => a.n - b.n));
  const clash = (x, y) => x.entrantId != null && y.entrantId != null && info(x.entrantId).group === info(y.entrantId).group;
  for (const p of pairs) {
    if (!clash(p[0], p[1])) continue;
    for (const o of pairs) {
      if (o === p) continue;
      const swap = () => { [p[1].entrantId, o[1].entrantId] = [o[1].entrantId, p[1].entrantId]; };
      swap();
      if (!clash(p[0], p[1]) && !clash(o[0], o[1])) break;
      swap(); // zurück
    }
  }
  return out;
}

/** Jeder gegen jeden (Kreismethode). Liefert [{ round, a, b }]. */
function roundRobin(ids, doubleRound = false) {
  const list = [...ids];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const out = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      let a = list[i];
      let b = list[n - 1 - i];
      if (a === null || b === null) continue;
      if (r % 2 === 1 && i === 0) [a, b] = [b, a];
      out.push({ round: r + 1, a, b });
    }
    list.splice(1, 0, list.pop());
  }
  if (doubleRound) {
    const first = out.length;
    for (let k = 0; k < first; k++) out.push({ round: out[k].round + n - 1, a: out[k].b, b: out[k].a });
  }
  return out;
}

/** Schlangenförmige Verteilung auf Gruppen (Setzliste bleibt ausgewogen). */
function snakeGroups(ids, groups) {
  const out = Array.from({ length: groups }, () => []);
  ids.forEach((id, i) => {
    const row = Math.floor(i / groups);
    const col = i % groups;
    out[row % 2 === 0 ? col : groups - 1 - col].push(id);
  });
  return out;
}

/**
 * Tabelle aus beendeten Begegnungen.
 * Punkte: Sieg 2, Unentschieden 1. score = Spiele (Mannschaft) bzw. Legs.
 */
function standings(entrants, fixtures) {
  const rows = new Map(entrants.map((e) => [e.id, {
    entrantId: e.id, name: e.name, played: 0, won: 0, drawn: 0, lost: 0,
    scoreFor: 0, scoreAgainst: 0, legsFor: 0, legsAgainst: 0, points: 0, pts: 0, darts: 0,
  }]));
  for (const f of fixtures) {
    if (f.status !== 'finished') continue;
    const a = rows.get(f.entrant1_id);
    const b = rows.get(f.entrant2_id);
    if (!a || !b) continue;
    a.played++; b.played++;
    a.scoreFor += f.score1; a.scoreAgainst += f.score2; b.scoreFor += f.score2; b.scoreAgainst += f.score1;
    a.legsFor += f.legs1; a.legsAgainst += f.legs2; b.legsFor += f.legs2; b.legsAgainst += f.legs1;
    a.pts += f.points1; a.darts += f.darts1; b.pts += f.points2; b.darts += f.darts2;
    if (f.winner_entrant_id == null) { a.drawn++; b.drawn++; a.points++; b.points++; }
    else {
      const [w, l] = f.winner_entrant_id === f.entrant1_id ? [a, b] : [b, a];
      w.won++; w.points += 2; l.lost++;
    }
  }
  return [...rows.values()]
    .map(({ pts, darts, ...r }) => ({
      ...r,
      scoreDiff: r.scoreFor - r.scoreAgainst,
      legDiff: r.legsFor - r.legsAgainst,
      average: darts ? Math.round((pts / darts) * 300) / 100 : 0,
    }))
    .sort((x, y) => y.points - x.points || y.scoreDiff - x.scoreDiff || y.legDiff - x.legDiff
      || y.legsFor - x.legsFor || y.average - x.average || x.name.localeCompare(y.name));
}

module.exports = { seedOrder, nextPow2, knockoutPairs, byesByRecord, roundRobin, snakeGroups, standings };
