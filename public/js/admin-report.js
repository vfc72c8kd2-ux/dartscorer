/* Verwaltung: Spielbericht einer Mannschaftsbegegnung (Kader, Aufstellung, Highlights, PDF). */
'use strict';

/** Spielbericht einer Mannschaftsbegegnung: Spiele, Aufstellung, Boards. */
async function fixtureDialog(fxId, compId) {
  const [c, teams, boards, hl] = await Promise.all([api('GET', `/api/competitions/${compId}`), api('GET', '/api/teams'), api('GET', '/api/boards'),
    api('GET', `/api/fixtures/${fxId}/highlights`).catch(() => null)]);
  const f = c.fixtures.find((x) => x.id === fxId);
  // Offene Spiele: Spieler direkt in der Zeile auswählen (nur aus dem Spieltagskader), gespeichert wird sofort.
  // Begonnene Spiele: nur die Namen.
  const squadPlayers = (g, i) => {
    const tid = i === 0 ? g.team1_id : g.team2_id;
    const all = (teams.find((t) => t.id === tid) || { players: [] }).players;
    const sq = f.squads?.[i];
    return (sq ? all.filter((p) => sq.includes(p.id)) : all).slice().sort((x, y) => x.name.localeCompare(y.name, 'de'));
  };
  const sideName = (g, i) => {
    if (g.status === 'live' || g.status === 'finished') return g.sides[i].length ? g.names[i] : h('span.muted', 'offen');
    const n = g.kind === 'double' ? 2 : 1;
    const sels = Array.from({ length: n }, (_, k) => h('select.pick', { 'aria-label': `Spiel ${g.game_no}, ${i === 0 ? f.name1 : f.name2}${n === 2 ? `, Spieler ${k + 1}` : ''}` },
      h('option', { value: '' }, 'wählen'),
      squadPlayers(g, i).map((p) => h('option', { value: p.id, selected: g.sides[i][k]?.id === p.id }, p.name))));
    const save = async () => {
      const ids = sels.map((x) => x.value).filter(Boolean);
      if (ids.length && ids.length < n) return;   // Doppel: erst speichern, wenn beide gewählt sind
      try {
        await api('PUT', `/api/games/${g.id}/lineup`, { [i === 0 ? 'a' : 'b']: ids });
        toast(`Spiel ${g.game_no} gespeichert`, true);
      } catch (e) { toast(e.message); fixtureDialog(fxId, compId); }
    };
    sels.forEach((x) => x.addEventListener('change', save));
    return h('div.pick-wrap', sels);
  };
  // data-label: am Handy wird jede Zeile zur Karte, die Beschriftung steht dann vor dem Wert
  const rows = f.games.map((g) => h('tr',
    h('td.num.gm-no', g.game_no), h('td.gm-kind', g.kind === 'double' ? 'Doppel' : 'Einzel'),
    h('td', { class: g.winner_side === 0 ? 'win' : '', 'data-label': f.name1 }, sideName(g, 0)),
    h('td.num.gm-legs', { style: 'text-align:center;font-weight:800', 'data-label': 'Legs' }, g.status === 'live' || g.status === 'finished' ? `${g.legs1}:${g.legs2}` : '–'),
    h('td', { class: g.winner_side === 1 ? 'win' : '', 'data-label': f.name2 }, sideName(g, 1)),
    h('td', { 'data-label': 'Status' }, statusBadge(g.status)),
    h('td', { 'data-label': 'Schreiber' }, g.marker_name ? g.marker_name : h('span.muted', 'offen')),
    h('td', { 'data-label': 'Board' }, g.status === 'finished' ? (g.board_name || '') : boardSelect(g, boards)),
    h('td.r.gm-actions', resultButton(g, { after: () => fixtureDialog(fxId, compId) })),
  ));
  openDialog(h('div',
    h('div.row.spread', h('h2', { style: 'margin:0' }, `${f.name1} – ${f.name2}`)),
    h('div.row', { style: 'gap:.6rem;align-items:center;flex-wrap:wrap' },
      h('span.muted', `Heim: ${f.name1}, Gast: ${f.name2}`),
      !f.games.some((g) => g.status === 'live' || g.status === 'finished') && h('button.small', { type: 'button', onclick: async () => {
        if (!confirm(`Heim und Gast tauschen? Danach ist ${f.name2} Heim und ${f.name1} Gast. Kader und Aufstellungen bleiben bei ihrer Mannschaft.`)) return;
        try { await api('POST', `/api/fixtures/${f.id}/swap`); toast('Heim und Gast getauscht', true); fixtureDialog(fxId, compId); } catch (e) { toast(e.message); }
      } }, 'Heim/Gast tauschen')),
    h('p', h('strong', { style: 'font-size:1.4rem' }, `${f.score1} : ${f.score2}`), h('span.muted', `  Legs ${f.legs1}:${f.legs2}`)),
    c.half_plan && f.games.length ? halfLineups(c, f, teams, () => fixtureDialog(fxId, compId)) : '',
    h('div.row.spread', { style: 'margin-top:1rem' }, h('h3', { style: 'margin:0' }, 'Spiele'),
      h('button.small', { type: 'button', onclick: () => reportPdf(c, f, hl) }, 'Als PDF speichern')),
    h('div.table-wrap', h('table.report.games-table',
      h('thead', h('tr', h('th', '#'), h('th', 'Art'), h('th', f.name1), h('th', { style: 'text-align:center' }, 'Legs'), h('th', f.name2), h('th', 'Status'), h('th', 'Schreiber'), h('th', 'Board'), h('th'))),
      h('tbody', rows))),
    hl ? highlightsBlock(f, hl) : '',
  ), 'xl');
}

