/* Verwaltung: Turniere und Ligen (Liste, Formular, Teilnehmer, Turnierseite, Ergebnis eintragen, Rückzug). */
'use strict';

// =====================================================================
// Wettbewerbe
// =====================================================================
async function viewCompetitions() {
  const comps = await api('GET', '/api/competitions');
  const active = comps.filter((c) => c.status !== 'finished');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Turniere & Ligen'),
      h('div.row', { style: 'gap:.5rem' },
        h('button.primary', { onclick: () => competitionDialog({ kind: 'tournament' }) }, '+ Turnier'),
        h('button.primary', { onclick: () => competitionDialog({ kind: 'league' }) }, '+ Liga'))),
    !comps.length && h('div.card', h('div.empty', 'Noch keine Turniere oder Ligen angelegt.')),
    active.length > 0 && h('div.card', h('h2', 'Laufend und vorbereitet'), competitionTable(active)),
    active.length < comps.length && h('div.card', h('h2', 'Abgeschlossen'), doneComps(comps, competitionTable)),
  );
}

function competitionTable(comps) {
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', 'Name'), h('th.col-wide', 'Art'), h('th.col-wide', 'Modus'), h('th.col-wide', 'Datum'), h('th.r.col-wide', 'Teilnehmer'), h('th.r.col-wide', 'Fortschritt'), h('th', 'Status'))),
    h('tbody', comps.map((c) => h('tr',
      h('td', h('a', { href: `#/competitions/${c.id}` }, h('strong', c.name)),
        h('div.cell-sub', [fmtDate(c.date), `${MODE[c.mode]}, ${FORMAT[c.format]}`].filter(Boolean).join(', ')),
        h('div.cell-sub', c.fixture_count ? `${c.entrant_count} Teilnehmer, ${c.finished_count} von ${c.fixture_count} Spielen fertig` : `${c.entrant_count} Teilnehmer`)),
      h('td.col-wide', `${KIND[c.kind]}, ${MODE[c.mode]}`), h('td.col-wide', FORMAT[c.format]),
      h('td.col-wide', fmtDate(c.date) || '–'), h('td.r.num.col-wide', c.entrant_count),
      h('td.r.num.col-wide', c.fixture_count ? `${c.finished_count}/${c.fixture_count}` : '–'),
      h('td', cBadge(c.status)),
    ))),
  ));
}

