'use strict';
/* Fachlogik: Spieler, Wettbewerbe, Matches, Aufnahmen. */
const { tx } = require('./db');
const { computeState, buildVisit, userError } = require('../shared/game');
const schedule = require('./schedule');

function createService(db, emitter) {
  // Events erst nach Abschluss der Transaktion ausliefern
  const events = { emit: (...args) => setImmediate(() => emitter.emit(...args)) };
  const q = (sql) => db.prepare(sql);
  const notFound = (what) => { const e = new Error(`${what} nicht gefunden.`); e.status = 404; return e; };

  // ---------- Spieler ----------
  function listPlayers() {
    return q(`SELECT p.*,
        (SELECT COUNT(*) FROM matches m WHERE m.status='finished' AND (m.player1_id=p.id OR m.player2_id=p.id)) AS played,
        (SELECT COUNT(*) FROM matches m WHERE m.status='finished' AND m.winner_id=p.id) AS won,
        (SELECT COALESCE(SUM(CASE WHEN m.player1_id=p.id THEN m.points1 ELSE m.points2 END),0) FROM matches m
           WHERE m.status IN ('finished','live') AND (m.player1_id=p.id OR m.player2_id=p.id)) AS pts,
        (SELECT COALESCE(SUM(CASE WHEN m.player1_id=p.id THEN m.darts1 ELSE m.darts2 END),0) FROM matches m
           WHERE m.status IN ('finished','live') AND (m.player1_id=p.id OR m.player2_id=p.id)) AS darts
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
    const nickname = (data.nickname || '').trim() || null;
    const club = (data.club || '').trim() || null;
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
    const used = q(`SELECT COUNT(*) AS n FROM matches WHERE (player1_id=? OR player2_id=?) AND status<>'waiting'`).get(id, id).n;
    if (used) throw userError('Spieler hat bereits Spiele und kann nicht gelöscht werden.');
    q('DELETE FROM players WHERE id=?').run(id);
    events.emit('players');
  }

  // ---------- Wettbewerbe ----------
  function listCompetitions() {
    return q(`SELECT c.*,
        (SELECT COUNT(*) FROM competition_players cp WHERE cp.competition_id=c.id) AS player_count,
        (SELECT COUNT(*) FROM matches m WHERE m.competition_id=c.id AND m.status IN ('pending','live','finished')) AS match_count,
        (SELECT COUNT(*) FROM matches m WHERE m.competition_id=c.id AND m.status='finished') AS finished_count
      FROM competitions c ORDER BY c.created_at DESC, c.id DESC`).all();
  }

  function getCompetition(id) {
    const c = q('SELECT * FROM competitions WHERE id=?').get(id);
    if (!c) throw notFound('Wettbewerb');
    const players = q(`SELECT p.*, cp.seed FROM competition_players cp JOIN players p ON p.id=cp.player_id
                       WHERE cp.competition_id=? ORDER BY cp.seed, p.name`).all(id);
    const matches = matchRows('WHERE m.competition_id=? ORDER BY m.round, m.position', id);
    const result = { ...c, players, matches };
    if (c.format === 'roundrobin') result.standings = schedule.standings(players, matches);
    if (c.format === 'ko') result.rounds = matches.reduce((n, m) => Math.max(n, m.round), 0);
    return result;
  }

  function saveCompetition(data, id) {
    const name = String(data.name || '').trim();
    if (!name) throw userError('Name ist erforderlich.');
    const kind = data.kind === 'league' ? 'league' : 'tournament';
    const format = kind === 'league' ? 'roundrobin' : (data.format === 'roundrobin' ? 'roundrobin' : 'ko');
    const startScore = [301, 501, 701].includes(Number(data.start_score)) ? Number(data.start_score) : 501;
    const legs = Math.min(Math.max(parseInt(data.legs_to_win, 10) || 3, 1), 21);
    const doubleOut = data.double_out === false || data.double_out === 0 || data.double_out === '0' ? 0 : 1;
    const doubleRound = data.double_round ? 1 : 0;
    const vals = [name, kind, format, doubleRound, startScore, legs, doubleOut, data.date || null, (data.location || '').trim() || null];
    if (id) {
      const c = q('SELECT * FROM competitions WHERE id=?').get(id);
      if (!c) throw notFound('Wettbewerb');
      if (c.status !== 'draft') {
        q('UPDATE competitions SET name=?, date=?, location=? WHERE id=?').run(name, vals[7], vals[8], id);
      } else {
        q(`UPDATE competitions SET name=?, kind=?, format=?, double_round=?, start_score=?, legs_to_win=?, double_out=?, date=?, location=? WHERE id=?`).run(...vals, id);
      }
    } else {
      id = Number(q(`INSERT INTO competitions (name, kind, format, double_round, start_score, legs_to_win, double_out, date, location)
                     VALUES (?,?,?,?,?,?,?,?,?)`).run(...vals).lastInsertRowid);
    }
    if (Array.isArray(data.playerIds)) setCompetitionPlayers(id, data.playerIds);
    events.emit('competition', id);
    return getCompetition(id);
  }

  function setCompetitionPlayers(id, playerIds) {
    const c = q('SELECT status FROM competitions WHERE id=?').get(id);
    if (!c) throw notFound('Wettbewerb');
    if (c.status !== 'draft') throw userError('Teilnehmer können nach dem Start nicht mehr geändert werden.');
    const ids = [...new Set(playerIds.map(Number))];
    tx(db, () => {
      q('DELETE FROM competition_players WHERE competition_id=?').run(id);
      const ins = q('INSERT INTO competition_players (competition_id, player_id, seed) VALUES (?,?,?)');
      ids.forEach((pid, i) => { getPlayer(pid); ins.run(id, pid, i + 1); });
    });
    events.emit('competition', id);
    return getCompetition(id);
  }

  function deleteCompetition(id) {
    q('DELETE FROM competitions WHERE id=?').run(id);
    events.emit('competition', id);
  }

  function startCompetition(id, { shuffle = false } = {}) {
    const c = getCompetition(id);
    if (c.status !== 'draft') throw userError('Wettbewerb wurde bereits gestartet.');
    let ids = c.players.map((p) => p.id);
    if (ids.length < 2) throw userError('Mindestens 2 Teilnehmer erforderlich.');
    if (shuffle) ids = shuffled(ids);

    tx(db, () => {
      const ins = q(`INSERT INTO matches (competition_id, round, position, player1_id, player2_id, status, start_score, legs_to_win, double_out)
                     VALUES (?,?,?,?,?,?,?,?,?)`);
      const plan = c.format === 'ko' ? schedule.knockout(ids) : schedule.roundRobin(ids, !!c.double_round);
      for (const m of plan.matches) {
        const status = m.player1 && m.player2 ? 'pending' : 'waiting';
        ins.run(id, m.round, m.position, m.player1, m.player2, status, c.start_score, c.legs_to_win, c.double_out);
      }
      if (c.format === 'ko') {
        // Freilose der ersten Runde direkt weiterleiten
        for (const m of q(`SELECT * FROM matches WHERE competition_id=? AND round=1`).all(id)) {
          if ((m.player1_id == null) !== (m.player2_id == null)) {
            const w = m.player1_id ?? m.player2_id;
            q(`UPDATE matches SET status='bye', winner_id=? WHERE id=?`).run(w, m.id);
            advance({ ...m, winner_id: w });
          }
        }
      }
      q(`UPDATE competitions SET status='running' WHERE id=?`).run(id);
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

  function nextMatchOf(m) {
    return q(`SELECT * FROM matches WHERE competition_id=? AND round=? AND position=?`)
      .get(m.competition_id, m.round + 1, Math.floor(m.position / 2));
  }

  /** K.-o.: Sieger in die nächste Runde eintragen. */
  function advance(m) {
    const next = nextMatchOf(m);
    if (!next) return;
    const col = m.position % 2 === 0 ? 'player1_id' : 'player2_id';
    q(`UPDATE matches SET ${col}=? WHERE id=?`).run(m.winner_id, next.id);
    const updated = q('SELECT * FROM matches WHERE id=?').get(next.id);
    if (updated.player1_id && updated.player2_id && updated.status === 'waiting') {
      q(`UPDATE matches SET status='pending' WHERE id=?`).run(next.id);
    }
    events.emit('match', next.id);
  }

  /** K.-o.: Sieger nach Undo wieder aus der nächsten Runde entfernen. */
  function retract(m) {
    const next = nextMatchOf(m);
    if (!next) return;
    const n = q('SELECT COUNT(*) AS n FROM visits WHERE match_id=?').get(next.id).n;
    if (n) throw userError('Das Folgespiel hat bereits begonnen – Korrektur nicht möglich.');
    const col = m.position % 2 === 0 ? 'player1_id' : 'player2_id';
    q(`UPDATE matches SET ${col}=NULL, status='waiting' WHERE id=?`).run(next.id);
    events.emit('match', next.id);
  }

  function updateCompetitionStatus(compId) {
    if (!compId) return;
    const open = q(`SELECT COUNT(*) AS n FROM matches WHERE competition_id=? AND status IN ('waiting','pending','live')`).get(compId).n;
    q(`UPDATE competitions SET status=? WHERE id=? AND status<>'draft'`).run(open ? 'running' : 'finished', compId);
  }

  // ---------- Matches ----------
  function matchRows(where, ...params) {
    return q(`SELECT m.*, p1.name AS player1_name, p1.nickname AS player1_nick, p2.name AS player2_name, p2.nickname AS player2_nick,
                     c.name AS competition_name, c.kind AS competition_kind
              FROM matches m
              LEFT JOIN players p1 ON p1.id=m.player1_id
              LEFT JOIN players p2 ON p2.id=m.player2_id
              LEFT JOIN competitions c ON c.id=m.competition_id ${where}`).all(...params);
  }

  function listMatches({ status } = {}) {
    const statuses = (status || 'pending,live').split(',').map((s) => s.trim()).filter(Boolean);
    const ph = statuses.map(() => '?').join(',');
    return matchRows(`WHERE m.status IN (${ph}) ORDER BY CASE m.status WHEN 'live' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
                      CASE WHEN m.status='finished' THEN m.finished_at END DESC,
                      CASE WHEN m.status='live' THEN m.started_at END,
                      m.round, m.competition_id IS NULL, m.competition_id, m.position, m.id`, ...statuses);
  }

  function getMatch(id) {
    const m = matchRows('WHERE m.id=?', id)[0];
    if (!m) throw notFound('Spiel');
    const visits = q('SELECT id, leg, slot, score, darts, bust, client_id FROM visits WHERE match_id=? ORDER BY id').all(id);
    return { ...m, visits, state: computeState(m, visits) };
  }

  function createFriendly(data) {
    const p1 = Number(data.player1_id);
    const p2 = Number(data.player2_id);
    if (!p1 || !p2 || p1 === p2) throw userError('Bitte zwei verschiedene Spieler wählen.');
    getPlayer(p1); getPlayer(p2);
    const startScore = [301, 501, 701].includes(Number(data.start_score)) ? Number(data.start_score) : 501;
    const legs = Math.min(Math.max(parseInt(data.legs_to_win, 10) || 3, 1), 21);
    const doubleOut = data.double_out === false || data.double_out === 0 ? 0 : 1;
    const id = Number(q(`INSERT INTO matches (player1_id, player2_id, status, start_score, legs_to_win, double_out)
                         VALUES (?,?,'pending',?,?,?)`).run(p1, p2, startScore, legs, doubleOut).lastInsertRowid);
    events.emit('match', id);
    return getMatch(id);
  }

  function setBoard(id, board) {
    q('UPDATE matches SET board=? WHERE id=?').run((board || '').trim() || null, id);
    events.emit('match', id);
    return getMatch(id);
  }

  /** Spielstand neu berechnen und in die Match-Zeile schreiben. */
  function syncMatch(id) {
    const m = q('SELECT * FROM matches WHERE id=?').get(id);
    const visits = q('SELECT * FROM visits WHERE match_id=? ORDER BY id').all(id);
    const st = computeState(m, visits);
    const wasFinished = m.status === 'finished';
    const status = st.finished ? 'finished' : visits.length ? 'live' : 'pending';
    const winnerId = st.finished ? (st.winner === 0 ? m.player1_id : m.player2_id) : null;
    const tot = [0, 1].map((i) => visits.filter((v) => v.slot === i)
      .reduce((a, v) => ({ points: a.points + (v.bust ? 0 : v.score), darts: a.darts + v.darts }), { points: 0, darts: 0 }));

    if (wasFinished && !st.finished && m.competition_id && m.round) {
      const c = q('SELECT format FROM competitions WHERE id=?').get(m.competition_id);
      if (c && c.format === 'ko') retract(m);
    }
    q(`UPDATE matches SET status=?, legs1=?, legs2=?, winner_id=?, points1=?, darts1=?, points2=?, darts2=?,
          started_at=CASE WHEN ?>0 THEN COALESCE(started_at, datetime('now')) ELSE NULL END,
          finished_at=CASE WHEN ?=1 THEN COALESCE(finished_at, datetime('now')) ELSE NULL END
       WHERE id=?`).run(status, st.players[0].legsWon, st.players[1].legsWon, winnerId,
      tot[0].points, tot[0].darts, tot[1].points, tot[1].darts, visits.length, st.finished ? 1 : 0, id);

    if (st.finished && !wasFinished && m.competition_id) {
      const c = q('SELECT format FROM competitions WHERE id=?').get(m.competition_id);
      if (c && c.format === 'ko') advance({ ...m, winner_id: winnerId });
    }
    updateCompetitionStatus(m.competition_id);
  }

  function conflict() {
    const e = new Error('Das Spiel wurde inzwischen auf einem anderen Gerät geändert.');
    e.status = 409;
    return e;
  }

  /** ID der letzten Aufnahme (0 = keine) – Basis für Konflikterkennung. */
  function lastVisitId(m) { return m.visits.length ? m.visits[m.visits.length - 1].id : 0; }

  /**
   * Aufnahme eintragen.
   * input.client_id: eindeutige ID vom Gerät → doppelte Übertragung wird ignoriert.
   * input.base: letzte Aufnahme-ID, die das Gerät kannte → sonst 409 Konflikt.
   */
  function addVisit(id, input) {
    const clientId = input.client_id ? String(input.client_id).slice(0, 64) : null;
    if (clientId) {
      const dup = q('SELECT id FROM visits WHERE match_id=? AND client_id=?').get(id, clientId);
      if (dup) return getMatch(id);
    }
    const result = tx(db, () => {
      const m = getMatch(id);
      if (m.status === 'waiting' || m.status === 'bye') throw userError('Dieses Spiel kann noch nicht gespielt werden.');
      if (input.base != null && Number(input.base) !== lastVisitId(m)) throw conflict();
      const v = buildVisit(m, m.state, input);
      q('INSERT INTO visits (match_id, leg, slot, score, darts, bust, client_id) VALUES (?,?,?,?,?,?,?)').run(id, v.leg, v.slot, v.score, v.darts, v.bust, clientId);
      syncMatch(id);
      return getMatch(id);
    });
    events.emit('match', id);
    if (result.competition_id) events.emit('competition', result.competition_id);
    return result;
  }

  /**
   * Letzte Aufnahme löschen.
   * expect / expectClient: ID bzw. Geräte-ID der Aufnahme, die das Gerät löschen will.
   * Existiert sie nicht (mehr), ist nichts zu tun (Wiederholung nach Verbindungsabbruch).
   * Ist sie nicht die letzte Aufnahme, gibt es einen Konflikt (409).
   */
  function undoVisit(id, { expect, expectClient } = {}) {
    if (expectClient) {
      const row = q('SELECT id FROM visits WHERE match_id=? AND client_id=?').get(id, String(expectClient));
      if (!row) return getMatch(id);
      expect = row.id;
    } else if (expect != null && expect !== '') {
      const exists = q('SELECT id FROM visits WHERE match_id=? AND id=?').get(id, Number(expect));
      if (!exists) return getMatch(id);
    }
    const result = tx(db, () => {
      getMatch(id);
      const last = q('SELECT id FROM visits WHERE match_id=? ORDER BY id DESC LIMIT 1').get(id);
      if (!last) throw userError('Keine Aufnahme zum Rückgängigmachen.');
      if (expect != null && expect !== '' && last.id !== Number(expect)) throw conflict();
      q('DELETE FROM visits WHERE id=?').run(last.id);
      syncMatch(id);
      return getMatch(id);
    });
    events.emit('match', id);
    if (result.competition_id) events.emit('competition', result.competition_id);
    return result;
  }

  function deleteMatch(id) {
    const m = q('SELECT * FROM matches WHERE id=?').get(id);
    if (!m) throw notFound('Spiel');
    if (m.competition_id) throw userError('Spiele eines Wettbewerbs können nicht gelöscht werden.');
    q('DELETE FROM matches WHERE id=?').run(id);
    events.emit('match', id);
  }

  return {
    listPlayers, getPlayer, savePlayer, deletePlayer,
    listCompetitions, getCompetition, saveCompetition, setCompetitionPlayers, deleteCompetition, startCompetition,
    listMatches, getMatch, createFriendly, setBoard, addVisit, undoVisit, deleteMatch,
  };
}

module.exports = { createService };