/** Highlights der Begegnung: je Kategorie eine Zeile pro Wert mit Spieler, Mannschaft und Spiel-Nr. */
// Kategorien wie bei 3K: 180 und 171er (171–177) getrennt; je Spieler eine Zeile mit Anzahl
const HL_NOTE = '171er = Aufnahmen von 171 bis 177, Highfinish ab 100, Shortleg bis 18 Darts.';
function highlightLines(f, hl) {
  const team = (side) => (side === 0 ? f.name1 : f.name2);
  const hs = hl.highscore || [];
  const kinds = [
    ['180', hs.filter((e) => e.value === 180), false],
    ['171er', hs.filter((e) => e.value < 180), true],
    ['Highfinish', hl.highfinish || [], true],
    ['Shortleg', hl.shortgame || [], true],
    ['Bullfinish', hl.bullfinish || [], true],
  ];
  return kinds.map(([label, list, showValues]) => {
    const byPlayer = new Map();
    for (const e of list) {
      const key = `${e.name}|${e.side}`;
      if (!byPlayer.has(key)) byPlayer.set(key, { name: e.name, team: team(e.side), values: [] });
      byPlayer.get(key).values.push(e.value);
    }
    const rows = [...byPlayer.values()].map((r) => {
      // gleiche Werte zusammenfassen: „141, 100 (2×)“; Shortleg aufsteigend, sonst absteigend
      const counts = new Map();
      for (const v of r.values) counts.set(v, (counts.get(v) || 0) + 1);
      const vals = [...counts.keys()].sort((a, b) => (label === 'Shortleg' ? a - b : b - a))
        .map((v) => `${v}${label === 'Shortleg' ? ' Darts' : ''}${counts.get(v) > 1 ? ` (${counts.get(v)}×)` : ''}`).join(', ');
      return { name: r.name, team: r.team, count: r.values.length, detail: showValues ? vals : '' };
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
    return [label, rows];
  });
}
function highlightsBlock(f, hl) {
  const groups = highlightLines(f, hl);
  const any = groups.some(([, rows]) => rows.length);
  return h('div', { style: 'margin-top:1rem' },
    h('h3', { style: 'margin:0 0 .4rem' }, 'Highlights'),
    any ? h('div.table-wrap', h('table.report',
      h('thead', h('tr', h('th', 'Art'), h('th', 'Spieler'), h('th.hl-team', 'Mannschaft'), h('th.r', 'Anzahl'), h('th', 'Werte'))),
      h('tbody', groups.flatMap(([label, rows]) => rows.map((r) => h('tr',
        h('td', label), h('td', h('strong', r.name), h('span.hl-team-sub', r.team)), h('td.hl-team', r.team),
        h('td.r.num', h('strong', `${r.count}×`)), h('td.num', r.detail)))))))
      : h('p.muted', { style: 'margin:0' }, 'Noch keine Highlights.'),
    h('p.muted.small-note', HL_NOTE));
}

/**
 * Spieltagskader (Spieler 1–8 je Mannschaft). „In den Spielbericht übernehmen“ setzt Spieler 1–4 als Einzel 1–4 der
 * 1. Halbzeit (Server: setHalfLineup); alle weiteren Spieler wählt man direkt in der Spieleliste.
 */
function halfLineups(c, f, teams, reload) {
  const plan = c.half_plan;
  const g0 = f.games[0];
  const teamIds = [g0.team1_id, g0.team2_id];
  const names = [f.name1, f.name2];
  // Gemeldete, die nicht mehr zur Mannschaft gehören (z. B. gelöscht), bleiben im alten Spielbericht sichtbar
  const fullRoster = (tid) => {
    const list = [...(teams.find((t) => t.id === tid) || { players: [] }).players];
    for (const id of f.squads?.[teamIds.indexOf(tid)] || []) if (!list.some((p) => p.id === id)) list.push({ id, name: c.squad_names?.[id] || '' });
    return list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  };
  // Mit Spieltagskader nur dessen Spieler, sonst der ganze Kader der Mannschaft
  const roster = (tid) => { const side = teamIds.indexOf(tid); const sq = f.squads?.[side]; return sq ? fullRoster(tid).filter((p) => sq.includes(p.id)) : fullRoster(tid); };
  const select = (tid, cur, label) => h('select', { 'aria-label': label },
    h('option', { value: '' }, 'Spieler wählen'),
    roster(tid).map((p) => h('option', { value: p.id, selected: p.id === cur }, p.name)));
  // Spieltagskader: Spieler 1–8 als Auswahlfelder aus dem ganzen Kader
  // Spieltagskader: Spieler 1–8 als Auswahlfelder aus dem ganzen Kader. Ein gemeinsamer Knopf speichert
  // beide Mannschaften (sonst gingen beim Neuladen die Eingaben der anderen Mannschaft verloren).
  const squadBlock = () => {
    const sides = [0, 1].map((side) => {
      const saved = f.squads?.[side];
      const slots = Array.from({ length: 8 }, (_, i) => h('select', { 'aria-label': `${names[side]}, Spieler ${i + 1}` },
        h('option', { value: '' }, i < 4 ? 'Spieler wählen' : 'frei lassen'),
        fullRoster(teamIds[side]).map((p) => h('option', { value: p.id, selected: saved?.[i] === p.id }, p.name))));
      // Schon gewählte Spieler in den anderen Feldern ausgrauen
      const sync = () => {
        const chosen = slots.map((x) => x.value);
        slots.forEach((x, i) => [...x.options].forEach((o) => { o.disabled = !!o.value && chosen.some((v, k) => k !== i && v === o.value); }));
      };
      slots.forEach((x) => x.addEventListener('change', sync));
      sync();
      const players = () => slots.map((x) => x.value).filter(Boolean);
      const first = () => slots.slice(0, plan.singles).map((x) => x.value);
      const el = h('div.lineup-side',
        h('div.row.spread', h('strong', names[side]), saved ? h('span.badge.finished', `${saved.length} gemeldet`) : h('span.badge.pending', 'offen')),
        slots.map((sel, i) => h('label.lineup-row', h('span', `Spieler ${i + 1}`), sel)));
      return { side, players, first, el };
    });
    // Nur Mannschaften mit mindestens einem gewählten Spieler werden gespeichert
    const filled = () => sides.filter((x) => x.players().length);
    const saveSquads = async (list) => {
      for (const x of list) await api('PUT', `/api/fixtures/${f.id}/squad`, { side: x.side, players: x.players() });
    };
    const save = async () => {
      const list = filled();
      if (!list.length) { toast('Bitte zuerst Spieler auswählen.'); return; }
      try {
        await saveSquads(list);
        toast(`Spieltagskader gespeichert: ${list.map((x) => names[x.side]).join(' und ')}`, true);
        reload();
      } catch (e) { toast(e.message); reload(); }
    };
    const takeOver = async () => {
      const list = filled();
      if (!list.length) { toast('Bitte zuerst Spieler auswählen.'); return; }
      const missing = list.find((x) => x.first().some((v) => !v));
      if (missing) { toast(`${names[missing.side]}: Bitte Spieler 1 bis ${plan.singles} auswählen.`); return; }
      try {
        await saveSquads(list);
        for (const x of list) {
          // vorhandene Doppel der 1. Halbzeit behalten, wenn die Spieler noch im Kader sind, sonst leer lassen
          const ps = x.players();
          const keep = (f.lineups?.[1]?.[x.side]?.doubles || []).map((d) => (d.every((p) => ps.includes(String(p))) ? d : []));
          await api('PUT', `/api/fixtures/${f.id}/lineup`, { half: 1, side: x.side, singles: x.first(), doubles: keep });
        }
        toast(`Spieler 1 bis ${plan.singles} als Einzel der 1. Halbzeit übernommen: ${list.map((x) => names[x.side]).join(' und ')}`, true);
        reload();
      } catch (e) { toast(e.message); reload(); }
    };
    return h('div.lineup-half', { 'data-guard': '' },
      h('h3', { style: 'margin:0' }, 'Spieltagskader'),
      h('p.muted', { style: 'margin:0;font-size:.85rem' }, 'Wer spielt heute? Höchstens 8 Spieler je Mannschaft. Danach stehen in allen Auswahlfeldern nur noch diese Spieler. „In den Spielbericht übernehmen“ setzt bei beiden Mannschaften Spieler 1 bis 4 als Einzel 1 bis 4 der 1. Halbzeit.'),
      h('div.lineup-grid', sides.map((x) => x.el)),
      h('div.row', { style: 'gap:.5rem;flex-wrap:wrap' },
        h('button', { type: 'button', onclick: (e) => whileBusy(e.currentTarget, save) }, 'Kader speichern'),
        h('button.primary', { type: 'button', onclick: (e) => whileBusy(e.currentTarget, takeOver) }, 'In den Spielbericht übernehmen')));
  };
  // Halbzeit-Blöcke gibt es nicht mehr (Nutzerwunsch): Spieler werden direkt in der Spieleliste gewählt
  return h('div.lineup-wrap', squadBlock());
}

/**
 * Spielbericht als PDF: eigene Druckansicht in einem neuen Fenster, danach öffnet sich der Druckdialog.
 * Dort „Als PDF speichern“ wählen (Windows, Mac, Android, iPhone können das ohne Zusatzprogramm).
 */
function reportPdf(c, f, hl) {
  const w = window.open('', '_blank');
  if (!w) { toast('Das neue Fenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.'); return; }
  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const date = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const round = c.kind === 'league' ? `Spieltag ${f.round}` : `Runde ${f.round}`;
  const games = f.games.map((g) => {
    const played = g.status === 'live' || g.status === 'finished';
    const n = (i) => (g.sides[i].length ? esc(g.names[i]) : '<span class="muted">offen</span>');
    const win = (i) => (g.winner_side === i ? ' class="win"' : '');
    return `<tr><td class="num">${g.game_no}</td><td>${g.kind === 'double' ? 'Doppel' : 'Einzel'}</td><td${win(0)}>${n(0)}</td>`
      + `<td class="legs">${played ? `${g.legs1}:${g.legs2}` : '–'}</td><td${win(1)}>${n(1)}</td></tr>`;
  }).join('');
  const squad = (i) => (f.squads?.[i] || []).map((id, k) => `${k + 1}. ${esc(c.squad_names?.[id] || '')}`).join('<br>') || '<span class="muted">nicht gemeldet</span>';
  const groups = hl ? highlightLines(f, hl).filter(([, rows]) => rows.length) : [];
  const hlRows = groups.flatMap(([label, rows]) => rows.map((r) => `<tr><td>${esc(label)}</td><td>${esc(r.name)}</td><td>${esc(r.team)}</td>`
    + `<td class="num">${r.count}×</td><td>${esc(r.detail)}</td></tr>`)).join('');
  const open = f.games.some((g) => g.status !== 'finished');
  w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spielbericht ${esc(f.name1)} – ${esc(f.name2)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Instrument Sans", Arial, sans-serif; color: #1a1f1d; font-size: 11pt; margin: 0; padding: 16px; }
  h1 { font-size: 18pt; margin: 0 0 2px; } h2 { font-size: 12.5pt; margin: 18px 0 6px; }
  .meta, .muted { color: #5b6662; } .meta { margin: 0 0 10px; }
  .score { font-size: 15pt; font-weight: 700; margin: 6px 0 4px; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #d5dad7; vertical-align: top; }
  th { font-size: 9.5pt; color: #5b6662; font-weight: 600; } .num { text-align: right; width: 2.5em; } .legs { text-align: center; font-weight: 700; width: 4em; }
  .win { font-weight: 700; } .squads { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .squads h3 { font-size: 11pt; margin: 0 0 4px; }
  .note { font-size: 9pt; color: #5b6662; margin-top: 6px; } .warn { color: #a0521a; font-weight: 600; }
  @media print { body { padding: 0; } }
</style></head><body>
<h1>${esc(f.name1)} – ${esc(f.name2)}</h1>
<p class="meta">${esc(c.name)}, ${esc(round)}. Heim: ${esc(f.name1)}, Gast: ${esc(f.name2)}. Erstellt am ${date}.</p>
<p class="score">${open ? 'Zwischenstand' : 'Endstand'} ${f.score1} : ${f.score2} <span class="muted" style="font-size:11pt;font-weight:400">(Legs ${f.legs1}:${f.legs2})</span></p>
${open ? '<p class="warn">Noch nicht alle Spiele beendet.</p>' : ''}
<h2>Spiele</h2>
<table><thead><tr><th class="num">#</th><th>Art</th><th>${esc(f.name1)}</th><th class="legs">Legs</th><th>${esc(f.name2)}</th></tr></thead><tbody>${games}</tbody></table>
<h2>Spieltagskader</h2>
<div class="squads"><div><h3>${esc(f.name1)}</h3>${squad(0)}</div><div><h3>${esc(f.name2)}</h3>${squad(1)}</div></div>
<h2>Highlights</h2>
${hlRows ? `<table><thead><tr><th>Art</th><th>Spieler</th><th>Mannschaft</th><th class="num">Anzahl</th><th>Werte</th></tr></thead><tbody>${hlRows}</tbody></table>` : '<p class="muted">Keine Highlights.</p>'}
<p class="note">${esc(HL_NOTE)}</p>
</body></html>`);
  w.document.close();
  // kurz warten, bis die Seite aufgebaut ist, dann Druckdialog („Als PDF speichern“)
  setTimeout(() => { w.focus(); w.print(); }, 300);
}