async function competitionDialog(c) {
  const boards = await api('GET', '/api/boards').catch(() => []);
  const locked = c.status && c.status !== 'draft';
  const isLeague = c.kind === 'league';
  const v = (k, d) => (c[k] ?? d);
  const fields = {};
  const fld = (key, label, el) => (fields[key] = h('div.field', h('label', label), el));
  const form = h('form',
    h('h2', c.id ? 'Bearbeiten' : isLeague ? 'Neue Liga' : 'Neues Turnier'),
    h('input', { type: 'hidden', name: 'kind', value: c.kind }),
    h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: v('name', ''), required: true, autofocus: true })),
    h('div.fields',
      h('div.field', h('label', isLeague ? 'Saisonstart' : 'Datum'), h('input', { type: 'date', name: 'date', value: v('date', '') })),
      h('div.field', h('label', 'Ort'), h('input', { name: 'location', value: v('location', '') })),
    ),
    // Boards: auf welchen Boards dieser Wettbewerb gespielt wird (auch nach dem Start änderbar)
    boards.length > 1 && h('div.field', { role: 'group', 'aria-label': 'Gespielt wird auf' },
      h('label', 'Gespielt wird auf'),
      h('div.row.board-pick', { style: 'gap:1rem;flex-wrap:wrap' }, boards.map((b) => h('label.check',
        h('input', { type: 'checkbox', 'data-board': b.id, checked: !c.boards || c.boards.includes(b.id) }), b.name))),
      h('p.muted', { style: 'font-size:.82rem;margin:.2rem 0 0' }, isLeague
        ? 'Mannschaften spielen auf den ersten beiden gewählten Boards im Wechsel. Andere Boards bekommen keine Spiele dieser Liga.'
        : 'Nur auf diesen Boards werden die Spiele als nächstes Spiel angezeigt, z. B. wenn ihr nur wenige seid.')),
    locked && h('p.muted', 'Nach dem Start können nur Name, Datum, Ort und Boards geändert werden.'),
    h('div.fields',
      fld('mode', 'Spielart', select('mode', v('mode', 'single'), [['single', 'Einzel'], ['double', 'Doppel'], ['team', 'Mannschaft']], locked)),
      !isLeague && fld('format', 'Modus', select('format', v('format', 'ko'), [['ko', FORMAT.ko], ['groups_ko', FORMAT.groups_ko], ['roundrobin', FORMAT.roundrobin]], locked)),
    ),
    h('div.fields',
      fld('groups_count', 'Anzahl Gruppen', h('input', { type: 'number', name: 'groups_count', min: 1, max: 32, value: v('groups_count', 2), disabled: locked })),
      fld('qualifiers', 'Weiter pro Gruppe', h('input', { type: 'number', name: 'qualifiers', min: 1, max: 16, value: v('qualifiers', 2), disabled: locked })),
    ),
    fld('game_schema', 'Spiele pro Begegnung (E = Einzel, D = Doppel, in Reihenfolge)',
      h('input', { name: 'game_schema', value: v('game_schema', 'EEEEDDEEEE'), disabled: locked, placeholder: 'z. B. EEEEDDEEEE' })),
    h('div.fields',
      h('div.field', h('label', 'Spiel'), select('start_score', v('start_score', 501), [[170, '170'], [301, '301'], [501, '501'], [701, '701']], locked)),
      fld('legs_to_win', isLeague ? 'Modus' : 'Gruppenphase / Jeder gegen jeden', bestOfSelect('legs_to_win', v('legs_to_win', 2), locked, !isLeague)),
      !isLeague && fld('ko_legs_to_win', 'K.-o.-Runde', bestOfSelect('ko_legs_to_win', v('ko_legs_to_win', 3), locked)),
    ),
    !isLeague && (fields.ko_late = h('div.fields',
      h('div.field', h('label', 'Mehr Legs ab …'), select('ko_late_from', v('ko_late_from', ''), [['', '– nein –'], [3, 'Achtelfinale'], [2, 'Viertelfinale'], [1, 'Halbfinale'], [0, 'Finale']], locked)),
      h('div.field.late-legs', h('label', 'dann'), bestOfSelect('ko_late_legs', v('ko_late_legs', 3), locked)))),
    h('div.fields',
      h('div.field', h('label', 'Ausbullen ab (Darts je Spieler und Leg)'),
        select('bull_after', v('bull_after', ''), [['', 'nie'], [30, '30 Darts'], [45, '45 Darts'], [60, '60 Darts'], [75, '75 Darts'], [90, '90 Darts']], locked))),
    h('div.row', { style: 'gap:1.5rem;margin-bottom:.8rem' },
      h('label.check', h('input', { type: 'checkbox', name: 'double_out', checked: v('double_out', 1) !== 0, disabled: locked }), 'Double Out'),
      isLeague && h('label.check', h('input', { type: 'checkbox', name: 'double_round', checked: !!v('double_round', 0), disabled: locked }), 'Hin- und Rückrunde'),
      !isLeague && (fields.third_place = h('label.check', h('input', { type: 'checkbox', name: 'third_place', checked: !!v('third_place', 0), disabled: locked }), 'Spiel um Platz 3')),
      !isLeague && (fields.consolation = h('label.check', h('input', { type: 'checkbox', name: 'consolation', checked: !!v('consolation', 0), disabled: locked }), 'Trostrunde'))),
    h('p.muted.hint-consolation', { style: 'font-size:.82rem;margin-top:-.4rem' }),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  // Felder je nach Auswahl ein-/ausblenden
  const sync = () => {
    const mode = form.elements.mode.value;
    const format = isLeague ? 'roundrobin' : form.elements.format.value;
    fields.groups_count.hidden = fields.qualifiers.hidden = format !== 'groups_ko';
    fields.game_schema.hidden = mode !== 'team';
    if (fields.ko_legs_to_win) fields.ko_legs_to_win.hidden = format === 'roundrobin';
    if (fields.ko_late) {
      fields.ko_late.hidden = format === 'roundrobin';
      fields.ko_late.querySelector('.late-legs').hidden = form.elements.ko_late_from.value === '';
    }
    if (fields.legs_to_win) fields.legs_to_win.querySelector('label').textContent = isLeague ? 'Modus' : format === 'groups_ko' ? 'Gruppenphase' : 'Modus';
    if (fields.consolation) fields.consolation.hidden = format === 'roundrobin';
    if (fields.third_place) fields.third_place.hidden = format === 'roundrobin';
    // Best of 2 (Unentschieden) nur in Gruppenphase / Jeder gegen jeden mit Einzel oder Doppel
    const bo2 = form.elements.legs_to_win.querySelector('option[value="0"]');
    if (bo2) {
      bo2.hidden = bo2.disabled = format === 'ko' || mode === 'team';
      if (bo2.disabled && form.elements.legs_to_win.value === '0') form.elements.legs_to_win.value = '2';
    }
    form.querySelector('.hint-consolation').textContent = format === 'roundrobin' || !form.elements.consolation?.checked ? ''
      : format === 'ko' ? 'Trostrunde: Die Verlierer der ersten K.-o.-Runde spielen ein eigenes K.-o.-Turnier.'
        : 'Trostrunde: Wer in der Gruppenphase ausscheidet, spielt ein eigenes K.-o.-Turnier.';
  };
  form.addEventListener('change', sync);
  sync();
  onSubmit(form, async () => {
    try {
      const data = formData(form);
      const picks = [...form.querySelectorAll('input[data-board]')];
      if (picks.length) {
        const on = picks.filter((x) => x.checked).map((x) => Number(x.dataset.board));
        if (!on.length) { toast('Bitte mindestens ein Board auswählen.'); return; }
        data.boards = on;
      }
      const saved = await api(c.id ? 'PUT' : 'POST', c.id ? `/api/competitions/${c.id}` : '/api/competitions', data);
      closeDialog();
      const target = `#/competitions/${saved.id}`;
      // Bei neuer Adresse zeichnet hashchange die Seite – nicht doppelt rendern
      if (location.hash !== target) location.hash = target; else render();
    } catch (err) { toast(err.message); }
  });
  openDialog(form, true);
}

