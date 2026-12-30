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
 * slots: [{ fx, n, position, bye, entrantId }] – Plätze der 1. Runde (position = Nr. der Begegnung im Plan),
 * bye = Gegner ist ein Freilos; entrantId = Inhaber laut Plan (Gruppe/Platz, über Kreuz verteilt).
 * info(entrantId) → { legsAgainst, average, place, group }. Liefert neue Zuordnung (entrantId je Platz).
 * Ablauf:
 *  1. Wer laut Bilanz ein Freilos verdient, tauscht mit einem Inhaber eines Freilos-Platzes, der keins verdient.
 *  2. Überkreuz: Spieler derselben Gruppe sollen sich so spät wie möglich treffen (nie in Runde 1, Sieger und
 *     Zweiter einer Gruppe erst im Finale …). Dazu tauschen nur Spieler mit gleichem Gruppenplatz und gleichem
 *     Freilos-Status ihre Plätze, solange das frühe Duelle aus derselben Gruppe vermeidet.
 *     (Testabend 02.12.2026: vorher wurden die Freilose der Reihe nach vergeben – 1. und 2. derselben Gruppe
 *     trafen sich in Runde 2, beide Gruppensieger standen in derselben Hälfte.)
 */
function byesByRecord(slots, info) {
  const out = slots.map((s) => ({ ...s }));
  const filled = out.filter((s) => s.entrantId != null);
  // 1. Freilose nach Bilanz
  const byes = filled.filter((s) => s.bye);
  if (byes.length) {
    const rank = filled.map((s) => s.entrantId)
      .sort((a, b) => info(a).place - info(b).place || info(a).legsAgainst - info(b).legsAgainst || info(b).average - info(a).average || a - b);
    const deserve = new Set(rank.slice(0, byes.length));
    for (const holder of byes.filter((s) => !deserve.has(s.entrantId))) {
      // Tauschpartner: verdient ein Freilos, hat keins – möglichst mit gleichem Gruppenplatz wie der bisherige Inhaber
      const cands = filled.filter((s) => !s.bye && deserve.has(s.entrantId));
      const same = cands.find((s) => info(s.entrantId).place === info(holder.entrantId).place);
      const other = same || cands.sort((a, b) => rank.indexOf(a.entrantId) - rank.indexOf(b.entrantId))[0];
      if (other) [holder.entrantId, other.entrantId] = [other.entrantId, holder.entrantId];
    }
  }
  // 2. Gruppen über Kreuz: frühe Duelle aus derselben Gruppe kosten viel, späte wenig
  const idx = (s) => s.position * 2 + (s.n - 1);           // Platz im Turnierbaum
  const meet = (a, b) => Math.floor(Math.log2(idx(a) ^ idx(b))) + 1; // Runde, in der sich die beiden treffen können
  const cost = () => {
    let c = 0;
    for (let i = 0; i < filled.length; i++) {
      for (let j = i + 1; j < filled.length; j++) {
        if (info(filled[i].entrantId).group === info(filled[j].entrantId).group) c += 50 ** (8 - meet(filled[i], filled[j]));
      }
    }
    return c;
  };
  const cls = (s) => `${info(s.entrantId).place}:${s.bye ? 1 : 0}`;
  let best = cost();
  for (let improved = true, guard = 0; improved && guard < 50; guard++) {
    improved = false;
    for (let i = 0; i < filled.length; i++) {
      for (let j = i + 1; j < filled.length; j++) {
        const a = filled[i];
        const b = filled[j];
        if (cls(a) !== cls(b) || info(a.entrantId).group === info(b.entrantId).group) continue;
        [a.entrantId, b.entrantId] = [b.entrantId, a.entrantId];
        const c = cost();
        if (c < best) { best = c; improved = true; } else [a.entrantId, b.entrantId] = [b.entrantId, a.entrantId];
      }
    }
  }
  // Sicherheitsnetz: bleibt in Runde 1 eine Paarung aus derselben Gruppe, zweiten Platz mit einer anderen Paarung tauschen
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
    entrantId: e.id, name: e.name, withdrawn: e.withdrawn === 1, played: 0, won: 0, drawn: 0, lost: 0,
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
  const sortNames = new Map(entrants.map((e) => [e.id, e.sortName || e.name || '']));
  const sortName = (r) => sortNames.get(r.entrantId);
  const list = [...rows.values()]
    .map(({ pts, darts, ...r }) => ({
      ...r,
      scoreDiff: r.scoreFor - r.scoreAgainst,
      legDiff: r.legsFor - r.legsAgainst,
      average: darts ? Math.round((pts / darts) * 300) / 100 : 0,
    }));
  // Reihenfolge: zurückgezogen ganz hinten; Punkte; Spiel-/Leg-Differenz; direkter Vergleich; Average
  const tie = (x, y) => x.withdrawn === y.withdrawn && x.points === y.points && x.scoreDiff === y.scoreDiff && x.legDiff === y.legDiff;
  list.sort((x, y) => x.withdrawn - y.withdrawn || y.points - x.points || y.scoreDiff - x.scoreDiff || y.legDiff - x.legDiff);
  const out = [];
  for (let i = 0; i < list.length;) {
    let j = i + 1;
    while (j < list.length && tie(list[i], list[j])) j++;
    const block = list.slice(i, j);
    if (block.length > 1) {
      const h2h = headToHead(block.map((r) => r.entrantId), fixtures);
      block.forEach((r) => { r.h2h = h2h.get(r.entrantId); });
      block.sort((x, y) => y.h2h.points - x.h2h.points || y.h2h.scoreDiff - x.h2h.scoreDiff || y.h2h.legDiff - x.h2h.legDiff
        || y.average - x.average || y.legsFor - x.legsFor || sortName(x).localeCompare(sortName(y)));
      // Markieren, wenn der direkte Vergleich (nicht erst der Average) entschieden hat
      for (let k = 0; k + 1 < block.length; k++) {
        const a = block[k].h2h;
        const b = block[k + 1].h2h;
        if (a.points !== b.points || a.scoreDiff !== b.scoreDiff || a.legDiff !== b.legDiff) block[k].byH2h = block[k + 1].byH2h = true;
      }
      block.forEach((r) => { delete r.h2h; });
    }
    out.push(...block);
    i = j;
  }
  return out;
}

/** Direkter Vergleich: Mini-Tabelle nur aus den Spielen der punktgleichen Teilnehmer untereinander. */
function headToHead(ids, fixtures) {
  const set = new Set(ids);
  const m = new Map(ids.map((id) => [id, { points: 0, scoreDiff: 0, legDiff: 0 }]));
  for (const f of fixtures) {
    if (f.status !== 'finished' || !set.has(f.entrant1_id) || !set.has(f.entrant2_id)) continue;
    const a = m.get(f.entrant1_id);
    const b = m.get(f.entrant2_id);
    a.scoreDiff += f.score1 - f.score2; b.scoreDiff += f.score2 - f.score1;
    a.legDiff += f.legs1 - f.legs2; b.legDiff += f.legs2 - f.legs1;
    if (f.winner_entrant_id == null) { a.points++; b.points++; } else (f.winner_entrant_id === f.entrant1_id ? a : b).points += 2;
  }
  return m;
}

module.exports = { seedOrder, nextPow2, knockoutPairs, byesByRecord, roundRobin, snakeGroups, standings };
