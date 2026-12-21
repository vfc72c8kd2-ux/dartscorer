'use strict';
/* Fachlogik: Spieler, Mannschaften, Boards, Wettbewerbe, Begegnungen, Spiele, Aufnahmen. */
const { tx } = require('./db');
const { computeState, buildVisit, userError } = require('../shared/game');
const S = require('./schedule');
const Darts = require('../shared/darts');

const STAGE_ORDER = { league: 0, group: 0, ko: 1, consolation: 2 };

function createService(db, emitter) {
  // Events erst nach Abschluss der Transaktion ausliefern
  const events = { emit: (...args) => setImmediate(() => emitter.emit(...args)) };
  const q = (sql) => db.prepare(sql);
  const err = (msg, status) => { const e = new Error(msg); e.status = status; return e; };
  const notFound = (what) => err(`${what} nicht gefunden.`, 404);
  const conflict = (msg) => err(msg, 409);
  // Einstellung „Best of 2 Legs“ (Unentschieden möglich) in competitions.legs_to_win und group_legs
  const BO2 = 0;
  const intIn = (v, min, max, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; };
  const bool = (v) => !(v === false || v === 0 || v === '0' || v === 'false' || v == null || v === '');
  const startScore = (v) => ([301, 501, 701].includes(Number(v)) ? Number(v) : 501);

  // =====================================================================
  // Spieler
  // =====================================================================
  function listPlayers() {
    return q(`SELECT p.*,
        (SELECT COUNT(*) FROM games g WHERE g.status='finished' AND p.id IN (g.a1,g.a2,g.b1,g.b2)) AS played,
        (SELECT COUNT(*) FROM games g WHERE g.status='finished' AND
           ((g.winner_side=0 AND p.id IN (g.a1,g.a2)) OR (g.winner_side=1 AND p.id IN (g.b1,g.b2)))) AS won,
        (SELECT COALESCE(SUM(CASE WHEN g.a1=p.id THEN g.points1 ELSE g.points2 END),0) FROM games g
           WHERE g.kind='single' AND g.status IN ('live','finished') AND p.id IN (g.a1,g.b1)) AS pts,
        (SELECT COALESCE(SUM(CASE WHEN g.a1=p.id THEN g.darts1 ELSE g.darts2 END),0) FROM games g
           WHERE g.kind='single' AND g.status IN ('live','finished') AND p.id IN (g.a1,g.b1)) AS darts,
        (SELECT GROUP_CONCAT(t.name, ', ') FROM team_players tp JOIN teams t ON t.id=tp.team_id WHERE tp.player_id=p.id) AS teams
      FROM players p ORDER BY p.name COLLATE NOCASE`).all()
      .map(({ pts, darts, ...p }) => ({ ...p, average: darts ? Math.round((pts / darts) * 300) / 100 : 0 }));
  }

  function getPlayer(id) {
    const p = q('SELECT * FROM players WHERE id=?').get(id);
    if (!p) throw notFound('Spieler');
    return p;
  }

  function savePlayer(data, id) {
    const name = String(data.name || '').trim();
    if (!name) throw userError('Name ist erforderlich.');
    const nickname = String(data.nickname || '').trim() || null;
    const club = String(data.club || '').trim() || null;
    if (id) {
      getPlayer(id);
      q('UPDATE players SET name=?, nickname=?, club=? WHERE id=?').run(name, nickname, club, id);
    } else {
      id = Number(q('INSERT INTO players (name, nickname, club) VALUES (?,?,?)').run(name, nickname, club).lastInsertRowid);
    }
    events.emit('players');
    return getPlayer(id);
  }

  function deletePlayer(id) {
    const inGames = q('SELECT COUNT(*) AS n FROM games WHERE ? IN (a1,a2,b1,b2)').get(id).n;
    const inComps = q('SELECT COUNT(*) AS n FROM entrants WHERE ? IN (player1_id, player2_id)').get(id).n;
    if (inGames || inComps) throw userError('Spieler ist in Spielen oder Wettbewerben eingetragen und kann nicht gelöscht werden.');
    q('DELETE FROM players WHERE id=?').run(id);
    events.emit('players');
  }

  // =====================================================================
  // Mannschaften
  // =====================================================================
  function listTeams() {
    const teams = q('SELECT * FROM teams ORDER BY name COLLATE NOCASE').all();
    const members = q(`SELECT tp.team_id, p.id, p.name FROM team_players tp JOIN players p ON p.id=tp.player_id ORDER BY p.name COLLATE NOCASE`).all();
    return teams.map((t) => ({ ...t, players: members.filter((m) => m.team_id === t.id).map(({ id, name }) => ({ id, name })) }));
  }

  function getTeam(id) {
    const t = listTeams().find((x) => x.id === id);
    if (!t) throw notFound('Mannschaft');
    return t;
  }

  function saveTeam(data, id) {
    const name = String(data.name || '').trim();
    if (!name) throw userError('Name ist erforderlich.');
    const short = String(data.short_name || '').trim() || null;
    tx(db, () => {
      if (id) {
        getTeam(id);
        q('UPDATE teams SET name=?, short_name=? WHERE id=?').run(name, short, id);
      } else {
        id = Number(q('INSERT INTO teams (name, short_name) VALUES (?,?)').run(name, short).lastInsertRowid);
      }
      if (Array.isArray(data.playerIds)) {
        q('DELETE FROM team_players WHERE team_id=?').run(id);
        const ins = q('INSERT INTO team_players (team_id, player_id) VALUES (?,?)');
        for (const pid of new Set(data.playerIds.map(Number))) { getPlayer(pid); ins.run(id, pid); }
      }
    });
    events.emit('teams');
    return getTeam(id);
  }

  function deleteTeam(id) {
    if (q('SELECT COUNT(*) AS n FROM entrants WHERE team_id=?').get(id).n) throw userError('Mannschaft ist in einem Wettbewerb eingetragen.');
    q('DELETE FROM teams WHERE id=?').run(id);
    events.emit('teams');
  }

  // =====================================================================
  // Boards
  // =====================================================================
  function listBoards() {
    const boards = q('SELECT * FROM boards ORDER BY sort, name COLLATE NOCASE, id').all();
    const games = gameRows(`WHERE g.board_id IS NOT NULL AND g.status IN ('waiting','pending','live') ORDER BY g.status='live' DESC, g.id`);
    const list = boards.map((b) => ({
      ...b,
      live: games.find((g) => g.board_id === b.id && g.status === 'live') || null,
      queue: games.filter((g) => g.board_id === b.id && g.status !== 'live'),
    }));
    // Nächste Begegnung je Board – dieselbe, die das Tablet groß anzeigt und die Live-Ansicht zeigt
    const next = boardNext(list);
    for (const b of list) b.next_game_id = next.get(b.id)?.id ?? null;
    return list;
  }

  /**
   * Vorschlag „nächstes Spiel“ je Board:
   *  - dem Board zugewiesenes Spiel (Warteschlange) zuerst
   *  - sonst bekommen die freien Boards der Reihe nach verschiedene freie Spiele (Reihenfolge wie
   *    listGames, also Gruppen gleichmäßig), deren Spieler gerade nicht spielen oder schreiben und die
   *    sich keine Spieler mit den Vorschlägen für andere Boards teilen
   *  - Schreiber blockieren kein Board: Alle Boards werden genutzt (Wunsch, z. B. 6 Spieler auf 3 Boards).
   *    Die Schreiber werden danach passend eingeteilt (replanBusyMarkers); ist niemand frei, hat das
   *    Spiel keinen Schreiber und die Spieler schreiben selbst. Die Auswahl hängt bewusst nicht von den
   *    Schreibern ab, sonst würde das Einteilen der Schreiber die Vorschläge wieder verändern.
   *  - Ein Vorschlag bleibt stehen, solange er noch passt (Testabend: Startete ein Tablet sein Spiel,
   *    sprangen die Vorschläge der anderen Boards um, weil sich die Gruppenlast änderte – verwirrend).
   * Liefert Map boardId → Spiel (mit Namen, Schreiber …).
   */
  const shownNext = new Map(); // boardId → zuletzt vorgeschlagene Spiel-ID
  function forgetShownNext(competitionId) {
    for (const [bid, gid] of shownNext) {
      if (q('SELECT f.competition_id AS c FROM games g JOIN fixtures f ON f.id=g.fixture_id WHERE g.id=?').get(gid)?.c === competitionId) shownNext.delete(bid);
    }
  }
  function boardNext(boards = listBoardsRaw()) {
    const games = listGames({ status: 'live,pending,waiting' });
    // Beschäftigt: wer gerade spielt oder schreibt
    const busy = new Set(games.filter((g) => g.status === 'live').flatMap((g) => [...g.sides.flat().map((p) => p.id), g.marker_id].filter(Boolean)));
    const players = (g) => g.sides.flat().map((p) => p.id);
    const free = games.filter((g) => !g.board_id && g.status !== 'live' && !players(g).some((p) => busy.has(p)));
    // Gruppenlast wird nach jedem Vorschlag fortgeschrieben, damit mehrere freie Boards verschiedene Gruppen bekommen
    const load = groupLoad();
    const cmp = groupComparator(load);
    const index = new Map(free.map((g, i) => [g.id, i]));
    const taken = new Set();
    const out = new Map();
    // Belegt: Spieler aller Vorschläge (Schreiber nicht – die richten sich nach den Vorschlägen)
    const occupy = (g) => { players(g).forEach((p) => taken.add(p)); taken.add('g' + g.id); };
    // Mannschaftsspiele (Liga): Board 1 und 2 im Wechsel – ungerade Spiele aufs erste, gerade aufs zweite Board.
    // Je Board immer das nächste Spiel der Reihe nach (ist dessen Spieler noch beschäftigt, wartet das Board).
    // Boards je Wettbewerb (Einstellung „Boards“; nicht mehr vorhandene ignorieren, keine übrig = alle)
    const allowed = new Map();
    for (const c of q(`SELECT id, boards FROM competitions WHERE status='running'`).all()) {
      const ids = parseBoards(c.boards)?.filter((x) => boards.some((b) => b.id === x));
      if (ids?.length) allowed.set(c.id, new Set(ids));
    }
    const boardsOf = (compId) => (allowed.has(compId) ? boards.filter((b) => allowed.get(compId).has(b.id)) : boards);
    const onBoard = (g, b) => !g.competition_id || !allowed.has(g.competition_id) || allowed.get(g.competition_id).has(b.id);
    const teamBoardOf = (g) => { const tb = boardsOf(g.competition_id).slice(0, 2); return tb[(g.game_no - 1) % tb.length]?.id; };
    const teamNext = new Set();
    {
      const first = new Map();
      for (const g of games) {
        if (!g.is_team || g.board_id || g.status === 'live') continue;
        const key = `${g.fixture_id}:${teamBoardOf(g)}`;
        if (!first.has(key) || g.game_no < first.get(key).game_no) first.set(key, g);
      }
      for (const g of first.values()) teamNext.add(g.id);
    }
    // Je Mannschaftsbegegnung höchstens so viele Spiele gleichzeitig (laufend + als nächstes angezeigt) wie die Liga Boards hat
    // (Testabend: liefen Spiel 1 und 2 ohne Board bzw. an anderen Boards, standen am Fernseher schon Spiel 3 und 4 an)
    const fxActive = new Map();
    for (const g of games) if (g.is_team && g.status === 'live') fxActive.set(g.fixture_id, (fxActive.get(g.fixture_id) || 0) + 1);
    const teamCap = (g) => Math.max(1, Math.min(2, boardsOf(g.competition_id).length));
    const fxRoom = (g) => (fxActive.get(g.fixture_id) || 0) < teamCap(g);
    const fitsBoard = (g, b) => onBoard(g, b) && (!g.is_team || (teamNext.has(g.id) && teamBoardOf(g) === b.id && fxRoom(g)));
    // Gewähltes Spiel belegt seine Spieler und zählt für die Gruppenlast wie ein laufendes Spiel
    const choose = (b, g) => {
      out.set(b.id, g);
      if (g.is_team && g.status !== 'live') fxActive.set(g.fixture_id, (fxActive.get(g.fixture_id) || 0) + 1);
      const l = g.stage === 'group' && g.status !== 'live' && load.get(`${g.competition_id}:${g.group_no}`);
      if (l) { l.open -= g.legs_to_win; l.live += 1; }
      occupy(g);
    };
    for (const b of boards) {
      const queued = games.find((g) => g.board_id === b.id && g.status !== 'live');
      // Fest zugewiesene Ligaspiele erst zeigen, wenn die Begegnung Platz hat (Nutzer: Spiel 5/6 standen im Spielbericht
      // schon auf Board 1/2 und erschienen am Fernseher, während 3 und 4 noch liefen)
      // Wartet ein Ligaspiel hinter einem laufenden Spiel, belegt es noch keinen Platz (sonst blieb das andere Board leer:
      // Spiel 3 im Spielbericht schon auf Board 1, Spiel 1 läuft dort → Spiel 2 an Board 2 fehlte)
      const boardLive = games.some((g) => g.board_id === b.id && g.status === 'live');
      if (queued && (!queued.is_team || (!boardLive && fxRoom(queued)))) choose(b, queued);
    }
    const isFree = (b) => !out.has(b.id) && !games.some((g) => g.board_id === b.id && g.status === 'live');
    const validFor = (b) => free.filter((x) => fitsBoard(x, b) && !taken.has('g' + x.id) && !players(x).some((p) => taken.has(p)));
    // Bisherige Vorschläge behalten, solange sie noch möglich sind
    for (const b of boards) {
      if (!isFree(b) || !shownNext.has(b.id)) continue;
      const prev = validFor(b).find((x) => x.id === shownNext.get(b.id));
      if (prev) choose(b, prev);
    }
    for (const b of boards) {
      if (!isFree(b)) continue;
      const valid = validFor(b);
      if (!valid.length) continue;
      choose(b, valid.reduce((best, x) => ((cmp(x, best) || index.get(x.id) - index.get(best.id)) < 0 ? x : best)));
    }
    shownNext.clear();
    for (const [bid, g] of out) shownNext.set(bid, g.id);
    return out;
  }

  function listBoardsRaw() {
    return q('SELECT * FROM boards ORDER BY sort, name COLLATE NOCASE, id').all();
  }

  /**
   * Für die Live-Ansicht: je Board die nächste Begegnung (öffentliche Felder). Nur für freie Boards – läuft an einem Board
   * gerade ein Spiel, wird dort nichts angezeigt, auch kein zugewiesenes Spiel aus der Warteschlange (Nutzerwunsch:
   * „nur anzeigen, wenn die vorherigen auf den Boards fertig sind“). Die Warteschlange selbst bleibt (boardNext, Schreiber).
   */
  function liveNext() {
    const boards = listBoardsRaw();
    const next = boardNext(boards);
    const liveOn = new Set(q(`SELECT board_id FROM games WHERE status='live' AND board_id IS NOT NULL`).all().map((r) => r.board_id));
    return boards.filter((b) => next.has(b.id) && !liveOn.has(b.id)).map((b) => {
      const g = next.get(b.id);
      return {
        board_id: b.id, board_name: b.name, after: liveOn.has(b.id), game_id: g.id, names: g.names,
        marker_name: g.marker_name || null, competition_name: g.competition_name || null,
        label: g.label, is_team: g.is_team, team1_name: g.team1_name, team2_name: g.team2_name,
      };
    });
  }

  function saveBoard(data, id) {
    const name = String(data.name || '').trim();
    if (!name) throw userError('Name ist erforderlich.');
    const sort = intIn(data.sort, 0, 9999, 0);
    if (id) q('UPDATE boards SET name=?, sort=? WHERE id=?').run(name, sort, id);
    else id = Number(q('INSERT INTO boards (name, sort) VALUES (?,?)').run(name, sort).lastInsertRowid);
    replanBusyMarkers(0);
    events.emit('boards');
    return q('SELECT * FROM boards WHERE id=?').get(id);
  }

  function deleteBoard(id) {
    q('DELETE FROM boards WHERE id=?').run(id);
    replanBusyMarkers(0);
    events.emit('boards');
  }

  // =====================================================================
  // Wettbewerbe
  // =====================================================================
  function listCompetitions() {
    return q(`SELECT c.*,
        (SELECT COUNT(*) FROM entrants e WHERE e.competition_id=c.id) AS entrant_count,
        (SELECT COUNT(*) FROM fixtures f WHERE f.competition_id=c.id AND f.status<>'bye') AS fixture_count,
        (SELECT COUNT(*) FROM fixtures f WHERE f.competition_id=c.id AND f.status='finished') AS finished_count
      FROM competitions c ORDER BY c.created_at DESC, c.id DESC`).all();
  }

  function getComp(id) {
    const c = q('SELECT * FROM competitions WHERE id=?').get(id);
    if (!c) throw notFound('Wettbewerb');
    return c;
  }

  function entrantRows(compId) {
    return q(`SELECT e.*, p1.name AS p1_name, p2.name AS p2_name, t.name AS team_name
              FROM entrants e LEFT JOIN players p1 ON p1.id=e.player1_id LEFT JOIN players p2 ON p2.id=e.player2_id
              LEFT JOIN teams t ON t.id=e.team_id WHERE e.competition_id=? ORDER BY e.seed, e.id`).all(compId)
      .map((e) => ({ ...e, name: e.team_name || (e.p2_name ? `${e.p1_name} / ${e.p2_name}` : e.p1_name) }));
  }

  function fixtureRows(where, ...params) {
    return q(`SELECT f.* FROM fixtures f ${where}`).all(...params);
  }

  function getCompetition(id) {
    const c = getComp(id);
    const entrants = entrantRows(id);
    const names = new Map(entrants.map((e) => [e.id, e.name]));
    const games = gameRows('WHERE f.competition_id=? ORDER BY g.game_no', id);
    const raw = fixtureRows('WHERE f.competition_id=? ORDER BY f.stage, f.group_no, f.round, f.position', id);
    const byId = new Map(raw.map((f) => [f.id, f]));
    // Freilos-Plätze nach Gruppen: wenigste abgegebene Legs, dann Average („Freilos 1“, „Freilos 2“ …)
    const byeRank = new Map();
    for (const stage of ['ko', 'consolation']) {
      raw.filter((f) => f.stage === stage && f.round === 1 && [f.src1, f.src2].includes('BYE') && [f.src1, f.src2].some((s) => (s || '').startsWith('G:')))
        .sort((a, b) => a.position - b.position)
        .forEach((f, i) => byeRank.set(f.id, `Freilos ${i + 1} (Gruppensieger)`));
    }
    // Gruppensieger-Plätze ohne Freilos: welcher Sieger hier spielt, entscheidet sich erst am Ende der Gruppenphase
    const otherWinner = (f, src) => byeRank.size > 0 && f.round === 1 && /^G:\d+:1$/.test(src || '') && !byeRank.has(f.id)
      && raw.some((x) => x.stage === f.stage && byeRank.has(x.id));
    const fixtures = raw.map((f) => ({
      ...f,
      name1: names.get(f.entrant1_id) || null,
      name2: names.get(f.entrant2_id) || null,
      placeholder1: byeRank.has(f.id) && f.src2 === 'BYE' ? byeRank.get(f.id) : otherWinner(f, f.src1) ? 'Weiterer Gruppensieger' : placeholder(f.src1, byId),
      placeholder2: byeRank.has(f.id) && f.src1 === 'BYE' ? byeRank.get(f.id) : otherWinner(f, f.src2) ? 'Weiterer Gruppensieger' : placeholder(f.src2, byId),
      is_third: isThird(f),
      games: games.filter((g) => g.fixture_id === f.id),
      lineups: c.mode === 'team' ? fixtureLineups(f.id) : undefined,
      squads: c.mode === 'team' ? [squadOf(f.id, 0), squadOf(f.id, 1)] : undefined,
    }));
    const result = { ...c, group_legs: parseGroupLegs(c.group_legs), boards: parseBoards(c.boards), entrants, fixtures, rounds: roundsByStage(id), half_plan: c.mode === 'team' ? halfPlan(c.game_schema) : null };
    if (c.format === 'roundrobin') result.standings = S.standings(entrants, fixtures.filter((f) => f.stage === 'league'));
    if (c.format === 'groups_ko') result.groups = groupTables(c, entrants, fixtures);
    return result;
  }

  /** Beschriftung für noch offene Plätze: „Sieger VF 2“, „1. Gruppe A“ … */
  function placeholder(src, byId) {
    if (!src) return null;
    if (src === 'BYE') return 'Freilos';
    const [t, a, b] = src.split(':');
    if (t === 'G') return `${b}. Gruppe ${groupLetter(Number(a))}`;
    const f = byId.get(Number(a));
    if (f && t === 'L' && f.stage === 'ko') return `Verlierer Halbfinale ${f.position + 1}`;
    const label = f ? `${f.stage === 'consolation' ? 'Trost ' : ''}R${f.round}/${f.position + 1}` : a;
    return `${t === 'W' ? 'Sieger' : 'Verlierer'} ${label}`;
  }

  function groupTables(c, entrants, fixtures) {
    const groups = [];
    for (let g = 1; g <= c.groups_count; g++) {
      const members = entrants.filter((e) => e.group_no === g);
      if (!members.length && c.status === 'draft') continue;
      const fx = fixtures.filter((f) => f.stage === 'group' && f.group_no === g);
      groups.push({ group_no: g, name: `Gruppe ${groupLetter(g)}`, standings: S.standings(members, fx), complete: fx.length > 0 && fx.every((f) => f.status === 'finished') });
    }
    return groups;
  }

  function roundsByStage(compId) {
    const out = {};
    for (const r of q('SELECT stage, MAX(round) AS n FROM fixtures WHERE competition_id=? GROUP BY stage').all(compId)) out[r.stage] = r.n;
    return out;
  }

  /** Board-Auswahl eines Wettbewerbs: null = alle Boards, sonst JSON-Liste vorhandener Board-IDs. */
  function cleanBoards(v) {
    if (v == null || v === '') return null;
    const list = (Array.isArray(v) ? v : String(v).split(',')).map(Number).filter(Boolean);
    const all = listBoardsRaw().map((b) => b.id);
    const ids = [...new Set(list)].filter((x) => all.includes(x));
    if (!ids.length) throw userError('Bitte mindestens ein Board auswählen.');
    return ids.length === all.length ? null : JSON.stringify(ids);
  }
  function parseBoards(v) {
    try { const a = JSON.parse(v); return Array.isArray(a) && a.length ? a : null; } catch { return null; }
  }

  function saveCompetition(data, id) {
    const name = String(data.name || '').trim();
    if (!name) throw userError('Name ist erforderlich.');
    const kind = data.kind === 'league' ? 'league' : 'tournament';
    const mode = ['single', 'double', 'team'].includes(data.mode) ? data.mode : 'single';
    let format = ['ko', 'roundrobin', 'groups_ko'].includes(data.format) ? data.format : 'ko';
    if (kind === 'league') format = 'roundrobin';
    // 0 = Best of 2 Legs (Unentschieden möglich) – nur Turniere mit Einzel/Doppel in Gruppenphase bzw. Jeder gegen jeden
    let legs = intIn(data.legs_to_win, BO2, 21, 3);
    if (legs === BO2 && (kind === 'league' || mode === 'team' || format === 'ko')) {
      throw userError('Best of 2 Legs (mit Unentschieden) gibt es nur für Gruppenphase und Jeder gegen jeden im Turnier, nicht im K.-o., in Ligen oder bei Mannschaften.');
    }
    const schema = String(data.game_schema || 'EEEEDDEEEE').toUpperCase().replace(/[^ED]/g, '');
    if (mode === 'team' && (schema.length < 1 || schema.length > 30)) throw userError('Spielplan der Begegnung: 1–30 Spiele aus E (Einzel) und D (Doppel).');
    const vals = {
      name, kind, mode, format,
      double_round: bool(data.double_round) ? 1 : 0,
      groups_count: intIn(data.groups_count, 1, 32, 2),
      qualifiers: intIn(data.qualifiers, 1, 16, 2),
      consolation: format !== 'roundrobin' && bool(data.consolation) ? 1 : 0,
      third_place: format !== 'roundrobin' && bool(data.third_place) ? 1 : 0,
      start_score: startScore(data.start_score),
      legs_to_win: legs,
      ko_legs_to_win: intIn(data.ko_legs_to_win, 1, 21, legs || 2),
      ko_late_from: data.ko_late_from === '' || data.ko_late_from == null ? null : intIn(data.ko_late_from, 0, 5, null),
      ko_late_legs: data.ko_late_from === '' || data.ko_late_from == null ? null : intIn(data.ko_late_legs, 1, 21, null),
      bull_after: bullAfter(data.bull_after),
      double_out: data.double_out === undefined ? 1 : bool(data.double_out) ? 1 : 0,
      game_schema: schema || 'EEEEDDEEEE',
      date: data.date || null,
      location: String(data.location || '').trim() || null,
      boards: cleanBoards(data.boards),
    };
    if (id) {
      const c = getComp(id);
      if (c.status !== 'draft') {
        // Name, Datum, Ort und Boards bleiben auch nach dem Start änderbar (z. B. ein Board fällt aus)
        q('UPDATE competitions SET name=?, date=?, location=?, boards=? WHERE id=?').run(vals.name, vals.date, vals.location, vals.boards, id);
        replanBusyMarkers(0);
        events.emit('boards');
      } else {
        if (c.mode !== vals.mode) q('DELETE FROM entrants WHERE competition_id=?').run(id);
        const cols = Object.keys(vals);
        q(`UPDATE competitions SET ${cols.map((k) => `${k}=?`).join(', ')} WHERE id=?`).run(...cols.map((k) => vals[k]), id);
      }
    } else {
      const cols = Object.keys(vals);
      id = Number(q(`INSERT INTO competitions (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((k) => vals[k])).lastInsertRowid);
    }
    events.emit('competition', id);
    return getCompetition(id);
  }

  /**
   * Teilnehmer setzen (nur im Entwurf). Reihenfolge = Setzliste.
   * Einzel: [{ player1_id }], Doppel: [{ player1_id, player2_id }], Mannschaft: [{ team_id }]
   */
  function setEntrants(id, list) {
    const c = getComp(id);
    if (c.status !== 'draft') throw userError('Teilnehmer können nach dem Start nicht mehr geändert werden.');
    const used = new Set();
    const rows = (Array.isArray(list) ? list : []).map((e) => {
      if (c.mode === 'team') {
        const tid = Number(e.team_id);
        getTeam(tid);
        if (used.has('t' + tid)) throw userError('Mannschaft doppelt eingetragen.');
        used.add('t' + tid);
        return [null, null, tid];
      }
      const ids = c.mode === 'double' ? [Number(e.player1_id), Number(e.player2_id)] : [Number(e.player1_id)];
      for (const pid of ids) {
        const p = getPlayer(pid);
        if (used.has(pid)) throw userError(`${p.name} ist mehrfach eingetragen.`);
        used.add(pid);
      }
      return [ids[0], ids[1] ?? null, null];
    });
    tx(db, () => {
      q('DELETE FROM entrants WHERE competition_id=?').run(id);
      const ins = q('INSERT INTO entrants (competition_id, player1_id, player2_id, team_id, seed) VALUES (?,?,?,?,?)');
      rows.forEach((r, i) => ins.run(id, ...r, i + 1));
    });
    events.emit('competition', id);
    return getCompetition(id);
  }

  function deleteCompetition(id) {
    q('DELETE FROM competitions WHERE id=?').run(id);
    events.emit('competition', id);
  }

  function startCompetition(id, { shuffle = false, group_legs: groupLegs } = {}) {
    if (groupLegs && typeof groupLegs === 'object') {
      const clean = {};
      for (const [size, legs] of Object.entries(groupLegs)) {
        const sz = parseInt(size, 10);
        if (sz >= 2 && sz <= 64) clean[sz] = intIn(legs, BO2, 21, null);
      }
      const cc = getComp(id);
      if (Object.values(clean).includes(BO2) && (cc.kind === 'league' || cc.mode === 'team')) throw userError('Best of 2 Legs gibt es nicht für Ligen und Mannschaften.');
      q('UPDATE competitions SET group_legs=? WHERE id=? AND status=?').run(JSON.stringify(clean), id, 'draft');
    }
    const c = getComp(id);
    if (c.status !== 'draft') throw userError('Wettbewerb wurde bereits gestartet.');
    let ents = entrantRows(id);
    if (ents.length < 2) throw userError('Mindestens 2 Teilnehmer erforderlich.');
    if (shuffle) ents = shuffled(ents);
    const ids = ents.map((e) => e.id);
    if (c.mode === 'team' && c.format !== 'roundrobin' && c.game_schema.length % 2 === 0) {
      throw userError('Für K.-o.-Runden mit Mannschaften wird eine ungerade Anzahl Spiele pro Begegnung benötigt (kein Unentschieden).');
    }

    tx(db, () => {
      const upd = q('UPDATE entrants SET seed=?, group_no=? WHERE id=?');
      ids.forEach((eid, i) => upd.run(i + 1, null, eid));

      if (c.format === 'roundrobin') {
        for (const m of S.roundRobin(ids, !!c.double_round)) insertFixture(id, { stage: 'league', round: m.round, e1: m.a, e2: m.b });
      } else if (c.format === 'ko') {
        const r1 = createBracket(id, 'ko', ids);
        if (c.third_place && ids.length >= 4) createThirdPlace(id);
        if (c.consolation) {
          // Trostrunde: Verlierer der ersten Runde (nur echte Spiele, keine Freilose)
          const losers = r1.filter((f) => f.slots.every((s) => typeof s === 'number')).map((f) => `L:${f.id}`);
          if (losers.length >= 2) createBracket(id, 'consolation', losers);
        }
      } else {
        const G = c.groups_count;
        if (ids.length < G * 2) throw userError(`Für ${G} Gruppen werden mindestens ${G * 2} Teilnehmer benötigt.`);
        const groups = S.snakeGroups(ids, G);
        const minSize = Math.min(...groups.map((g) => g.length));
        if (c.qualifiers > minSize) throw userError(`Pro Gruppe können höchstens ${minSize} weiterkommen.`);
        if (G * c.qualifiers < 2) throw userError('Es müssen mindestens 2 Teilnehmer die K.-o.-Runde erreichen.');
        groups.forEach((members, gi) => {
          members.forEach((eid) => q('UPDATE entrants SET group_no=? WHERE id=?').run(gi + 1, eid));
          for (const m of S.roundRobin(members)) insertFixture(id, { stage: 'group', group_no: gi + 1, round: m.round, e1: m.a, e2: m.b });
        });
        const ko = [];
        for (let r = 1; r <= c.qualifiers; r++) for (let g = 1; g <= G; g++) ko.push(`G:${g}:${r}`);
        createBracket(id, 'ko', ko);
        if (c.third_place && ko.length >= 4) createThirdPlace(id);
        if (c.consolation) {
          // Trostrunde: alle, die in der Gruppenphase ausscheiden
          const rest = [];
          const maxSize = Math.max(...groups.map((g) => g.length));
          for (let r = c.qualifiers + 1; r <= maxSize; r++) for (let g = 1; g <= G; g++) if (groups[g - 1].length >= r) rest.push(`G:${g}:${r}`);
          if (rest.length >= 2) createBracket(id, 'consolation', rest);
        }
      }
      q(`UPDATE competitions SET status='running' WHERE id=?`).run(id);
      for (const f of fixtureRows('WHERE f.competition_id=? ORDER BY f.id', id)) refreshReadiness(f.id);
      // Erst jetzt stehen alle Spiele fest: Vorschläge aus dem halb angelegten Spielplan vergessen,
      // Schreiber der nächsten Spiele an den Boards noch einmal prüfen
      forgetShownNext(id);
      replanBusyMarkers(0);
    });
    events.emit('competition', id);
    return getCompetition(id);
  }

  function shuffled(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function insertFixture(compId, { stage, group_no = null, round, position = 0, e1 = null, e2 = null, src1 = null, src2 = null }) {
    return Number(q(`INSERT INTO fixtures (competition_id, stage, group_no, round, position, entrant1_id, entrant2_id, src1, src2)
                     VALUES (?,?,?,?,?,?,?,?,?)`).run(compId, stage, group_no, round, position, e1, e2, src1, src2).lastInsertRowid);
  }

  /** K.-o.-Baum. Slot: Zahl = Teilnehmer-ID, Text = Quelle ('L:..', 'G:..', 'BYE'). */
  function createBracket(compId, stage, slots) {
    const { rounds, pairs } = S.knockoutPairs(slots);
    const slotArgs = (s, n) => (typeof s === 'number' ? { [`e${n}`]: s } : { [`src${n}`]: s });
    let prev = pairs.map(([a, b], p) => ({
      id: insertFixture(compId, { stage, round: 1, position: p, ...slotArgs(a, 1), ...slotArgs(b, 2) }),
      slots: [a, b],
    }));
    const first = prev;
    for (let r = 2; r <= rounds; r++) {
      const cur = [];
      for (let p = 0; p < prev.length / 2; p++) {
        cur.push({ id: insertFixture(compId, { stage, round: r, position: p, src1: `W:${prev[2 * p].id}`, src2: `W:${prev[2 * p + 1].id}` }) });
      }
      prev = cur;
    }
    return first;
  }

  /**
   * Spiel um Platz 3: die beiden Verlierer der Halbfinals. Liegt in der Final-Runde der K.-o.-Phase
   * (gleiche Legs wie das Finale), erkennbar an den Quellen „L:“ (isThird).
   */
  function createThirdPlace(compId) {
    const last = q(`SELECT MAX(round) AS n FROM fixtures WHERE competition_id=? AND stage='ko'`).get(compId).n;
    const semis = q(`SELECT id FROM fixtures WHERE competition_id=? AND stage='ko' AND round=? ORDER BY position`).all(compId, last - 1);
    if (last < 2 || semis.length !== 2) return;
    insertFixture(compId, { stage: 'ko', round: last, position: 1, src1: `L:${semis[0].id}`, src2: `L:${semis[1].id}` });
  }

  // =====================================================================
  // Turnierablauf: Plätze füllen, Freilose, Weiterleitung, Rücknahme
  // =====================================================================
  const getFx = (id) => q('SELECT * FROM fixtures WHERE id=?').get(id);
  const gamesOf = (fxId) => q('SELECT * FROM games WHERE fixture_id=? ORDER BY game_no').all(fxId);

  /** Prüft, ob eine Begegnung spielbereit ist (beide Teilnehmer) oder ein Freilos hat. */
  function refreshReadiness(fxId) {
    const f = getFx(fxId);
    if (!f || ['live', 'finished'].includes(f.status)) return;
    const has1 = f.entrant1_id != null;
    const has2 = f.entrant2_id != null;
    if (has1 && has2) {
      if (f.status === 'waiting') {
        q(`UPDATE fixtures SET status='pending' WHERE id=?`).run(fxId);
        createGames(getFx(fxId));
        // Hat einer der beiden zurückgezogen, gewinnt der andere kampflos
        walkoverIfWithdrawn(fxId);
      }
    } else if ((has1 && f.src2 === 'BYE') || (has2 && f.src1 === 'BYE')) {
      if (f.status !== 'bye') {
        const w = has1 ? f.entrant1_id : f.entrant2_id;
        q(`UPDATE fixtures SET status='bye', winner_entrant_id=? WHERE id=?`).run(w, fxId);
        propagate(getFx(fxId));
      }
    }
  }

  function createGames(f) {
    const c = getComp(f.competition_id);
    const e1 = q('SELECT * FROM entrants WHERE id=?').get(f.entrant1_id);
    const e2 = q('SELECT * FROM entrants WHERE id=?').get(f.entrant2_id);
    let legs = f.stage === 'ko' || f.stage === 'consolation' ? c.ko_legs_to_win : c.legs_to_win;
    if ((f.stage === 'ko' || f.stage === 'consolation') && c.ko_late_from != null && c.ko_late_legs) {
      // z. B. ab Halbfinale Best of 5: Runden vor dem Finale zählen
      const last = q('SELECT MAX(round) AS n FROM fixtures WHERE competition_id=? AND stage=?').get(c.id, f.stage).n;
      if (last - f.round <= c.ko_late_from) legs = c.ko_late_legs;
    }
    if (f.stage === 'group') {
      // Legs je Gruppengröße (z. B. 3er-Gruppe Best of 5, 4er-Gruppe Best of 3)
      const size = q('SELECT COUNT(*) AS n FROM entrants WHERE competition_id=? AND group_no=?').get(c.id, f.group_no).n;
      const byGroup = parseGroupLegs(c.group_legs);
      if (byGroup[size] != null) legs = byGroup[size];
    }
    // Best of 2 Legs: zwei Legs zum Sieg, 1:1 = unentschieden (nie im K.-o.)
    const drawOk = legs === BO2 && f.stage !== 'ko' && f.stage !== 'consolation' ? 1 : 0;
    if (legs === BO2) legs = 2;
    const ins = q(`INSERT INTO games (fixture_id, game_no, kind, a1, a2, b1, b2, status, start_score, legs_to_win, double_out, bull_after, draw_ok)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,${drawOk})`);
    if (c.mode === 'team') {
      [...c.game_schema].forEach((t, i) => ins.run(f.id, i + 1, t === 'D' ? 'double' : 'single', null, null, null, null, 'waiting', c.start_score, legs, c.double_out, c.bull_after));
    } else {
      const gid = Number(ins.run(f.id, 1, c.mode === 'double' ? 'double' : 'single', e1.player1_id, e1.player2_id, e2.player1_id, e2.player2_id, 'pending', c.start_score, legs, c.double_out, c.bull_after).lastInsertRowid);
      assignMarker(gid);
    }
  }

  // =====================================================================
  // Schreiber
  //   Gruppe:  freier Spieler derselben Gruppe, sonst freier Turnierteilnehmer
  //   K.-o.:   Runde 1 freie Spieler; ab Runde 2 die Verlierer der Vorrunde in der
  //            Reihenfolge, in der sie frei wurden (jeder höchstens ein Spiel, Rest ist frei)
  //   Gruppen + K.-o.: in der Gruppe Ausgeschiedene schreiben mindestens ein K.-o.-Spiel
  //            (vor den K.-o.-Verlierern, Reihenfolge = Ende ihrer Gruppe)
  //   Liga:    Teilnehmer des Wettbewerbs; Mannschaft: Kader der beiden Mannschaften
  //   Fair:    innerhalb einer Stufe gewinnt, wer bisher am wenigsten geschrieben hat
  //   Frei:    spielt oder schreibt gerade kein laufendes Spiel
  // =====================================================================
  const entrantPlayers = (e) => (e.team_id
    ? q('SELECT player_id FROM team_players WHERE team_id=?').all(e.team_id).map((r) => r.player_id)
    : [e.player1_id, e.player2_id].filter(Boolean));

  /**
   * Beschäftigt: Spieler und Schreiber laufender Spiele – und des Spiels, das auf einem freien
   * Board als nächstes dran ist (aufs Board geholt, aber noch kein Wurf eingetragen).
   */
  function busyPlayers(exceptGameId, soonIds = []) {
    const busy = new Set();
    // Wer in einem anderen Spiel steht, das an einem Board als nächstes dran ist (wartend oder vorgeschlagen),
    // darf nicht schreiben – sonst müsste er gleichzeitig spielen und schreiben.
    for (const id of soonIds) {
      if (id === exceptGameId) continue;
      const g = q('SELECT a1, a2, b1, b2, marker_id FROM games WHERE id=?').get(id);
      if (g) for (const p of [g.a1, g.a2, g.b1, g.b2, g.marker_id]) if (p) busy.add(p);
    }
    for (const g of q(`SELECT a1, a2, b1, b2, marker_id FROM games g WHERE g.id<>? AND (g.status='live'
        OR (g.status='pending' AND g.board_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM games x WHERE x.board_id=g.board_id AND x.status='live')
            AND g.id = (SELECT MIN(x.id) FROM games x WHERE x.board_id=g.board_id AND x.status='pending')))`).all(exceptGameId)) {
      for (const p of [g.a1, g.a2, g.b1, g.b2, g.marker_id]) if (p) busy.add(p);
    }
    return busy;
  }

  /**
   * Geplante Schreiber offener Spiele prüfen: neu einteilen, wenn sie inzwischen beschäftigt sind –
   * oder wenn jetzt ein passenderer Schreiber frei ist (z. B. ein Spieler derselben Gruppe statt
   * eines Spielers, der noch eigene Gruppenspiele offen hat).
   */
  function replanBusyMarkers(exceptGameId) {
    // „Bald dran“: liegt schon auf einem Board oder wird gerade an einem freien Board vorgeschlagen.
    // Nur dort zählt, wer gerade spielt oder schreibt; spätere Spiele behalten ihren geplanten Schreiber.
    const soonIds = [...boardNext().values()].map((g) => g.id);
    const soon = new Set(soonIds);
    const rows = q(`SELECT id, board_id FROM games WHERE status='pending' AND marker_locked=0 AND fixture_id IS NOT NULL AND id<>?`).all(exceptGameId);
    // Bald dranne Spiele zuerst, in Board-Reihenfolge: Wer zuerst dran ist, behält seinen Schreiber
    const rank = (o) => (soon.has(o.id) ? soonIds.indexOf(o.id) : o.board_id != null ? soonIds.length : soonIds.length + 1);
    rows.sort((x, y) => rank(x) - rank(y) || x.id - y.id);
    for (const o of rows) {
      const imminent = soon.has(o.id) || o.board_id != null;
      const marker = q('SELECT marker_id FROM games WHERE id=?').get(o.id).marker_id;
      if (!marker || (imminent && busyPlayers(o.id, soonIds).has(marker))) assignMarker(o.id, { imminent, soonIds });
      else assignMarker(o.id, { upgradeOnly: true, imminent, soonIds });
    }
  }

  /** Spiel um Platz 3 (K.-o.-Begegnung, deren Plätze aus Verlierern kommen). */
  const isThird = (f) => f.stage === 'ko' && String(f.src1 || '').startsWith('L:');

  const loserOf = (f) => (f.status !== 'finished' || f.winner_entrant_id == null ? null
    : f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id);

  /** Kandidaten-Stufen (erste nicht-leere Stufe mit freien Spielern gewinnt). */
  function markerTiers(g, f, c) {
    const ents = q('SELECT * FROM entrants WHERE competition_id=?').all(c.id);
    const all = [...new Set(ents.flatMap(entrantPlayers))];
    if (c.mode === 'team') {
      const own = ents.filter((e) => e.id === f.entrant1_id || e.id === f.entrant2_id);
      return [own.flatMap(entrantPlayers)];
    }
    if (f.stage === 'group') {
      return [ents.filter((e) => e.group_no === f.group_no).flatMap(entrantPlayers), all];
    }
    const byId = new Map(ents.map((e) => [e.id, e]));
    const isKo = f.stage === 'ko' || f.stage === 'consolation';
    // Gruppen + K.-o.: In der Gruppe Ausgeschiedene müssen mindestens ein K.-o.-Spiel schreiben,
    // in der Reihenfolge, in der sie mit ihrer Gruppe fertig waren.
    let groupOwing = [];
    let groupOut = new Set();
    if (c.format === 'groups_ko' && f.stage === 'ko') {
      const out = groupEliminated(c, ents);
      groupOut = new Set(out);
      const wrote = new Set(q(`SELECT g.marker_id FROM games g JOIN fixtures x ON x.id=g.fixture_id
        WHERE x.competition_id=? AND x.stage='ko' AND g.id<>? AND g.marker_id IS NOT NULL`).all(c.id, g.id).map((r) => r.marker_id));
      groupOwing = out.filter((p) => !wrote.has(p));
    }
    // Spiel um Platz 3: schreiben wie ein Halbfinale (Verlierer des Viertelfinales), nicht die Halbfinal-Verlierer selbst
    const round = isThird(f) ? f.round - 1 : f.round;
    if (isKo && round > 1) {
      // Verlierer der Vorrunde in der Reihenfolge, in der sie frei geworden sind
      const prev = q(`SELECT x.*, (SELECT MAX(v.id) FROM visits v JOIN games g2 ON g2.id=v.game_id WHERE g2.fixture_id=x.id) AS done_at
        FROM fixtures x WHERE x.competition_id=? AND x.stage=? AND x.round=? AND x.status='finished'
        ORDER BY done_at, x.id`).all(c.id, f.stage, round - 1);
      // Wer in dieser Runde schon schreibt, hat seine Pflicht erfüllt
      const writing = new Set(q(`SELECT g.marker_id FROM games g JOIN fixtures x ON x.id=g.fixture_id
        WHERE x.competition_id=? AND x.stage=? AND x.round=? AND g.id<>? AND g.marker_id IS NOT NULL`).all(c.id, f.stage, round, g.id).map((r) => r.marker_id));
      const losers = prev.map(loserOf).filter(Boolean).flatMap((eid) => entrantPlayers(byId.get(eid))).filter((p) => !writing.has(p));
      const stillIn = new Set(ents.flatMap(entrantPlayers));
      groupOut.forEach((p) => stillIn.delete(p));
      for (const x of fixtureRows(`WHERE f.competition_id=? AND f.stage IN ('ko','consolation') AND f.status='finished'`, c.id)) {
        const l = loserOf(x);
        if (l) entrantPlayers(byId.get(l)).forEach((p) => stillIn.delete(p));
      }
      const firstFree = [...groupOwing, ...losers];
      firstFree.ordered = true;
      return [firstFree, [...stillIn], all];
    }
    if (groupOwing.length) {
      groupOwing.ordered = true;
      return [groupOwing, all];
    }
    return [all];
  }

  /** In der Gruppenphase Ausgeschiedene, sortiert nach dem Ende ihres letzten Gruppenspiels. */
  function groupEliminated(c, ents) {
    const groupFx = q(`SELECT x.*, (SELECT MAX(v.id) FROM visits v JOIN games g2 ON g2.id=v.game_id WHERE g2.fixture_id=x.id) AS done_at
      FROM fixtures x WHERE x.competition_id=? AND x.stage='group'`).all(c.id);
    if (!groupFx.length || groupFx.some((x) => x.status !== 'finished')) return [];
    const lastDone = (eid) => Math.max(0, ...groupFx.filter((x) => x.entrant1_id === eid || x.entrant2_id === eid).map((x) => x.done_at || 0));
    const named = entrantRows(c.id); // gleiche Tabelle wie beim Befüllen der K.-o.-Runde
    const out = [];
    for (let gno = 1; gno <= c.groups_count; gno++) {
      const table = S.standings(named.filter((e) => e.group_no === gno), groupFx.filter((x) => x.group_no === gno));
      out.push(...table.slice(c.qualifiers).map((r) => r.entrantId));
    }
    const byId = new Map(ents.map((e) => [e.id, e]));
    return out.sort((a, b) => lastDone(a) - lastDone(b)).flatMap((eid) => entrantPlayers(byId.get(eid)));
  }

  function markerCounts(compId, exceptGameId) {
    const m = new Map();
    for (const r of q(`SELECT g.marker_id AS p, COUNT(*) AS n FROM games g JOIN fixtures f ON f.id=g.fixture_id
       WHERE f.competition_id=? AND g.marker_id IS NOT NULL AND g.id<>? GROUP BY g.marker_id`).all(compId, exceptGameId)) m.set(r.p, r.n);
    return m;
  }

  /** Schreiber neu bestimmen (außer von Hand gesetzt). */
  function assignMarker(gameId, { upgradeOnly = false, imminent = true, soonIds = null } = {}) {
    const g = q('SELECT * FROM games WHERE id=?').get(gameId);
    if (!g || !g.fixture_id || g.marker_locked || g.status === 'finished' || !g.a1 || !g.b1) return;
    const f = getFx(g.fixture_id);
    const c = getComp(f.competition_id);
    // Mannschaften: Es schreibt eine Mannschaft, keine bestimmte Person (siehe enrichGame)
    if (c.mode === 'team') {
      if (g.marker_id) { q('UPDATE games SET marker_id=NULL WHERE id=?').run(gameId); events.emit('game', gameId); }
      return;
    }
    const own = new Set([g.a1, g.a2, g.b1, g.b2].filter(Boolean));
    // Wer zurückgezogen hat, ist nicht mehr da und schreibt auch nicht
    withdrawnPlayers(c.id).forEach((p) => own.add(p));
    // Gruppenspiele, die noch nicht dran sind: Schreiber aus der eigenen Gruppe planen, auch wenn er gerade
    // spielt oder schreibt – geprüft wird das erst, wenn das Spiel aufs Board kommt (ensureMarker).
    const busy = imminent || f.stage !== 'group' ? busyPlayers(gameId, imminent ? (soonIds || soonGameIds()) : []) : new Set();
    const counts = markerCounts(c.id, gameId);
    let pick = null;
    for (const tier of markerTiers(g, f, c)) {
      const cand = [...new Set(tier)].filter((p) => !own.has(p) && !busy.has(p));
      if (!cand.length) continue;
      // Nur verbessern: Ist der bisherige Schreiber in dieser (besten freien) Stufe, bleibt er.
      if (upgradeOnly && cand.includes(g.marker_id)) return;
      // Geordnete Stufe (K.-o.-Verlierer): wer zuerst frei war, schreibt zuerst; sonst fair nach Anzahl
      if (!tier.ordered) cand.sort((x, y) => (counts.get(x) || 0) - (counts.get(y) || 0) || (x === g.marker_id ? -1 : y === g.marker_id ? 1 : 0) || x - y);
      pick = cand[0];
      break;
    }
    if (pick !== g.marker_id) {
      q('UPDATE games SET marker_id=? WHERE id=?').run(pick, gameId);
      events.emit('game', gameId);
    }
  }

  /** Spiele, die an einem Board als nächstes dran sind (wartend oder vorgeschlagen). */
  function soonGameIds() { return [...boardNext().values()].map((g) => g.id); }

  /** Vor dem Start: Ist der Schreiber noch frei? Sonst neu einteilen. */
  function ensureMarker(gameId) {
    const g = q('SELECT * FROM games WHERE id=?').get(gameId);
    if (!g || g.marker_locked || g.status === 'live' || g.status === 'finished') return;
    const soonIds = soonGameIds();
    if (!g.marker_id || busyPlayers(gameId, soonIds).has(g.marker_id)) assignMarker(gameId, { soonIds });
  }

  /** Nach einem K.-o.-Ergebnis: noch nicht begonnene Spiele der Folgerunde neu einteilen. */
  function replanRound(compId, stage, round) {
    const ids = q(`SELECT g.id FROM games g JOIN fixtures f ON f.id=g.fixture_id
      WHERE f.competition_id=? AND f.stage=? AND f.round=? AND g.status='pending' AND g.marker_locked=0 ORDER BY f.position`).all(compId, stage, round);
    for (const { id } of ids) assignMarker(id);
  }

  /** Schreiber von Hand setzen (null = wieder automatisch). */
  function setMarker(id, playerId) {
    const g = getGame(id);
    if (g.is_team) throw userError('Bei Mannschaften schreibt die Mannschaft: ungerade Spiele der Gast, gerade Spiele der Heimverein.');
    if (playerId) {
      const pid = Number(playerId);
      getPlayer(pid);
      if (g.sides.flat().some((p) => p.id === pid)) throw userError('Ein Spieler kann sein eigenes Spiel nicht schreiben.');
      q('UPDATE games SET marker_id=?, marker_locked=1 WHERE id=?').run(pid, id);
    } else {
      q('UPDATE games SET marker_id=NULL, marker_locked=0 WHERE id=?').run(id);
      assignMarker(id);
    }
    emitGame(id);
    return getGame(id);
  }

  /** Abhängige Begegnungen (Sieger/Verlierer) mit dem Ergebnis befüllen. */
  function propagate(f) {
    const loser = f.winner_entrant_id == null || f.status === 'bye' ? null
      : f.winner_entrant_id === f.entrant1_id ? f.entrant2_id : f.entrant1_id;
    for (const [prefix, entrant] of [['W', f.winner_entrant_id], ['L', loser]]) {
      if (entrant == null) continue;
      const src = `${prefix}:${f.id}`;
      for (const d of fixtureRows('WHERE f.src1=? OR f.src2=?', src, src)) setSlot(d, d.src1 === src ? 1 : 2, entrant);
    }
  }

  /** Ergebnis zurücknehmen: abhängige Plätze leeren. */
  function retract(f) {
    for (const src of [`W:${f.id}`, `L:${f.id}`]) {
      for (const d of fixtureRows('WHERE f.src1=? OR f.src2=?', src, src)) clearSlot(d, d.src1 === src ? 1 : 2);
    }
  }

  function setSlot(f, n, entrantId) {
    f = getFx(f.id);
    const cur = f[`entrant${n}_id`];
    if (cur === entrantId) return;
    if (cur != null) clearSlot(f, n);
    q(`UPDATE fixtures SET entrant${n}_id=? WHERE id=?`).run(entrantId, f.id);
    refreshReadiness(f.id);
  }

  function clearSlot(f, n) {
    f = getFx(f.id);
    if (f[`entrant${n}_id`] == null) return;
    const started = q('SELECT COUNT(*) AS n FROM visits v JOIN games g ON g.id=v.game_id WHERE g.fixture_id=?').get(f.id).n;
    if (started) throw conflict('Eine Folgebegegnung hat bereits begonnen – diese Korrektur ist nicht mehr möglich.');
    if (f.status === 'bye' || f.status === 'finished') retract(f);
    q('DELETE FROM games WHERE fixture_id=?').run(f.id);
    q(`UPDATE fixtures SET entrant${n}_id=NULL, status='waiting', winner_entrant_id=NULL,
         score1=0, score2=0, legs1=0, legs2=0, points1=0, darts1=0, points2=0, darts2=0 WHERE id=?`).run(f.id);
    // Gegenüber hat evtl. ein Freilos (z. B. Trostrunde)
    refreshReadiness(f.id);
  }

  /** Ergebnis einer Begegnung aus ihren Spielen berechnen. */
  function syncFixture(fxId) {
    const f = getFx(fxId);
    const games = gamesOf(fxId);
    if (!games.length) return;
    const c = getComp(f.competition_id);
    const sum = (k) => games.reduce((a, g) => a + g[k], 0);
    let score1;
    let score2;
    let status;
    let winner = null;
    if (c.mode === 'team') {
      score1 = games.filter((g) => g.status === 'finished' && g.winner_side === 0).length;
      score2 = games.filter((g) => g.status === 'finished' && g.winner_side === 1).length;
      const done = games.every((g) => g.status === 'finished');
      status = done ? 'finished' : games.some((g) => g.status === 'live' || g.status === 'finished') ? 'live' : 'pending';
      if (done) {
        const d = score1 - score2 || (f.stage === 'league' ? 0 : sum('legs1') - sum('legs2'));
        winner = d > 0 ? f.entrant1_id : d < 0 ? f.entrant2_id : null;
      }
    } else {
      const g = games[0];
      score1 = g.legs1;
      score2 = g.legs2;
      status = g.status === 'waiting' ? 'pending' : g.status;
      // Best of 2 mit 1:1: kein Sieger → Unentschieden (Tabelle: 1 Punkt je Seite)
      if (g.status === 'finished' && g.winner_side != null) winner = g.winner_side === 0 ? f.entrant1_id : f.entrant2_id;
    }
    const wasFinished = f.status === 'finished';
    const isFinished = status === 'finished';
    const changedWinner = wasFinished && isFinished && f.winner_entrant_id !== winner;
    if (wasFinished && (!isFinished || changedWinner)) retract(f);
    q(`UPDATE fixtures SET status=?, score1=?, score2=?, legs1=?, legs2=?, points1=?, darts1=?, points2=?, darts2=?, winner_entrant_id=? WHERE id=?`)
      .run(status, score1, score2, sum('legs1'), sum('legs2'), sum('points1'), sum('darts1'), sum('points2'), sum('darts2'), winner, fxId);
    if (isFinished && (!wasFinished || changedWinner)) {
      propagate(getFx(fxId));
      if (f.stage === 'ko' || f.stage === 'consolation') replanRound(c.id, f.stage, f.round + 1);
    }
    if (f.stage === 'group' && (wasFinished || isFinished)) syncGroupStage(c);
    updateCompetitionStatus(c.id);
  }

  /** Gruppenphase komplett → K.-o.-/Trostrunden-Plätze besetzen; sonst wieder leeren. */
  function syncGroupStage(c) {
    const groupFx = fixtureRows(`WHERE f.competition_id=? AND f.stage='group'`, c.id);
    const complete = groupFx.length > 0 && groupFx.every((f) => f.status === 'finished');
    const targets = fixtureRows(`WHERE f.competition_id=? AND (f.src1 LIKE 'G:%' OR f.src2 LIKE 'G:%')`, c.id);
    let tables = null;
    if (complete) {
      const ents = entrantRows(c.id);
      tables = {};
      for (let g = 1; g <= c.groups_count; g++) {
        tables[g] = S.standings(ents.filter((e) => e.group_no === g), groupFx.filter((f) => f.group_no === g));
      }
    }
    if (!complete) {
      for (const t of targets) for (const n of [1, 2]) if ((t[`src${n}`] || '').startsWith('G:')) clearSlot(t, n);
      return;
    }
    // Platz → Teilnehmer laut Tabelle; dann Freilose an die mit den wenigsten Gegenlegs (je K.-o.- und Trostrunde)
    const info = new Map();
    for (let g = 1; g <= c.groups_count; g++) tables[g].forEach((row, i) => info.set(row.entrantId, { legsAgainst: row.legsAgainst, average: row.average, place: i + 1, group: g }));
    for (const stage of ['ko', 'consolation']) {
      const slots = [];
      for (const t of targets.filter((x) => x.stage === stage)) {
        for (const n of [1, 2]) {
          const src = t[`src${n}`];
          if (!src || !src.startsWith('G:')) continue;
          const [, g, r] = src.split(':').map(Number);
          const row = tables[g][r - 1];
          slots.push({ t, fx: t.id, n, position: t.position, bye: t[`src${3 - n}`] === 'BYE', entrantId: row ? row.entrantId : null });
        }
      }
      for (const s of S.byesByRecord(slots, (e) => info.get(e))) if (s.entrantId != null) setSlot(s.t, s.n, s.entrantId);
    }
  }

  function updateCompetitionStatus(compId) {
    const open = q(`SELECT COUNT(*) AS n FROM fixtures WHERE competition_id=? AND status IN ('waiting','pending','live')`).get(compId).n;
    q(`UPDATE competitions SET status=? WHERE id=? AND status<>'draft'`).run(open ? 'running' : 'finished', compId);
  }

  // =====================================================================
  // Spiele
  // =====================================================================
  function gameRows(where, ...params) {
    const rows = q(`SELECT g.*, b.name AS board_name, pm.name AS marker_name,
          pa1.name AS a1_name, pa2.name AS a2_name, pb1.name AS b1_name, pb2.name AS b2_name,
          f.competition_id, f.stage, f.group_no, f.round, f.position, f.entrant1_id, f.entrant2_id,
          f.score1 AS fx_score1, f.score2 AS fx_score2, f.legs1 AS fx_legs1, f.legs2 AS fx_legs2, f.status AS fx_status,
          c.name AS competition_name, c.kind AS competition_kind, c.mode AS competition_mode,
          e1.team_id AS team1_id, e2.team_id AS team2_id, t1.name AS team1_name, t2.name AS team2_name,
          (SELECT MAX(round) FROM fixtures x WHERE x.competition_id=f.competition_id AND x.stage=f.stage) AS stage_rounds,
          (f.stage='ko' AND f.src1 LIKE 'L:%') AS is_third
        FROM games g
        LEFT JOIN boards b ON b.id=g.board_id
        LEFT JOIN players pm ON pm.id=g.marker_id
        LEFT JOIN players pa1 ON pa1.id=g.a1 LEFT JOIN players pa2 ON pa2.id=g.a2
        LEFT JOIN players pb1 ON pb1.id=g.b1 LEFT JOIN players pb2 ON pb2.id=g.b2
        LEFT JOIN fixtures f ON f.id=g.fixture_id
        LEFT JOIN competitions c ON c.id=f.competition_id
        LEFT JOIN entrants e1 ON e1.id=f.entrant1_id LEFT JOIN teams t1 ON t1.id=e1.team_id
        LEFT JOIN entrants e2 ON e2.id=f.entrant2_id LEFT JOIN teams t2 ON t2.id=e2.team_id
        ${where}`).all(...params);
    return rows.map(enrichGame);
  }

  function enrichGame(g) {
    const side = (x, y, xn, yn) => [x && { id: x, name: xn }, y && { id: y, name: yn }].filter(Boolean);
    const sides = [side(g.a1, g.a2, g.a1_name, g.a2_name), side(g.b1, g.b2, g.b1_name, g.b2_name)];
    const isTeam = g.competition_mode === 'team';
    const need = g.kind === 'double' ? 2 : 1;
    const lineupDone = sides[0].length === need && sides[1].length === need;
    // Liga-Regel: ungerade Spiele schreibt die Gastmannschaft, gerade die Heimmannschaft
    const markerSide = isTeam && g.game_no ? (g.game_no % 2 === 1 ? 1 : 0) : null;
    const teamMarker = markerSide == null ? null
      : `${[g.team1_name, g.team2_name][markerSide] || ''} (${markerSide === 1 ? 'Gast' : 'Heim'})`.trim();
    return {
      ...g,
      marker_name: teamMarker ?? g.marker_name,
      marker_side: markerSide,
      sides,
      names: sides.map((s, i) => (s.length ? s.map((p) => p.name).join(' / ') : isTeam ? [g.team1_name, g.team2_name][i] : 'offen')),
      is_team: isTeam,
      // Spieltagskader je Seite (Spieler-IDs) oder null, wenn keiner festgelegt ist
      squads: isTeam && g.fixture_id ? [squadOf(g.fixture_id, 0), squadOf(g.fixture_id, 1)] : undefined,
      needs_lineup: isTeam && !lineupDone,
      label: stageLabel(g),
    };
  }

  function stageLabel(g) {
    if (!g.fixture_id) return 'Freies Spiel';
    const parts = [];
    if (g.stage === 'group') parts.push(`Gruppe ${groupLetter(g.group_no)}`, `Runde ${g.round}`);
    else if (g.stage === 'league') parts.push(g.competition_kind === 'league' ? `Spieltag ${g.round}` : `Runde ${g.round}`);
    else if (g.is_third) parts.push('Spiel um Platz 3');
    else parts.push((g.stage === 'consolation' ? 'Trostrunde, ' : '') + roundName(g.round, g.stage_rounds));
    if (g.competition_mode === 'team') parts.push(`Spiel ${g.game_no}, ${g.kind === 'double' ? 'Doppel' : 'Einzel'}`);
    return parts.join(', ');
  }

  function getGame(id) {
    const g = gameRows('WHERE g.id=?', id)[0];
    if (!g) throw notFound('Spiel');
    const visits = q('SELECT id, leg, slot, score, darts, bust, bull, bull_finish, client_id, thrower FROM visits WHERE game_id=? ORDER BY id').all(id);
    return { ...g, visits, state: computeState(g, visits) };
  }

  /** Spiele für Scorer/Live. status: Liste, z. B. 'pending,live'. */
  /** Offene Spielzeit (Spiele × Legs) und laufende Spiele je Gruppe. */
  function groupLoad() {
    const load = new Map();
    for (const r of q(`SELECT f.competition_id AS c, f.group_no AS g,
        SUM(CASE WHEN x.status IN ('pending','waiting') THEN x.legs_to_win ELSE 0 END) AS open,
        SUM(CASE WHEN x.status='live' THEN 1 ELSE 0 END) AS live
      FROM games x JOIN fixtures f ON f.id=x.fixture_id WHERE f.stage='group' GROUP BY f.competition_id, f.group_no`).all()) {
      load.set(`${r.c}:${r.g}`, { open: r.open, live: r.live });
    }
    return load;
  }

  /** Gruppe mit mehr offener Spielzeit zuerst, bei Gleichstand die mit weniger laufenden Spielen. */
  function groupComparator(load) {
    return (a, b) => {
      if (a.stage !== 'group' || b.stage !== 'group' || a.competition_id !== b.competition_id || a.status === 'live' || b.status === 'live') return 0;
      const la = load.get(`${a.competition_id}:${a.group_no}`);
      const lb = load.get(`${b.competition_id}:${b.group_no}`);
      if (!la || !lb) return 0;
      return (lb.open - la.open) || (la.live - lb.live);
    };
  }

  function listGames({ status, board } = {}) {
    const statuses = String(status || 'pending,live').split(',').map((s) => s.trim()).filter(Boolean);
    const ph = statuses.map(() => '?').join(',');
    const params = [...statuses];
    let extra = '';
    if (board) { extra = ' AND g.board_id=?'; params.push(Number(board)); }
    const rows = gameRows(`WHERE g.status IN (${ph})${extra}`, ...params);
    // Gruppenphase gleichmäßig: zuerst die Gruppe mit der meisten offenen Spielzeit (Spiele × Legs),
    // bei Gleichstand die mit weniger laufenden Spielen – so werden alle Gruppen gleichzeitig fertig
    const groupPrio = groupComparator(groupLoad());
    const order = { live: 0, pending: 1, waiting: 1, finished: 2 };
    return rows.sort((a, b) => order[a.status] - order[b.status]
      || (a.status === 'finished' ? String(b.finished_at).localeCompare(String(a.finished_at)) : 0)
      || (a.competition_id ?? 1e9) - (b.competition_id ?? 1e9)
      || (STAGE_ORDER[a.stage] ?? 0) - (STAGE_ORDER[b.stage] ?? 0)
      || (a.status !== 'finished' ? groupPrio(a, b) : 0)
      || (a.round ?? 0) - (b.round ?? 0) || (a.group_no ?? 0) - (b.group_no ?? 0)
      || (b.is_third || 0) - (a.is_third || 0) // Spiel um Platz 3 vor dem Finale
      || (a.position ?? 0) - (b.position ?? 0) || a.game_no - b.game_no || a.id - b.id);
  }

  function createFriendly(data) {
    const kind = data.kind === 'double' ? 'double' : 'single';
    const n = kind === 'double' ? 2 : 1;
    const a = (data.a || []).map(Number).slice(0, n);
    const b = (data.b || []).map(Number).slice(0, n);
    const all = [...a, ...b];
    if (all.length !== 2 * n || all.some((x) => !x) || new Set(all).size !== all.length) throw userError(`Bitte ${2 * n} verschiedene Spieler wählen.`);
    all.forEach(getPlayer);
    const boardId = data.board_id ? Number(data.board_id) : null;
    // legs_to_win 0 = Best of 2 Legs (1:1 unentschieden)
    const ltw = intIn(data.legs_to_win, BO2, 21, 3);
    const id = Number(q(`INSERT INTO games (kind, a1, a2, b1, b2, status, start_score, legs_to_win, double_out, board_id, bull_after, draw_ok)
                         VALUES (?,?,?,?,?,'pending',?,?,?,?,?,?)`).run(kind, a[0], a[1] ?? null, b[0], b[1] ?? null,
      startScore(data.start_score), ltw === BO2 ? 2 : ltw, data.double_out === undefined || bool(data.double_out) ? 1 : 0, boardId, bullAfter(data.bull_after), ltw === BO2 ? 1 : 0).lastInsertRowid);
    emitGame(id);
    return getGame(id);
  }

  /** Board zuweisen. Läuft das Spiel schon auf einem anderen Board, nur mit force. */
  /**
   * Board zuweisen.
   *  - laufendes Spiel auf anderem Board: nur mit force (Turnierleitung)
   *  - schon einem anderen Board zugewiesen: nur mit takeOver (Tablet nach Rückfrage) oder force
   */
  function setBoard(id, boardId, { force = false, takeOver = false } = {}) {
    const g = getGame(id);
    boardId = boardId ? Number(boardId) : null;
    if (boardId && !q('SELECT id FROM boards WHERE id=?').get(boardId)) throw notFound('Board');
    if (!force && g.board_id && g.board_id !== boardId) {
      if (g.status === 'live') throw conflict(`Dieses Spiel läuft bereits auf ${g.board_name}.`);
      if (!takeOver) throw conflict(`Dieses Spiel wurde gerade ${g.board_name} zugewiesen.`);
    }
    if (boardId && g.board_id !== boardId && g.visits.length && g.status === 'live') checkBoardFree(boardId, id);
    q('UPDATE games SET board_id=? WHERE id=?').run(boardId, id);
    // Board gewechselt oder entfernt: ein nur gestartetes Spiel (ohne Wurf) muss neu gestartet werden
    if (g.opened && !g.visits.length && g.board_id !== boardId) q('UPDATE games SET opened=0 WHERE id=?').run(id);
    syncGame(id);
    if (boardId) { ensureMarker(id); replanBusyMarkers(id); }
    emitGame(id);
    events.emit('boards');
    return getGame(id);
  }

  /** An einem Board kann nur ein Spiel laufen. */
  function checkBoardFree(boardId, gameId) {
    const other = q(`SELECT id FROM games WHERE board_id=? AND status='live' AND id<>?`).get(boardId, gameId);
    if (!other) return;
    const o = getGame(other.id);
    throw conflict(`Auf ${o.board_name} läuft noch ${o.names[0]} gegen ${o.names[1]}. Bitte erst zu Ende spielen oder abbrechen.`);
  }

  /**
   * Am Tablet „Spiel starten“: Spiel läuft ab jetzt (Live/Fernseher zeigen es), auch ohne Wurf.
   * Nur mit Board und beiden Seiten; beendete Spiele bleiben unverändert.
   */
  function openGame(id) {
    const g = getGame(id);
    if (g.status === 'finished' || g.opened) return g;
    if (g.status === 'waiting') throw userError(g.needs_lineup ? 'Bitte zuerst die Aufstellung eintragen.' : 'Dieses Spiel kann noch nicht gespielt werden.');
    if (!g.board_id) throw userError('Das Spiel hat noch kein Board.');
    checkBoardFree(g.board_id, id);
    tx(db, () => {
      q('UPDATE games SET opened=1 WHERE id=?').run(id);
      ensureMarker(id);
      syncGame(id);
    });
    emitGame(id);
    events.emit('boards');
    return getGame(id);
  }

  /** Tablet verlässt ein gestartetes Spiel ohne Wurf: wieder „nächstes Spiel“ statt laufend. */
  function closeGame(id) {
    const g = getGame(id);
    if (g.visits.length || g.status === 'finished') return g;
    // Freies Spiel ohne einen Wurf wird gelöscht – sonst sammeln sich „offene“ Spiele am Board (Nutzer 16.12.2026)
    if (!g.fixture_id) {
      q('DELETE FROM games WHERE id=?').run(id);
      events.emit('game', id);
      events.emit('boards');
      return { deleted: true };
    }
    if (!g.opened) return g;
    tx(db, () => {
      q('UPDATE games SET opened=0 WHERE id=?').run(id);
      syncGame(id);
    });
    emitGame(id);
    events.emit('boards');
    return getGame(id);
  }

  /** Anwurf im ersten Leg festlegen (0 = Seite 1, 1 = Seite 2), nur vor dem ersten Wurf. */
  function setStarter(id, starter) {
    const g = getGame(id);
    if (g.visits.length) throw userError('Der Anwurf kann nach dem ersten Wurf nicht mehr getauscht werden.');
    q('UPDATE games SET starter=? WHERE id=?').run(Number(starter) ? 1 : 0, id);
    emitGame(id);
    return getGame(id);
  }

  /** Aufstellung für ein Mannschaftsspiel: a/b = Spieler-IDs von Heim- und Gastmannschaft. */
  function setLineup(id, data) {
    const g = getGame(id);
    if (!g.is_team) throw userError('Aufstellungen gibt es nur bei Mannschaftsspielen.');
    if (g.visits.length) throw userError('Das Spiel hat bereits begonnen.');
    const n = g.kind === 'double' ? 2 : 1;
    // Fehlt eine Seite in der Anfrage, bleibt sie, wie sie ist (Auswahl direkt in der Spieleliste, Seite für Seite)
    const a = 'a' in data ? (data.a || []).map(Number).filter(Boolean) : [g.a1, g.a2].filter(Boolean);
    const b = 'b' in data ? (data.b || []).map(Number).filter(Boolean) : [g.b1, g.b2].filter(Boolean);
    if (![0, n].includes(a.length) || ![0, n].includes(b.length)) throw userError(`Bitte ${n === 2 ? 'je zwei Spieler' : 'je einen Spieler'} pro Mannschaft wählen.`);
    if (new Set([...a, ...b]).size !== a.length + b.length) throw userError('Ein Spieler kann nicht mehrfach im selben Spiel stehen.');
    const roster = (teamId) => new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(teamId).map((r) => r.player_id));
    const ra = roster(g.team1_id);
    const rb = roster(g.team2_id);
    if (!a.every((p) => ra.has(p))) throw userError(`Spieler gehört nicht zu ${g.team1_name}.`);
    if (!b.every((p) => rb.has(p))) throw userError(`Spieler gehört nicht zu ${g.team2_name}.`);
    const [sqA, sqB] = [squadOf(g.fixture_id, 0), squadOf(g.fixture_id, 1)];
    if ((sqA && !a.every((p) => sqA.includes(p))) || (sqB && !b.every((p) => sqB.includes(p)))) throw userError('Ein Spieler steht nicht im Spieltagskader.');
    tx(db, () => {
      q(`UPDATE games SET a1=?, a2=?, b1=?, b2=?, status=? WHERE id=?`).run(a[0] ?? null, a[1] ?? null, b[0] ?? null, b[1] ?? null, a.length && b.length ? 'pending' : 'waiting', id);
      if (g.marker_locked && [...a, ...b].includes(g.marker_id)) q('UPDATE games SET marker_locked=0 WHERE id=?').run(id);
      if (a.length && b.length) assignMarker(id);
      replanBusyMarkers(0);
      syncFixture(g.fixture_id);
    });
    emitGame(id);
    return getGame(id);
  }

  // =====================================================================
  // Aufstellung je Halbzeit (Mannschaft, z. B. Liga-Format EEEEDDEEEEDD)
  //   1. Halbzeit: Heim Position i gegen Gast Position i, Doppel 1 gegen Doppel 1 …
  //   2. Halbzeit: die Gastmannschaft rückt eine Position weiter: Heim 1 – Gast 4, Heim 2 – Gast 1 …
  //   Jede Mannschaft trägt ihre Aufstellung für sich ein; die Spiele der Halbzeit werden daraus besetzt.
  // =====================================================================
  /** Aufbau einer Halbzeit, wenn beide Halbzeiten gleich aufgebaut sind (sonst null). */
  function halfPlan(schema) {
    const s = String(schema || '');
    if (!s || s.length % 2) return null;
    const half = s.slice(0, s.length / 2);
    if (half !== s.slice(s.length / 2)) return null;
    return { size: half.length, singles: [...half].filter((t) => t === 'E').length, doubles: [...half].filter((t) => t === 'D').length, pattern: half };
  }

  function fixtureLineups(fxId) {
    const out = {};
    for (const r of q('SELECT half, side, data FROM fixture_lineups WHERE fixture_id=? AND half>0').all(fxId)) {
      (out[r.half] ||= {})[r.side] = JSON.parse(r.data);
    }
    return out;
  }

  /** Spieler eines Spiels der Halbzeit für eine Seite: k = Nummer des Einzels bzw. Doppels in der Halbzeit. */
  function lineupPlayers(lineup, kind, k, half, side, plan) {
    if (kind === 'double') return lineup.doubles[k];
    // 2. Halbzeit: Gast rückt einen weiter (Heim 1 gegen Gast 4, Heim 2 gegen Gast 1 …)
    const pos = half === 2 && side === 1 ? (k - 1 + plan.singles) % plan.singles : k;
    return [lineup.singles[pos]];
  }

  // Spieltagskader: höchstens 8 Spieler je Mannschaft und Begegnung (in fixture_lineups als half = 0)
  const SQUAD_MAX = 8;
  function squadOf(fxId, side) {
    const r = q('SELECT data FROM fixture_lineups WHERE fixture_id=? AND half=0 AND side=?').get(fxId, side);
    return r ? JSON.parse(r.data).players : null;
  }

  function teamOfSide(f, side) {
    const eid = side === 0 ? f.entrant1_id : f.entrant2_id;
    const teamId = eid ? q('SELECT team_id FROM entrants WHERE id=?').get(eid)?.team_id : null;
    if (!teamId) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    return { id: teamId, name: q('SELECT name FROM teams WHERE id=?').get(teamId).name };
  }

  function setSquad(fxId, data = {}) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Einen Spieltagskader gibt es nur bei Mannschaften.');
    const side = Number(data.side);
    if (![0, 1].includes(side)) throw userError('Ungültige Mannschaft.');
    const team = teamOfSide(f, side);
    const players = (data.players || []).map(Number).filter(Boolean);
    if (!players.length) throw userError('Bitte mindestens einen Spieler für den Spieltag auswählen.');
    if (new Set(players).size !== players.length) throw userError('Ein Spieler steht doppelt im Spieltagskader.');
    if (players.length > SQUAD_MAX) throw userError(`Für einen Spieltag können höchstens ${SQUAD_MAX} Spieler gemeldet werden.`);
    const roster = new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(team.id).map((r) => r.player_id));
    if (!players.every((p) => roster.has(p))) throw userError(`Ein Spieler gehört nicht zur Mannschaft ${team.name}.`);
    // Wer schon in einem Spiel steht, das begonnen hat, muss im Kader bleiben
    const games = gamesOf(fxId);
    const used = new Set(games.filter((g) => g.status === 'live' || g.status === 'finished')
      .flatMap((g) => (side === 0 ? [g.a1, g.a2] : [g.b1, g.b2])).filter(Boolean));
    const missing = [...used].filter((p) => !players.includes(p));
    if (missing.length) {
      const n = q('SELECT name FROM players WHERE id=?').get(missing[0]).name;
      throw userError(`${n} hat an diesem Spieltag schon gespielt und muss im Kader bleiben.`);
    }
    tx(db, () => {
      q(`INSERT INTO fixture_lineups (fixture_id, half, side, data) VALUES (?,0,?,?)
         ON CONFLICT(fixture_id, half, side) DO UPDATE SET data=excluded.data`).run(fxId, side, JSON.stringify({ players }));
      // Halbzeit-Aufstellungen und offene Spiele mit Spielern, die nicht mehr im Kader sind, wieder freigeben
      for (const half of [1, 2]) {
        const r = q('SELECT data FROM fixture_lineups WHERE fixture_id=? AND half=? AND side=?').get(fxId, half, side);
        if (!r) continue;
        const l = JSON.parse(r.data);
        if (![...l.singles, ...l.doubles.flat()].every((p) => players.includes(p))) {
          q('DELETE FROM fixture_lineups WHERE fixture_id=? AND half=? AND side=?').run(fxId, half, side);
        }
      }
      for (const g of games) {
        if (g.status === 'live' || g.status === 'finished') continue;
        const cur = (side === 0 ? [g.a1, g.a2] : [g.b1, g.b2]).filter(Boolean);
        if (cur.length && !cur.every((p) => players.includes(p))) {
          q(`UPDATE games SET ${side === 0 ? 'a1=NULL, a2=NULL' : 'b1=NULL, b2=NULL'}, status='waiting' WHERE id=?`).run(g.id);
        }
      }
      syncFixture(fxId);
      replanBusyMarkers(0);
    });
    for (const g of games) emitGame(g.id);
    return { squad: squadOf(fxId, side), lineups: fixtureLineups(fxId) };
  }

  /**
   * Heim und Gast einer Mannschaftsbegegnung tauschen (der offizielle Spielplan kann anders aussehen als der ausgeloste).
   * Nur solange kein Spiel begonnen hat. Kader und Aufstellungen bleiben bei ihrer Mannschaft; die 2. Halbzeit wird
   * neu besetzt, weil dort der Gast eine Position weiterrückt.
   */
  function swapHomeAway(fxId) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Heim und Gast tauschen gibt es nur bei Mannschaften.');
    if (f.entrant1_id == null || f.entrant2_id == null) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    const games = gamesOf(fxId);
    if (games.some((g) => g.status === 'live' || g.status === 'finished')) throw userError('Die Begegnung hat schon begonnen – Heim und Gast lassen sich nicht mehr tauschen.');
    tx(db, () => {
      q('UPDATE fixtures SET entrant1_id=?, entrant2_id=?, src1=?, src2=? WHERE id=?').run(f.entrant2_id, f.entrant1_id, f.src2, f.src1, fxId);
      for (const g of games) q('UPDATE games SET a1=?, a2=?, b1=?, b2=? WHERE id=?').run(g.b1, g.b2, g.a1, g.a2, g.id);
      // Kader und Aufstellungen wandern mit ihrer Mannschaft auf die andere Seite
      // in zwei Schritten, sonst kollidiert der Schlüssel (fixture_id, half, side) beim Umschreiben
      q('UPDATE fixture_lineups SET side = side + 2 WHERE fixture_id=?').run(fxId);
      q('UPDATE fixture_lineups SET side = 3 - side WHERE fixture_id=?').run(fxId);
    });
    // 2. Halbzeit neu besetzen (Weiterrücken hängt davon ab, wer Gast ist)
    const l2 = fixtureLineups(fxId)[2] || {};
    for (const side of [0, 1]) if (l2[side]) setHalfLineup(fxId, { half: 2, side, ...l2[side] });
    for (const g of games) emitGame(g.id);
    events.emit('competition', c.id);
    return getCompetition(c.id).fixtures.find((x) => x.id === fxId);
  }

  function setHalfLineup(fxId, data = {}) {
    const f = getFx(fxId);
    if (!f) throw notFound('Begegnung');
    const c = getComp(f.competition_id);
    if (c.mode !== 'team') throw userError('Aufstellungen je Halbzeit gibt es nur bei Mannschaften.');
    const plan = halfPlan(c.game_schema);
    if (!plan) throw userError('Aufstellung je Halbzeit geht nur, wenn beide Halbzeiten gleich aufgebaut sind (z. B. EEEEDDEEEEDD).');
    const half = Number(data.half);
    const side = Number(data.side);
    if (![1, 2].includes(half) || ![0, 1].includes(side)) throw userError('Ungültige Halbzeit oder Mannschaft.');
    const teamId = side === 0 ? q('SELECT team_id FROM entrants WHERE id=?').get(f.entrant1_id)?.team_id
      : q('SELECT team_id FROM entrants WHERE id=?').get(f.entrant2_id)?.team_id;
    if (!teamId) throw userError('Die Mannschaften dieser Begegnung stehen noch nicht fest.');
    const team = q('SELECT name FROM teams WHERE id=?').get(teamId);
    const roster = new Set(q('SELECT player_id FROM team_players WHERE team_id=?').all(teamId).map((r) => r.player_id));
    const singles = (data.singles || []).map(Number);
    const doubles = (data.doubles || []).map((d) => (d || []).map(Number));
    if (singles.length !== plan.singles || singles.some((p) => !p)) throw userError(`Bitte alle ${plan.singles} Einzel-Positionen besetzen.`);
    if (new Set(singles).size !== singles.length) throw userError('Ein Spieler kann in einer Halbzeit nur ein Einzel spielen.');
    // Doppel dürfen noch leer sein (z. B. nach „In den Spielbericht übernehmen“), aber nicht halb besetzt
    while (doubles.length < plan.doubles) doubles.push([]);
    for (let j = 0; j < doubles.length; j++) {
      const d = doubles[j].filter(Boolean);
      if (d.length === 1) throw userError(`Doppel ${j + 1}: Bitte beide Spieler wählen oder beide leer lassen.`);
      doubles[j] = d;
    }
    if (doubles.length !== plan.doubles) throw userError(`Es gibt nur ${plan.doubles} Doppel pro Halbzeit.`);
    if (doubles.some((d) => d.length === 2 && d[0] === d[1])) throw userError('Ein Doppel braucht zwei verschiedene Spieler.');
    const inDoubles = doubles.flat();
    if (new Set(inDoubles).size !== inDoubles.length) throw userError('Ein Spieler kann in einer Halbzeit nur ein Doppel spielen.');
    if (![...singles, ...inDoubles].every((p) => roster.has(p))) throw userError(`Ein Spieler gehört nicht zur Mannschaft ${team.name}.`);
    const squad = squadOf(fxId, side);
    if (squad && ![...singles, ...inDoubles].every((p) => squad.includes(p))) throw userError(`Ein Spieler steht nicht im Spieltagskader von ${team.name}.`);
    const lineup = { singles, doubles };
    // Spiele dieser Halbzeit in Reihenfolge; Nummern laufen 1 … 2 × Halbzeitgröße
    const games = gamesOf(fxId).filter((g) => g.game_no > (half - 1) * plan.size && g.game_no <= half * plan.size);
    const counter = { single: 0, double: 0 };
    const changes = games.map((g) => {
      const k = counter[g.kind]++;
      const ps = lineupPlayers(lineup, g.kind, k, half, side, plan);
      return { g, ps };
    });
    // Begonnene Spiele dürfen sich nicht mehr ändern
    for (const { g, ps } of changes) {
      const cur = side === 0 ? [g.a1, g.a2] : [g.b1, g.b2];
      const same = !ps.length || (ps.every((p, i) => cur[i] === p) && (ps.length === 2 || !cur[1]));
      if (g.status === 'live' || g.status === 'finished') {
        if (!same) throw userError(`Spiel ${g.game_no} hat bereits begonnen – dort kann die Aufstellung nicht mehr geändert werden.`);
      }
    }
    tx(db, () => {
      q(`INSERT INTO fixture_lineups (fixture_id, half, side, data) VALUES (?,?,?,?)
         ON CONFLICT(fixture_id, half, side) DO UPDATE SET data=excluded.data`).run(fxId, half, side, JSON.stringify(lineup));
      for (const { g, ps } of changes) {
        if (g.status === 'live' || g.status === 'finished') continue;
        const cols = side === 0 ? 'a1=?, a2=?' : 'b1=?, b2=?';
        q(`UPDATE games SET ${cols} WHERE id=?`).run(ps[0] ?? null, ps[1] ?? null, g.id);
        const n = q('SELECT * FROM games WHERE id=?').get(g.id);
        q('UPDATE games SET status=? WHERE id=?').run(n.a1 && n.b1 ? 'pending' : 'waiting', g.id);
        if (n.marker_locked && [n.a1, n.a2, n.b1, n.b2].includes(n.marker_id)) q('UPDATE games SET marker_locked=0 WHERE id=?').run(g.id);
        if (n.a1 && n.b1) assignMarker(g.id);
      }
      syncFixture(fxId);
      replanBusyMarkers(0);
    });
    for (const { g } of changes) emitGame(g.id);
    events.emit('boards');
    return { lineups: fixtureLineups(fxId), games: gamesOf(fxId).map((g) => getGame(g.id)) };
  }

  /** Spielstand neu berechnen, in die Zeile schreiben und Begegnung aktualisieren. */
  function syncGame(id) {
    const g = q('SELECT * FROM games WHERE id=?').get(id);
    const visits = q('SELECT * FROM visits WHERE game_id=? ORDER BY id').all(id);
    const st = computeState(g, visits);
    // laufend ab dem ersten Wurf oder schon ab „Spiel starten“ am Tablet (opened)
    const begun = visits.length > 0 || (g.opened && g.a1 && g.b1 && g.board_id);
    const status = st.finished ? 'finished' : begun ? 'live' : g.a1 && g.b1 ? 'pending' : 'waiting';
    const tot = [0, 1].map((i) => visits.filter((v) => v.slot === i)
      .reduce((a, v) => ({ points: a.points + (v.bust ? 0 : v.score), darts: a.darts + v.darts }), { points: 0, darts: 0 }));
    q(`UPDATE games SET status=?, legs1=?, legs2=?, winner_side=?, points1=?, darts1=?, points2=?, darts2=?,
          started_at=CASE WHEN ?>0 THEN COALESCE(started_at, datetime('now')) ELSE NULL END,
          finished_at=CASE WHEN ?=1 THEN COALESCE(finished_at, datetime('now')) ELSE NULL END
       WHERE id=?`).run(status, st.players[0].legsWon, st.players[1].legsWon, st.finished ? st.winner : null,
      tot[0].points, tot[0].darts, tot[1].points, tot[1].darts, begun ? 1 : 0, st.finished ? 1 : 0, id);
    if (g.fixture_id) syncFixture(g.fixture_id);
    // Spiel beginnt, endet oder wird zurückgesetzt: Die nächsten Spiele an den Boards ändern sich –
    // geplante Schreiber prüfen (beschäftigt? jetzt jemand Passenderes frei?)
    if (status !== g.status) replanBusyMarkers(id);
  }

  function emitGame(id) {
    events.emit('game', id);
    const g = q('SELECT f.competition_id FROM games g LEFT JOIN fixtures f ON f.id=g.fixture_id WHERE g.id=?').get(id);
    if (g && g.competition_id) events.emit('competition', g.competition_id);
  }

  const lastVisitId = (g) => (g.visits.length ? g.visits[g.visits.length - 1].id : 0);

  /**
   * Aufnahme eintragen.
   * client_id: eindeutige ID vom Gerät → doppelte Übertragung wird ignoriert.
   * base: letzte Aufnahme-ID, die das Gerät kannte → sonst 409 Konflikt.
   */
  function addVisit(id, input) {
    const clientId = input.client_id ? String(input.client_id).slice(0, 64) : null;
    if (clientId && q('SELECT id FROM visits WHERE game_id=? AND client_id=?').get(id, clientId)) return getGame(id);
    const result = tx(db, () => {
      const g = getGame(id);
      if (g.status === 'waiting') throw userError(g.needs_lineup ? 'Bitte zuerst die Aufstellung eintragen.' : 'Dieses Spiel kann noch nicht gespielt werden.');
      if (input.base != null && Number(input.base) !== lastVisitId(g)) throw conflict('Das Spiel wurde inzwischen auf einem anderen Gerät geändert.');
      if (!g.visits.length) ensureMarker(id);
      const v = buildVisit(g, g.state, input);
      const thrower = validThrower(g, v.slot, input.thrower);
      q('INSERT INTO visits (game_id, leg, slot, score, darts, bust, bull, bull_finish, client_id, thrower) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, v.leg, v.slot, v.score, v.darts, v.bust, v.bull ? 1 : 0, v.bull_finish ? 1 : 0, clientId, thrower);
      syncGame(id);
      return getGame(id);
    });
    emitGame(id);
    return result;
  }

  /**
   * Letzte Aufnahme löschen. expect / expectClient: ID bzw. Geräte-ID der Aufnahme,
   * die das Gerät löschen will. Existiert sie nicht (mehr), ist nichts zu tun.
   */
  function undoVisit(id, { expect, expectClient } = {}) {
    if (expectClient) {
      const row = q('SELECT id FROM visits WHERE game_id=? AND client_id=?').get(id, String(expectClient));
      if (!row) return getGame(id);
      expect = row.id;
    } else if (expect != null && expect !== '') {
      if (!q('SELECT id FROM visits WHERE game_id=? AND id=?').get(id, Number(expect))) return getGame(id);
    }
    const result = tx(db, () => {
      getGame(id);
      const cur = q('SELECT manual_legs1 FROM games WHERE id=?').get(id);
      if (cur && cur.manual_legs1 != null) throw userError('Das Ergebnis wurde von der Turnierleitung eingetragen – Änderungen nur in der Verwaltung.');
      const last = q('SELECT id FROM visits WHERE game_id=? ORDER BY id DESC LIMIT 1').get(id);
      if (!last) throw userError('Keine Aufnahme zum Rückgängigmachen.');
      if (expect != null && expect !== '' && last.id !== Number(expect)) throw conflict('Das Spiel wurde inzwischen auf einem anderen Gerät geändert.');
      q('DELETE FROM visits WHERE id=?').run(last.id);
      syncGame(id);
      return getGame(id);
    });
    emitGame(id);
    return result;
  }

  /** Doppel: Werfer einer Aufnahme prüfen – muss zur Seite gehören, sonst null (= nach der Wurfreihenfolge). */
  function validThrower(g, slot, playerId) {
    if (playerId == null || playerId === '' || g.kind !== 'double') return null;
    const pid = Number(playerId);
    const side = slot === 0 ? [g.a1, g.a2] : [g.b1, g.b2];
    if (!side.includes(pid)) throw userError('Dieser Spieler steht nicht in diesem Doppel.');
    return pid;
  }

  /** Doppel: nachträglich festlegen, wer eine Aufnahme geworfen hat (Tablet fragt bei 180, 171er, Highfinish, Bullfinish). */
  function setThrower(id, { client_id: clientId, visit_id: visitId, player_id: playerId }) {
    const g = getGame(id);
    const v = clientId
      ? q('SELECT * FROM visits WHERE game_id=? AND client_id=?').get(id, String(clientId))
      : q('SELECT * FROM visits WHERE game_id=? AND id=?').get(id, Number(visitId));
    if (!v) throw notFound('Aufnahme');
    q('UPDATE visits SET thrower=? WHERE id=?').run(validThrower(g, v.slot, playerId), v.id);
    emitGame(id);
    return getGame(id);
  }

  /** Checkout nachträglich als Bull-Finish markieren (Tablet: „Mit Bull gecheckt?“). */
  function setBullFinish(id, { client_id: clientId, visit_id: visitId, value = 1 }) {
    const v = clientId
      ? q('SELECT * FROM visits WHERE game_id=? AND client_id=?').get(id, String(clientId))
      : q('SELECT * FROM visits WHERE game_id=? AND id=?').get(id, Number(visitId));
    if (!v) throw notFound('Aufnahme');
    q('UPDATE visits SET bull_finish=? WHERE id=?').run(value ? 1 : 0, v.id);
    emitGame(id);
    return getGame(id);
  }

  // =====================================================================
  // Statistiken (öffentlich)
  // =====================================================================
  /** Spieldetails ohne Geräte-IDs: Statistik je Seite und jedes Leg. */
  function gameDetail(id) {
    const g = getGame(id);
    const legs = g.state.legs.map((l) => {
      const fin = l.visits[l.visits.length - 1];
      const raw = fin && g.visits.find((v) => v.id === fin.id);
      return {
        number: l.number, starter: l.starter, winner: l.winner, bull: !!l.bull,
        darts: [0, 1].map((i) => l.visits.filter((v) => v.slot === i).reduce((n, v) => n + v.darts, 0)),
        finish: l.winner != null && !l.bull ? fin.score : null,
        bullFinish: !!(raw && raw.bull_finish),
        visits: l.visits.map((v) => ({ slot: v.slot, score: v.score, bust: v.bust, remaining: v.remaining, darts: v.darts, bull: !!v.bull })),
      };
    });
    const { visits, ...rest } = g;
    // Highlights des Spiels (wie in den Bestleistungen), für die Liste im Spiel-Fenster
    const r = recordsOf([q('SELECT * FROM games WHERE id=?').get(id)]);
    const highlights = ['highscore', 'highfinish', 'bullfinish', 'shortgame'].flatMap((kind) => r[kind].map((e) => ({ kind, value: e.value, side: e.side, name: e.name })));
    return { ...rest, legs, highlights };
  }

  /** Öffentliche Liste der gestarteten Wettbewerbe. */
  function publicCompetitions() {
    return listCompetitions().filter((c) => c.status !== 'draft');
  }

  function publicCompetition(id) {
    const c = getCompetition(id);
    if (c.status === 'draft') throw notFound('Wettbewerb');
    // Highlights je Spiel und Seite (Stern in der Spieleliste und im K.-o.-Baum, Nutzerwunsch 17.12.2026)
    const r = records(id);
    const byGame = new Map();
    for (const kind of ['highscore', 'highfinish', 'bullfinish', 'shortgame']) {
      for (const e of r[kind]) {
        if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
        byGame.get(e.game_id).push({ kind, value: e.value, side: e.side, name: e.name });
      }
    }
    for (const f of c.fixtures) for (const g of f.games) g.highlights = byGame.get(g.id) || [];
    return c;
  }

  /**
   * Bestleistungen eines Wettbewerbs:
   *  shortgame  – gewonnene Legs mit 9–18 Darts
   *  highscore  – Aufnahmen 171, 174, 177, 180
   *  highfinish – Checkouts ab 100
   *  bullfinish – Checkouts mit dem letzten Dart im Bull
   * Im Doppel zählt der Spieler, der geworfen hat.
   */
  function records(compId) {
    getComp(compId);
    return recordsOf(q(`SELECT g.* FROM games g JOIN fixtures f ON f.id=g.fixture_id WHERE f.competition_id=? AND g.status IN ('live','finished')`).all(compId));
  }

  /** Highlights einer Begegnung (Spielbericht, z. B. zum Übertragen nach 3K): wie die Bestleistungen, mit Spiel-Nr. und Seite. */
  function fixtureHighlights(fxId) {
    if (!getFx(fxId)) throw notFound('Begegnung');
    return recordsOf(q(`SELECT * FROM games WHERE fixture_id=? AND status IN ('live','finished') ORDER BY game_no`).all(fxId));
  }

  function recordsOf(games) {
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const out = { shortgame: [], highscore: [], highfinish: [], bullfinish: [] };
    for (const g of games) {
      const visits = q('SELECT * FROM visits WHERE game_id=? ORDER BY id').all(g.id);
      const sides = [[g.a1, g.a2].filter(Boolean), [g.b1, g.b2].filter(Boolean)];
      // Werfer je Aufnahme (Doppel: Partner wechseln sich ab, im nächsten Leg beginnt der andere)
      const perLegCount = new Map();
      const legDarts = new Map();
      for (const v of visits) {
        if (v.bull) continue;
        const key = `${v.leg}:${v.slot}`;
        const k = perLegCount.get(key) || 0;
        perLegCount.set(key, k + 1);
        legDarts.set(key, (legDarts.get(key) || 0) + v.darts);
        const s = sides[v.slot];
        // Werfer: am Tablet ausgewählt (Doppel-Highlights), sonst nach der Wurfreihenfolge
        const pid = s.length > 1 ? (s.includes(v.thrower) ? v.thrower : s[(k + v.leg - 1) % 2]) : s[0];
        const entry = { player_id: pid, name: names.get(pid), game_id: g.id, game_no: g.game_no, side: v.slot };
        if (!v.bust && v.score >= 171) out.highscore.push({ ...entry, value: v.score });
        const finished = !v.bust && visits.filter((x) => x.leg === v.leg && x.slot === v.slot && x.id <= v.id && !x.bust).reduce((n, x) => n + x.score, 0) === g.start_score;
        if (finished) {
          if (v.score >= 100) out.highfinish.push({ ...entry, value: v.score });
          if (v.bull_finish) out.bullfinish.push({ ...entry, value: v.score });
          const dartsUsed = legDarts.get(key);
          if (dartsUsed <= 18) {
            const team = sides[v.slot];
            out.shortgame.push({ player_id: team[0], name: team.map((p) => names.get(p)).join(' / '), game_id: g.id, game_no: g.game_no, side: v.slot, value: dartsUsed });
          }
        }
      }
    }
    out.highscore.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.highfinish.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.bullfinish.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    out.shortgame.sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
    return out;
  }

  /**
   * Spielerstatistik eines Wettbewerbs (Rangliste). phase: 'alle' | 'gruppe' | 'ko'.
   * Im Doppel zählen Aufnahmen für den Spieler, der geworfen hat; Spiele/Siege für beide Partner.
   */
  function playerStats(compId, phase = 'alle') {
    const c = getComp(compId);
    const stages = phase === 'gruppe' ? ['group', 'league'] : phase === 'ko' ? ['ko', 'consolation'] : ['group', 'league', 'ko', 'consolation'];
    const games = q(`SELECT g.* FROM games g JOIN fixtures f ON f.id=g.fixture_id
      WHERE f.competition_id=? AND f.stage IN (${stages.map(() => '?').join(',')}) AND g.status IN ('live','finished')`).all(compId, ...stages);
    const names = new Map(q('SELECT id, name FROM players').all().map((p) => [p.id, p.name]));
    const stats = new Map();
    const get = (pid) => {
      if (!stats.has(pid)) {
        stats.set(pid, { player_id: pid, name: names.get(pid), games: 0, won: 0, legsWon: 0, legsLost: 0, points: 0, darts: 0,
          f9Points: 0, f9Darts: 0, count180: 0, count171: 0, count140: 0, count100: 0, highFinish: 0, bestLeg: null, checkouts: 0, attempts: 0 });
      }
      return stats.get(pid);
    };
    for (const g of games) {
      const sides = [[g.a1, g.a2].filter(Boolean), [g.b1, g.b2].filter(Boolean)];
      if (g.status === 'finished') {
        sides.forEach((s, i) => s.forEach((pid) => {
          const st = get(pid);
          st.games++;
          if (g.winner_side === i) st.won++;
          st.legsWon += i === 0 ? g.legs1 : g.legs2;
          st.legsLost += i === 0 ? g.legs2 : g.legs1;
        }));
      }
      const visits = q('SELECT * FROM visits WHERE game_id=? ORDER BY id').all(g.id);
      const rem = new Map();
      const count = new Map();
      const legDarts = new Map();
      for (const v of visits) {
        if (v.bull) continue;
        const key = `${v.leg}:${v.slot}`;
        const before = rem.has(key) ? rem.get(key) : g.start_score;
        const k = count.get(key) || 0;
        count.set(key, k + 1);
        legDarts.set(key, (legDarts.get(key) || 0) + v.darts);
        const s = sides[v.slot];
        const pid = s.length > 1 ? (s.includes(v.thrower) ? v.thrower : s[(k + v.leg - 1) % 2]) : s[0];
        const st = get(pid);
        const pts = v.bust ? 0 : v.score;
        rem.set(key, before - pts);
        st.points += pts;
        st.darts += v.darts;
        // First 9: die ersten drei eigenen Aufnahmen des Spielers im Leg
        const own = s.length > 1 ? Math.floor(k / 2) : k;
        if (own < 3) { st.f9Points += pts; st.f9Darts += v.darts; }
        // Jede Aufnahme zählt in genau einem Bereich: 180 · 171–179 · 140–170 · 100–139
        if (pts === 180) st.count180++;
        else if (pts >= 171) st.count171++;
        else if (pts >= 140) st.count140++;
        else if (pts >= 100) st.count100++;
        if (Darts.isCheckoutPossible(before, !!g.double_out)) st.attempts++;
        if (!v.bust && before - pts === 0) {
          st.checkouts++;
          st.highFinish = Math.max(st.highFinish, pts);
          const d = legDarts.get(key);
          for (const p of s) { const ps = get(p); if (ps.bestLeg === null || d < ps.bestLeg) ps.bestLeg = d; }
        }
      }
    }
    const r1 = (n) => Math.round(n * 10) / 10;
    return [...stats.values()]
      .map((s) => ({
        player_id: s.player_id, name: s.name, games: s.games, won: s.won, legsWon: s.legsWon, legsLost: s.legsLost,
        average: s.darts ? r1((s.points / s.darts) * 3) : 0,
        first9: s.f9Darts ? r1((s.f9Points / s.f9Darts) * 3) : 0,
        count180: s.count180, count171: s.count171, count140: s.count140, count100: s.count100,
        highFinish: s.highFinish, bestLeg: s.bestLeg, checkouts: s.checkouts, attempts: s.attempts,
        checkoutRate: s.attempts ? r1((s.checkouts / s.attempts) * 100) : 0, darts: s.darts,
      }))
      .sort((a, b) => b.average - a.average || b.won - a.won || a.name.localeCompare(b.name, 'de'));
  }

  // =====================================================================
  // Einstellungen (Fernseher)
  // =====================================================================
  /**
   * Fernseher: Link für Ligaspiele bei 3K Live (oder einer anderen externen Live-Seite).
   * extern_on: Auswahl am Fernseher anbieten (Nutzerwunsch 15.12.2026); aus = /tv zeigt sofort die Turnier-Live-Ansicht.
   * Ohne gespeicherten Wert gilt „aus“ (Nutzerwunsch: standardmäßig erst einmal aus).
   */
  function tvSettings() {
    const row = (k) => q('SELECT value FROM settings WHERE key=?').get(k);
    const get = (k) => (row(k) || {}).value || '';
    return {
      extern_on: (row('tv_extern_on') || {}).value === '1',
      extern_url: get('tv_extern_url'), extern_label: get('tv_extern_label') || 'Ligaspiel (3K Live)', public_url: get('public_url'),
    };
  }

  /**
   * Internetadresse, unter der Live und Statistiken von außen erreichbar sind (z. B. über einen Cloudflare-Tunnel).
   * Der QR-Code auf den Tablets zeigt dann dorthin statt auf die Adresse im Vereinsheim. Leer = Adresse im Vereinsheim.
   */
  function savePublicUrl(data) {
    let url = String(data.public_url || '').trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (url && !/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s]*)?$/i.test(url)) throw userError('Bitte eine Adresse wie https://dart.meinverein.de eintragen.');
    q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('public_url', url);
    events.emit('tv');
    return tvSettings();
  }

  function saveTvSettings(data) {
    const url = String(data.extern_url || '').trim();
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw userError('Bitte einen vollständigen Link eintragen, der mit https:// beginnt.');
    const label = String(data.extern_label || '').trim().slice(0, 40);
    const put = q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    put.run('tv_extern_url', url);
    put.run('tv_extern_label', label);
    if (data.extern_on !== undefined) put.run('tv_extern_on', data.extern_on ? '1' : '0');
    events.emit('tv');
    return tvSettings();
  }

  /**
   * Ergebnis von Hand eintragen (Turnierleitung), z. B. wenn ein Spieler weg muss.
   * legs1/legs2 = gewonnene Legs je Seite; eine Seite muss die nötigen Legs haben.
   * Bereits geworfene Aufnahmen bleiben für die Statistik erhalten.
   */
  function setResult(id, { legs1, legs2 } = {}) {
    const g = getGame(id);
    if (!g.fixture_id) throw userError('Ergebnisse lassen sich nur bei Turnier- und Ligaspielen eintragen.');
    if (!g.a1 || !g.b1) throw userError('Die Spieler dieses Spiels stehen noch nicht fest.');
    const l1 = Number(legs1);
    const l2 = Number(legs2);
    const need = g.legs_to_win;
    if (![l1, l2].every((n) => Number.isInteger(n) && n >= 0)) throw userError('Bitte die Legs als ganze Zahlen eintragen.');
    const draw = g.draw_ok && l1 === need - 1 && l2 === need - 1;
    const ok = g.draw_ok ? draw || (l1 === need && l2 === 0) || (l2 === need && l1 === 0) : (l1 === need && l2 < need) || (l2 === need && l1 < need);
    if (!ok) {
      throw userError(g.draw_ok ? `Ungültiges Ergebnis: Best of 2 endet ${need}:0, 0:${need} oder ${need - 1}:${need - 1}.`
        : `Ungültiges Ergebnis: Eine Seite braucht genau ${need} Leg${need > 1 ? 's' : ''} (Best of ${2 * need - 1}).`);
    }
    const result = tx(db, () => {
      q('UPDATE games SET manual_legs1=?, manual_legs2=? WHERE id=?').run(l1, l2, id);
      syncGame(id);
      return getGame(id);
    });
    emitGame(id);
    events.emit('boards');
    return result;
  }

  // =====================================================================
  // Rückzug: Spieler (bzw. Paar/Mannschaft) verlässt das Turnier
  //   Alle offenen und künftigen Spiele gewinnt der Gegner kampflos (laufende: mit dem bisherigen Stand
  //   des Zurückgezogenen). In Tabellen steht er hinten, wenn er während der Gruppenphase/Liga zurückzieht.
  // =====================================================================
  function withdrawnPlayers(compId) {
    return q('SELECT * FROM entrants WHERE competition_id=? AND withdrawn>0').all(compId).flatMap(entrantPlayers);
  }

  function walkoverIfWithdrawn(fxId) {
    const f = getFx(fxId);
    if (!f || !['pending', 'live'].includes(f.status) || f.entrant1_id == null || f.entrant2_id == null) return;
    const w = (eid) => (q('SELECT withdrawn FROM entrants WHERE id=?').get(eid)?.withdrawn || 0) > 0;
    const out1 = w(f.entrant1_id);
    const out2 = w(f.entrant2_id);
    if (!out1 && !out2) return;
    const loser = out1 ? 0 : 1; // haben beide zurückgezogen, kommt Teilnehmer 2 weiter
    for (const g of gamesOf(fxId)) {
      if (g.status === 'finished') continue;
      const need = g.legs_to_win;
      const kept = Math.min(loser === 0 ? g.legs1 : g.legs2, need - 1);
      const legs = loser === 0 ? [kept, need] : [need, kept];
      q('UPDATE games SET manual_legs1=?, manual_legs2=?, walkover=1 WHERE id=?').run(legs[0], legs[1], g.id);
      syncGame(g.id);
    }
  }

  function withdrawEntrant(compId, entrantId) {
    const c = getComp(compId);
    if (c.status !== 'running') throw userError('Zurückziehen geht nur bei einem laufenden Wettbewerb.');
    const e = q('SELECT * FROM entrants WHERE id=? AND competition_id=?').get(entrantId, compId);
    if (!e) throw notFound('Teilnehmer');
    if (e.withdrawn) throw userError('Hat bereits zurückgezogen.');
    // Nach abgeschlossener Gruppenphase bleibt die Gruppentabelle, wie sie ist (K.-o.-Plätze sind schon vergeben)
    const groupFx = fixtureRows(`WHERE f.competition_id=? AND f.stage='group'`, compId);
    const groupsDone = groupFx.length > 0 && groupFx.every((f) => f.status === 'finished');
    tx(db, () => {
      q('UPDATE entrants SET withdrawn=? WHERE id=?').run(groupsDone ? 2 : 1, entrantId);
      for (const f of fixtureRows(`WHERE f.competition_id=? AND (f.entrant1_id=? OR f.entrant2_id=?) AND f.status IN ('pending','live') ORDER BY f.id`, compId, entrantId, entrantId)) {
        walkoverIfWithdrawn(f.id);
      }
      // Wo er als Schreiber eingeteilt war, schreibt jemand anderes (auch wenn von Hand gesetzt)
      const players = entrantPlayers(e);
      for (const g of q(`SELECT g.id, g.marker_id FROM games g JOIN fixtures f ON f.id=g.fixture_id
          WHERE f.competition_id=? AND g.status<>'finished'`).all(compId)) {
        if (players.includes(g.marker_id)) { q('UPDATE games SET marker_locked=0 WHERE id=?').run(g.id); assignMarker(g.id); }
      }
      replanBusyMarkers(0);
    });
    events.emit('competition', compId);
    events.emit('boards');
    return getCompetition(compId);
  }

  /** Rückzug zurücknehmen (z. B. versehentlich): kampflose Wertungen werden wieder entfernt, soweit möglich. */
  function reinstateEntrant(compId, entrantId) {
    const e = q('SELECT * FROM entrants WHERE id=? AND competition_id=?').get(entrantId, compId);
    if (!e) throw notFound('Teilnehmer');
    if (!e.withdrawn) throw userError('Hat nicht zurückgezogen.');
    tx(db, () => {
      q('UPDATE entrants SET withdrawn=0 WHERE id=?').run(entrantId);
      const games = q(`SELECT g.id, g.fixture_id FROM games g JOIN fixtures f ON f.id=g.fixture_id
        WHERE f.competition_id=? AND (f.entrant1_id=? OR f.entrant2_id=?) AND g.walkover=1 ORDER BY f.stage DESC, f.round DESC, g.id`).all(compId, entrantId, entrantId);
      for (const g of games) {
        q('UPDATE games SET manual_legs1=NULL, manual_legs2=NULL, walkover=0 WHERE id=?').run(g.id);
        syncGame(g.id);
      }
      // Hat der Gegner ebenfalls zurückgezogen, bleibt es bei der kampflosen Wertung
      for (const fx of new Set(games.map((g) => g.fixture_id))) walkoverIfWithdrawn(fx);
      replanBusyMarkers(0);
    });
    events.emit('competition', compId);
    events.emit('boards');
    return getCompetition(compId);
  }

  /** Von Hand eingetragenes Ergebnis wieder entfernen (Stand ergibt sich dann wieder aus den Aufnahmen). */
  function clearResult(id) {
    const g = getGame(id);
    if (g.manual_legs1 == null) throw userError('Für dieses Spiel wurde kein Ergebnis von Hand eingetragen.');
    const result = tx(db, () => {
      q('UPDATE games SET manual_legs1=NULL, manual_legs2=NULL, walkover=0 WHERE id=?').run(id);
      syncGame(id);
      return getGame(id);
    });
    emitGame(id);
    events.emit('boards');
    return result;
  }

  /**
   * Partie am Tablet abbrechen.
   * Freies Spiel: wird gelöscht. Wettbewerbsspiel: alle Aufnahmen weg, Board frei,
   * Spiel ist wieder offen und kann später neu gestartet werden.
   */
  function abortGame(id) {
    const g = getGame(id);
    if (g.status === 'finished') throw userError('Das Spiel ist bereits beendet. Zum Korrigieren „Letzte Aufnahme korrigieren“ nutzen.');
    if (!g.fixture_id) {
      q('DELETE FROM games WHERE id=?').run(id);
      events.emit('game', id);
      events.emit('boards');
      return { deleted: true };
    }
    const result = tx(db, () => {
      q('DELETE FROM visits WHERE game_id=?').run(id);
      q('UPDATE games SET board_id=NULL, opened=0 WHERE id=?').run(id);
      syncGame(id);
      return getGame(id);
    });
    emitGame(id);
    events.emit('boards');
    return result;
  }

  /** Alle freien Spiele ohne einen einzigen Wurf löschen (Aufräumen in der Verwaltung); liefert die Anzahl. */
  function deleteIdleFriendlies() {
    const ids = q(`SELECT id FROM games WHERE fixture_id IS NULL AND status <> 'finished'
      AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.game_id = games.id)`).all().map((r) => r.id);
    for (const id of ids) q('DELETE FROM games WHERE id=?').run(id);
    for (const id of ids) events.emit('game', id);
    if (ids.length) events.emit('boards');
    return { deleted: ids.length };
  }

  function deleteGame(id) {
    const g = q('SELECT * FROM games WHERE id=?').get(id);
    if (!g) throw notFound('Spiel');
    if (g.fixture_id) throw userError('Spiele eines Wettbewerbs können nicht gelöscht werden.');
    q('DELETE FROM games WHERE id=?').run(id);
    events.emit('game', id);
  }

  return {
    listPlayers, getPlayer, savePlayer, deletePlayer,
    listTeams, getTeam, saveTeam, deleteTeam,
    listBoards, saveBoard, deleteBoard, liveNext,
    listCompetitions, getCompetition, saveCompetition, setEntrants, deleteCompetition, startCompetition,
    gameDetail, publicCompetitions, publicCompetition, records, playerStats, setBullFinish, setThrower,
    listGames, getGame, createFriendly, setBoard, setStarter, openGame, closeGame, setLineup, setMarker, addVisit, undoVisit, abortGame, setResult, clearResult, withdrawEntrant, reinstateEntrant, setHalfLineup, setSquad, swapHomeAway, fixtureHighlights, deleteGame, deleteIdleFriendlies, tvSettings, saveTvSettings, savePublicUrl,
  };
}

/** Ausbullen ab X Darts je Spieler (null = nie). */
function bullAfter(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 9 && n <= 300 ? n : null;
}

function parseGroupLegs(v) {
  if (!v) return {};
  try { const o = typeof v === 'string' ? JSON.parse(v) : v; return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}

function groupLetter(n) { return String.fromCharCode(64 + n); }

function roundName(round, rounds) {
  const left = rounds - round;
  if (left === 0) return 'Finale';
  if (left === 1) return 'Halbfinale';
  if (left === 2) return 'Viertelfinale';
  if (left === 3) return 'Achtelfinale';
  return `Runde ${round}`;
}

module.exports = { createService };