async function deleteCompetition(c) {
  if (!confirm(`„${c.name}“ inklusive aller Spiele löschen?`)) return;
  try { await api('DELETE', `/api/competitions/${c.id}`); location.hash = '#/competitions'; } catch (e) { toast(e.message); }
}

function groupBestOf(c, groupNo) {
  const g = c.fixtures.find((f) => f.stage === 'group' && f.group_no === groupNo && f.games.length);
  return g ? (g.games[0].draw_ok ? 'Best of 2' : boLabel(g.games[0].legs_to_win)) : '';
}

const LATE_ROUND = { 0: 'Finale', 1: 'Halbfinale', 2: 'Viertelfinale', 3: 'Achtelfinale' };
/** „K.-o. Bo3, ab Halbfinale Bo5“ */
function koLegsLabel(c) {
  const base = `K.-o. Bo${c.ko_legs_to_win * 2 - 1}`;
  return c.ko_late_from != null && c.ko_late_legs ? `${base}, ab ${LATE_ROUND[c.ko_late_from]} Bo${c.ko_late_legs * 2 - 1}` : base;
}

/** „3er-Gruppe Bo5, 4er-Gruppe Bo3“ bzw. „Gruppe Bo5“ */
function groupLegsLabel(c) {
  const sizes = [...new Set(c.entrants.map((e) => e.group_no).filter(Boolean))]
    .map((g) => c.entrants.filter((e) => e.group_no === g).length);
  const uniq = [...new Set(sizes)].sort((a, b) => a - b);
  const legsFor = (size) => c.group_legs?.[size] ?? c.legs_to_win;
  if (uniq.length < 2 && !(uniq[0] && c.group_legs?.[uniq[0]] != null)) return `Gruppe ${boShort(c.legs_to_win)}`;
  return uniq.map((s) => `${s}er-Gruppe ${boShort(legsFor(s))}`).join(', ');
}

async function viewCompetition(id) {
  const [c, boards] = await Promise.all([api('GET', `/api/competitions/${id}`), api('GET', '/api/boards')]);
  const settings = [MODE[c.mode], FORMAT[c.format], c.start_score, c.double_out ? 'Double Out' : 'Single Out',
    c.format === 'roundrobin' ? boLabel(c.legs_to_win) : c.format === 'ko' ? koLegsLabel(c)
      : `${groupLegsLabel(c)} / ${koLegsLabel(c)}`,
    c.mode === 'team' && `${c.game_schema.length} Spiele (${c.game_schema})`,
    c.bull_after && `Ausbullen ab ${c.bull_after} Darts`,
    c.boards && `nur ${boards.filter((b) => c.boards.includes(b.id)).map((b) => b.name).join(', ')}`,
    c.third_place && 'mit Spiel um Platz 3', c.consolation && 'mit Trostrunde', c.double_round && 'Hin- & Rückrunde'].filter(Boolean);
  const header = h('div.card',
    h('div.row.spread',
      h('div',
        h('div.muted', [KIND[c.kind], fmtDate(c.date), c.location].filter(Boolean).join(', ')),
        h('h1', { style: 'margin:.2rem 0' }, c.name),
        h('div.muted', settings.join(', ')),
      ),
      h('div.row', { style: 'gap:.5rem' },
        cBadge(c.status),
        c.status === 'running' && h('button.small', { onclick: () => withdrawDialog(c) }, 'Rückzug'),
        h('button.small', { onclick: () => competitionDialog(c) }, 'Bearbeiten'),
        h('button.small.danger', { onclick: () => deleteCompetition(c) }, 'Löschen')),
    ),
  );
  if (c.status === 'draft') return h('div.stack', h('a', { href: '#/competitions' }, 'Zurück zur Liste'), header, await entrantsEditor(c));

  const ctx = { c, boards };
  const body = [];
  const champion = (stage) => {
    const f = c.fixtures.find((x) => x.stage === stage && x.round === c.rounds[stage] && !x.is_third);
    return f && f.winner_entrant_id ? (f.winner_entrant_id === f.entrant1_id ? f.name1 : f.name2) : null;
  };
  if (c.status === 'finished') {
    const champ = c.format === 'roundrobin' ? c.standings[0]?.name : champion('ko');
    const third = c.fixtures.find((x) => x.is_third && x.winner_entrant_id);
    if (champ) body.push(h('div.card.champ', h('h2', { style: 'margin:0' }, `Sieger: ${champ}`),
      third && h('p', { style: 'margin:.3rem 0 0' }, `Platz 3: ${third.winner_entrant_id === third.entrant1_id ? third.name1 : third.name2}`)));
  }
  if (c.format === 'roundrobin') {
    body.push(h('div.card', h('h2', 'Tabelle'), standingsTable(c.standings, c)));
    body.push(h('div.card', h('h2', c.kind === 'league' ? 'Spieltage' : 'Spielplan'), rounds(c.fixtures.filter((f) => f.stage === 'league'), c.kind === 'league' ? 'Spieltag' : 'Runde', ctx)));
  }
  if (c.format === 'groups_ko') {
    body.push(h('h2', { style: 'margin:1rem 0 0' }, 'Gruppenphase'));
    body.push(h('div.group-grid', c.groups.map((g) => h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, g.name,
        h('span.muted', { style: 'font-size:.85rem;font-weight:600;margin-left:.5rem' }, groupBestOf(c, g.group_no))),
        g.complete && h('span.badge.finished', 'abgeschlossen')),
      standingsTable(g.standings, c, c.qualifiers),
      h('details', { 'data-key': `g${g.group_no}` }, h('summary', 'Spiele'),
        h('div.matches', { style: 'margin-top:.5rem' }, c.fixtures.filter((f) => f.stage === 'group' && f.group_no === g.group_no).map((f) => fixtureRow(f, ctx))))))));
  }
  if (c.format !== 'roundrobin') {
    body.push(h('div.card', h('h2', c.format === 'groups_ko' ? 'K.-o.-Runde' : 'Turnierbaum'), bracket(c.fixtures.filter((f) => f.stage === 'ko'), c.rounds.ko, ctx)));
    const cons = c.fixtures.filter((f) => f.stage === 'consolation');
    if (cons.length) body.push(h('div.card', h('h2', 'Trostrunde'), bracket(cons, c.rounds.consolation, ctx)));
  }
  return h('div.stack', h('a', { href: '#/competitions' }, 'Zurück zur Liste'), header, ...body);
}

/** Teilnehmer-Auswahl im Entwurf: Spieler, Doppelpaare oder Mannschaften. */
async function entrantsEditor(c) {
  let [players, teams] = await Promise.all([api('GET', '/api/players'), api('GET', '/api/teams')]);
  const plain = (l) => l.map((e) => ({ player1_id: e.player1_id, player2_id: e.player2_id, team_id: e.team_id }));
  let list = plain(c.entrants);
  const nameOf = (e) => (c.mode === 'team' ? teams.find((t) => t.id === e.team_id)?.name
    : [e.player1_id, e.player2_id].filter(Boolean).map((pid) => players.find((p) => p.id === pid)?.name).join(' / '));
  const listEl = h('ol.seed-list');
  const counter = h('span.muted');
  // Speichern strikt nacheinander, damit ein älterer Stand nie einen neueren überschreibt
  let saving = Promise.resolve();
  let base = plain(list);   // zuletzt gespeicherter Stand: Der Server übernimmt nur, was sich dagegen geändert hat
  let edits = 0;
  const save = () => {
    const snapshot = plain(list);
    const edit = ++edits;
    saving = saving.then(async () => {
      const saved = plain((await api('PUT', `/api/competitions/${c.id}/entrants`, { entrants: snapshot, base })).entrants);
      base = snapshot;
      // inzwischen online Angemeldete anzeigen (auch neu angelegte Spieler), außer es wurde schon weitergeklickt
      if (saved.some((e) => e.player1_id && !players.some((p) => p.id === e.player1_id))) players = await api('GET', '/api/players');
      if (edit !== edits) return;
      const same = saved.length === list.length && saved.every((e) => list.some((x) => nameOf(x) === nameOf(e)));
      list = saved;
      base = plain(saved);
      if (!same) { refresh(); renderPicker(); }
    }).catch((e) => toast(e.message));
    return saving;
  };
  // Legs je Gruppengröße (nur Gruppen + K.-o.)
  const groupLegs = { ...(c.group_legs || {}) };
  const groupLegsBox = h('div.group-legs');
  const renderGroupLegs = () => {
    if (c.format !== 'groups_ko') return;
    const n = list.length;
    const G = c.groups_count;
    if (n < G * 2) { groupLegsBox.replaceChildren(h('p.muted', { style: 'font-size:.85rem' }, `Für ${G} Gruppen werden mindestens ${G * 2} Teilnehmer benötigt.`)); return; }
    const base = Math.floor(n / G);
    const extra = n % G;
    const sizes = [[base + 1, extra], [base, G - extra]].filter(([, k]) => k > 0);
    groupLegsBox.replaceChildren(
      h('div.muted', { style: 'font-size:.85rem;margin-bottom:.4rem' }, `Gruppen: ${sizes.map(([s, k]) => `${k} × ${s}er`).join(', ')}`),
      ...sizes.map(([size]) => {
        const cur = groupLegs[size] ?? c.legs_to_win;
        return h('label.row', { style: 'gap:.6rem;margin:.25rem 0;color:var(--text);font-size:.95rem' },
          h('span', { style: 'min-width:5.5rem' }, `${size}er-Gruppe`),
          h('select', { style: 'width:auto', onchange: (e) => { groupLegs[size] = Number(e.target.value); } },
            BO_VALUES(c.mode !== 'team').map((l) => h('option', { value: l, selected: l === cur }, boLabel(l)))));
      }),
    );
  };
  const refresh = () => {
    // Reihenfolge spielt keine Rolle (es wird ausgelost) – alphabetisch anzeigen
    list.sort((x, y) => (nameOf(x) || '').localeCompare(nameOf(y) || '', 'de', { sensitivity: 'base' }));
    renderGroupLegs();
    listEl.replaceChildren(...list.map((e, i) => h('li', h('div.seed-row',
      h('span', nameOf(e)),
      h('span.row', { style: 'gap:.2rem;flex-wrap:nowrap' },
        h('button.small.danger.icon', { type: 'button', title: `${nameOf(e)} entfernen`, 'aria-label': `${nameOf(e)} entfernen`, onclick: () => { list.splice(i, 1); refresh(); renderPicker(); save(); } }, '×'))))));
    counter.textContent = `${list.length} Teilnehmer`;
  };

  const picker = h('div');
  const usedPlayers = () => new Set(list.flatMap((e) => [e.player1_id, e.player2_id]).filter(Boolean));
  function renderPicker() {
    if (c.mode === 'team') {
      const used = new Set(list.map((e) => e.team_id));
      picker.replaceChildren(teams.length ? h('div.pick', teams.map((t) => h('label',
        h('input', { type: 'checkbox', checked: used.has(t.id), onchange: (e) => { if (e.target.checked) list.push({ team_id: t.id }); else list = list.filter((x) => x.team_id !== t.id); refresh(); save(); } }),
        `${t.name} (${t.players.length})`)))
        : h('p.muted', 'Bitte zuerst ', h('a', { href: '#/teams' }, 'Mannschaften anlegen'), '.'));
    } else if (c.mode === 'double') {
      const used = usedPlayers();
      const free = players.filter((p) => !used.has(p.id));
      const s1 = h('select', { 'aria-label': 'Spieler 1' }, h('option', { value: '' }, 'Spieler 1…'), free.map((p) => h('option', { value: p.id }, p.name)));
      const s2 = h('select', { 'aria-label': 'Spieler 2' }, h('option', { value: '' }, 'Spieler 2…'), free.map((p) => h('option', { value: p.id }, p.name)));
      picker.replaceChildren(h('div.row', { style: 'gap:.5rem;flex-wrap:nowrap' }, s1, s2,
        h('button.primary', {
          type: 'button',
          onclick: () => {
            if (!s1.value || !s2.value || s1.value === s2.value) return toast('Bitte zwei verschiedene Spieler wählen.');
            list.push({ player1_id: Number(s1.value), player2_id: Number(s2.value) }); refresh(); renderPicker(); save();
          },
        }, '+ Paar')),
      h('p.muted', { style: 'font-size:.85rem' }, `${free.length} Spieler noch ohne Partner.`));
    } else {
      const used = usedPlayers();
      picker.replaceChildren(players.length ? h('div.pick', players.map((p) => h('label',
        h('input', { type: 'checkbox', checked: used.has(p.id), onchange: (e) => { if (e.target.checked) list.push({ player1_id: p.id }); else list = list.filter((x) => x.player1_id !== p.id); refresh(); save(); } }),
        p.name)))
        : h('p.muted', 'Bitte zuerst ', h('a', { href: '#/players' }, 'Spieler anlegen'), '.'));
    }
  }
  refresh();
  renderPicker();

  const hint = c.format === 'groups_ko'
    ? `${c.groups_count} Gruppen, die besten ${c.qualifiers} je Gruppe kommen weiter. Die Gruppen werden beim Start ausgelost.`
    : c.format === 'ko' ? 'Die Paarungen (und ggf. Freilose) werden beim Start ausgelost.' : 'Jeder spielt gegen jeden; die Reihenfolge der Spiele wird beim Start ausgelost.';
  return h('div.grid', { style: 'grid-template-columns:minmax(0,3fr) minmax(0,2fr)' },
    h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, c.mode === 'team' ? 'Mannschaften wählen' : c.mode === 'double' ? 'Doppelpaare bilden' : 'Spieler wählen'), counter),
      h('div', { style: 'margin-top:.8rem' }, picker),
    ),
    h('div.card',
      h('h2', 'Teilnehmer'),
      h('p.muted', { style: 'font-size:.85rem' }, hint),
      listEl,
      c.format === 'groups_ko' && h('div', h('hr', { style: 'border:0;border-top:1px solid var(--line);margin:1rem 0' }),
        h('h3', { style: 'margin-bottom:.4rem' }, 'Legs in der Gruppenphase'), groupLegsBox),
      h('button.primary', {
        style: 'width:100%;margin-top:.8rem',
        onclick: (ev) => whileBusy(ev.currentTarget, async () => {
          try {
            await saving;
            await api('POST', `/api/competitions/${c.id}/start`, { shuffle: true, group_legs: c.format === 'groups_ko' ? groupLegs : undefined });
            toast('Spielplan erstellt', true);
            render();
          } catch (e) { toast(e.message); }
        }),
      }, 'Auslosen & Spielplan erstellen'),
    ),
  );
}

// ---------- Darstellung von Begegnungen ----------
function fixtureRow(f, { c, boards }) {
  const isTeam = c.mode === 'team';
  const w1 = f.winner_entrant_id && f.winner_entrant_id === f.entrant1_id;
  const w2 = f.winner_entrant_id && f.winner_entrant_id === f.entrant2_id;
  const show = f.status === 'live' || f.status === 'finished';
  const g = !isTeam ? f.games[0] : null;
  const canPlay = g && (g.status === 'pending' || g.status === 'live');
  const label = (n) => f[`name${n}`] || (f.status === 'bye' && f[`src${n}`] === 'BYE' ? 'Freilos' : f[`placeholder${n}`] || 'offen');
  // Einheitliche Karte (Nutzerwunsch „unübersichtlich“): Kopfzeile Status, Board, Schreiber; Mitte die Paarung;
  // Fußzeile Hinweis + Knöpfe. Jede Zeile hat eine feste Höhe, damit alle Karten gleich aussehen.
  const note = (g && g.manual_legs1 != null && (g.walkover ? 'Kampflos (Rückzug)' : 'Von Hand eingetragen'))
    || (isTeam && f.games.some((x) => x.walkover) && 'Kampflos (Rückzug)')
    || (isTeam && show && `Legs ${f.legs1}:${f.legs2}`) || '';
  return h('div.fx',
    h('div.fx-head', statusBadge(f.status),
      isTeam && f.games.length > 0 && h('span', `${f.games.filter((x) => x.status === 'finished').length}/${f.games.length} Spiele`),
      g && g.status !== 'finished' && boardSelect(g, boards),
      g && g.status === 'finished' && g.board_name && h('span', g.board_name)),
    g && g.marker_name && g.status !== 'finished' && h('div.fx-marker', { title: `Schreiber: ${g.marker_name}` }, 'Schreiber: ', h('b', g.marker_name)),
    // Anzeigetafel: je Spieler eine Zeile (Name, Average, Legs) – lange Namen haben die ganze Breite
    h('div.fx-board', [1, 2].flatMap((n) => {
      const won = n === 1 ? w1 : w2;
      const cls = won ? '.win' : f[`name${n}`] ? '' : '.tbd';
      return [
        h('span.fx-name' + cls, { title: label(n) }, label(n)),
        h('span.fx-avg', show ? `Ø ${avgOf(f[`points${n}`], f[`darts${n}`])}` : ''),
        h('span.fx-score' + (won ? '.win' : ''), show ? f[`score${n}`] : ''),
      ];
    })),
    (() => {
      // Fußzeile nur, wenn es etwas zu zeigen gibt (beendete Spiele ohne Hinweis brauchen keine)
      const items = [
        canPlay && h('a.fx-link', { href: `/scorer#game=${g.id}`, target: '_blank' }, g.status === 'live' ? 'Im Scorer öffnen' : 'Im Scorer starten'),
        g && resultButton(g),
        isTeam && f.games.length > 0 && h('button.small', { onclick: () => fixtureDialog(f.id, c.id) }, 'Spielbericht / Aufstellung'),
      ].filter(Boolean);
      return note || items.length ? h('div.fx-foot', h('span.fx-note', note), items) : '';
    })(),
  );
}

/** Knopf „Ergebnis eintragen“ (Admin), z. B. wenn ein Spieler weg muss. */
function resultButton(g, { style = '', after } = {}) {
  if (!g.fixture_id || !g.a1 || !g.b1) return '';
  const manual = g.manual_legs1 != null;
  if (g.status === 'finished' && !manual) return '';
  return h('button.small', { style, onclick: () => resultDialog(g, after) }, manual ? 'Ergebnis ändern' : 'Ergebnis eintragen');
}

function resultDialog(g, after) {
  const manual = g.manual_legs1 != null;
  const need = g.legs_to_win;
  const live = g.status === 'live';
  const legs = [manual ? g.manual_legs1 : live ? g.legs1 : '', manual ? g.manual_legs2 : live ? g.legs2 : ''];
  const inputs = [0, 1].map((i) => h('input', { type: 'number', min: 0, max: need, inputmode: 'numeric', 'aria-label': `Legs ${g.names[i]}`, value: legs[i], style: 'width:5rem;text-align:center;font-size:1.4rem;font-weight:800' }));
  const done = () => { closeDialog(); if (after) after(); else render(); };
  const save = async () => {
    try {
      await api('PUT', `/api/games/${g.id}/result`, { legs1: inputs[0].value, legs2: inputs[1].value });
      toast('Ergebnis eingetragen', true);
      done();
    } catch (e) { toast(e.message); }
  };
  const remove = async () => {
    if (!confirm('Eingetragenes Ergebnis wirklich löschen? Das Spiel gilt dann wieder als offen bzw. läuft mit den geworfenen Aufnahmen weiter.')) return;
    try { await api('DELETE', `/api/games/${g.id}/result`); toast('Ergebnis gelöscht', true); done(); } catch (e) { toast(e.message); }
  };
  openDialog(h('div.stack', { 'data-guard': '' },
    h('h2', { style: 'margin:0' }, manual ? 'Ergebnis ändern' : 'Ergebnis eintragen'),
    h('p.muted', { style: 'margin:0' }, `Für Spiele, die nicht zu Ende gespielt werden (z. B. ein Spieler muss weg). `
      + (g.draw_ok ? `Best of 2: ${need}:0, 0:${need} oder ${need - 1}:${need - 1} (Unentschieden).` : `Best of ${2 * need - 1}: der Sieger hat ${need} Leg${need > 1 ? 's' : ''}.`)
      + (live ? ` Aktueller Stand: ${g.legs1}:${g.legs2}.` : '') + ' Bereits geworfene Aufnahmen bleiben für die Statistik erhalten.'),
    h('div.row', { style: 'justify-content:center;align-items:center;gap:1rem;flex-wrap:nowrap' },
      h('div', { style: 'text-align:right;font-weight:700;flex:1' }, g.names[0]), inputs[0], h('b', ':'), inputs[1],
      h('div', { style: 'font-weight:700;flex:1' }, g.names[1])),
    h('div.row', { style: 'justify-content:center;gap:.5rem;flex-wrap:wrap' },
      [0, 1].map((side) => h('button.small', { type: 'button', onclick: () => {
        // Sieger bekommt die nötigen Legs, der andere behält seine bisher gewonnenen
        inputs[side].value = need;
        inputs[1 - side].value = live && !g.draw_ok ? (side ? g.legs1 : g.legs2) : 0; // Best of 2: Sieg nur 2:0
      } }, `${g.names[side]} gewinnt`)),
      g.draw_ok && h('button.small', { type: 'button', onclick: () => { inputs[0].value = inputs[1].value = need - 1; } }, 'Unentschieden')),
    h('div.row.spread', { style: 'margin-top:.5rem' },
      manual ? h('button.danger', { type: 'button', onclick: remove }, 'Ergebnis löschen') : h('span'),
      h('div.row', { style: 'gap:.5rem' },
        h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
        h('button.primary', { type: 'button', onclick: (e) => whileBusy(e.currentTarget, save) }, 'Speichern'))),
  ));
}

const avgOf = (points, darts) => (darts ? ((points / darts) * 3).toFixed(1) : '–'); // Average mit Punkt

function bracket(fixtures, rounds, ctx) {
  const cols = [];
  for (let r = 1; r <= rounds; r++) {
    cols.push(h('div.round',
      h('h3', roundName(r, rounds)),
      fixtures.filter((f) => f.round === r && !f.is_third).map((f) => fixtureRow(f, ctx)),
      // Spiel um Platz 3 unter dem Finale
      r === rounds && fixtures.filter((f) => f.is_third).map((f) => [h('h3', { style: 'margin-top:1rem' }, 'Spiel um Platz 3'), fixtureRow(f, ctx)])));
  }
  return h('div.bracket', cols);
}

function rounds(fixtures, word, ctx) {
  const byRound = new Map();
  for (const f of fixtures) {
    if (!byRound.has(f.round)) byRound.set(f.round, []);
    byRound.get(f.round).push(f);
  }
  return h('div.grid', [...byRound].map(([r, fs]) => h('div',
    h('h3', `${word} ${r}`),
    h('div.matches', fs.map((f) => fixtureRow(f, ctx))))));
}

function standingsTable(rows, c, qualifiers = 0) {
  const team = c.mode === 'team';
  const draws = team || rows.some((r) => r.drawn); // Spalte U auch bei Best of 2
  return h('div.table-wrap', h('table.standings',
    h('thead', h('tr', h('th', '#'), h('th', team ? 'Mannschaft' : c.mode === 'double' ? 'Paar' : 'Spieler'), h('th.r', 'Sp'), h('th.r.col-wide', 'S'),
      draws && h('th.r.col-wide', 'U'), h('th.r.col-wide', 'N'), team && h('th.r.col-wide', 'Spiele'), h('th.r.col-wide', 'Legs'), h('th.r', '+/-'), h('th.r', 'Ø'), h('th.r', 'Pkt'))),
    h('tbody', rows.map((r, i) => h('tr' + (r.withdrawn ? '.out' : qualifiers && i < qualifiers ? '.qual' : ''),
      h('td.num', i + 1), h('td', h('strong', r.name), r.withdrawn && h('span.out-tag', 'zurückgezogen'), r.byH2h && h('span.muted', ' (dV)'),
        h('div.cell-sub', [`${r.won} S`, draws && `${r.drawn} U`, `${r.lost} N`, team && `Spiele ${r.scoreFor}:${r.scoreAgainst}`, `Legs ${r.legsFor}:${r.legsAgainst}`].filter(Boolean).join(', '))),
      h('td.r.num', r.played), h('td.r.num.col-wide', r.won),
      draws && h('td.r.num.col-wide', r.drawn), h('td.r.num.col-wide', r.lost), team && h('td.r.num.col-wide', `${r.scoreFor}:${r.scoreAgainst}`),
      h('td.r.num.col-wide', `${r.legsFor}:${r.legsAgainst}`), h('td.r.num', (r.legDiff > 0 ? '+' : '') + r.legDiff),
      h('td.r.num', fmtAvg(r.average)), h('td.r.num', h('strong', r.points)),
    ))),
  ), rows.some((r) => r.byH2h) && h('p.muted.small-note', 'dV: Bei Punkt- und Leg-Gleichstand entscheidet der direkte Vergleich, danach der Average.'));
}

/** Rückzug: Spieler (Paar, Mannschaft) verlässt das Turnier – offene Spiele gewinnt der Gegner kampflos. */
function withdrawDialog(c) {
  const what = c.mode === 'team' ? 'Mannschaft' : c.mode === 'double' ? 'Paar' : 'Spieler';
  const act = async (e, out) => {
    if (out && !confirm(`${e.name} zieht zurück?\n\nAlle offenen Spiele gewinnt der Gegner kampflos, auch spätere K.-o.-Spiele. `
      + 'Bereits gespielte Ergebnisse bleiben. Als Schreiber wird jemand anderes eingeteilt.')) return;
    try {
      await api(out ? 'POST' : 'DELETE', `/api/competitions/${c.id}/entrants/${e.id}/withdraw`);
      toast(out ? `${e.name} hat zurückgezogen` : `Rückzug von ${e.name} aufgehoben`, true);
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  const list = [...c.entrants].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  openDialog(h('div.stack',
    h('h2', { style: 'margin:0' }, `${what} zieht zurück`),
    h('p.muted', { style: 'margin:0' }, `Zum Beispiel, wenn jemand früher nach Hause muss. Alle noch offenen Spiele gewinnt der Gegner kampflos, `
      + 'ein laufendes Spiel mit dem bisherigen Stand. In der Tabelle steht der Zurückgezogene hinten. Versehentlich gedrückt? Rückzug aufheben geht, '
      + 'solange die Folgespiele noch nicht begonnen haben.'),
    h('div.withdraw-list', list.map((e) => h('div.row.spread',
      h('span', h('strong', e.name), e.withdrawn ? h('span.muted', ' zurückgezogen') : ''),
      e.withdrawn
        ? h('button.small', { type: 'button', onclick: () => act(e, false) }, 'Rückzug aufheben')
        : h('button.small.danger', { type: 'button', onclick: () => act(e, true) }, 'Zieht zurück')))),
  ));
}
