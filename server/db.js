'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_VERSION = 2;

/*
 * Datenmodell
 *   competitions  Turnier oder Liga (Einzel / Doppel / Mannschaft)
 *   entrants      Teilnehmer eines Wettbewerbs: Spieler, Doppelpaar oder Mannschaft
 *   fixtures      Begegnung zweier Teilnehmer (Gruppe, Liga, K.-o., Trostrunde)
 *                 src1/src2 beschreiben, woher ein noch offener Platz kommt:
 *                 'W:<id>' Sieger, 'L:<id>' Verlierer einer Begegnung,
 *                 'G:<gruppe>:<platz>' Gruppenplatzierung, 'BYE' Freilos
 *   games         Einzelnes Spiel (Einzel oder Doppel). Eine Mannschaftsbegegnung
 *                 hat mehrere Spiele, sonst genau eines. Freie Spiele haben keine Begegnung.
 *                 marker_id = fester Schreiber (Spieler), marker_locked = von Hand gesetzt
 *   visits        Aufnahmen eines Spiels
 */
function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrateLegacy(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      nickname   TEXT,
      club       TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS teams (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      short_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS team_players (
      team_id   INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      PRIMARY KEY (team_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS boards (
      id     INTEGER PRIMARY KEY AUTOINCREMENT,
      name   TEXT NOT NULL,
      sort   INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS competitions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      name           TEXT NOT NULL,
      kind           TEXT NOT NULL CHECK (kind IN ('tournament','league')),
      mode           TEXT NOT NULL DEFAULT 'single' CHECK (mode IN ('single','double','team')),
      format         TEXT NOT NULL CHECK (format IN ('ko','roundrobin','groups_ko')),
      double_round   INTEGER NOT NULL DEFAULT 0,
      groups_count   INTEGER NOT NULL DEFAULT 2,
      qualifiers     INTEGER NOT NULL DEFAULT 2,
      consolation    INTEGER NOT NULL DEFAULT 0,
      start_score    INTEGER NOT NULL DEFAULT 501,
      legs_to_win    INTEGER NOT NULL DEFAULT 3,
      ko_legs_to_win INTEGER NOT NULL DEFAULT 3,
      double_out     INTEGER NOT NULL DEFAULT 1,
      game_schema    TEXT NOT NULL DEFAULT 'EEEEDDEEEE',
      group_legs     TEXT,
      ko_late_from   INTEGER,
      ko_late_legs   INTEGER,
      date           TEXT,
      location       TEXT,
      status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','finished')),
      created_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS entrants (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      player1_id     INTEGER REFERENCES players(id),
      player2_id     INTEGER REFERENCES players(id),
      team_id        INTEGER REFERENCES teams(id),
      seed           INTEGER NOT NULL DEFAULT 0,
      group_no       INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_entrants_comp ON entrants(competition_id, seed);

    CREATE TABLE IF NOT EXISTS fixtures (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      competition_id    INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      stage             TEXT NOT NULL CHECK (stage IN ('league','group','ko','consolation')),
      group_no          INTEGER,
      round             INTEGER NOT NULL DEFAULT 1,
      position          INTEGER NOT NULL DEFAULT 0,
      entrant1_id       INTEGER REFERENCES entrants(id),
      entrant2_id       INTEGER REFERENCES entrants(id),
      src1              TEXT,
      src2              TEXT,
      status            TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','pending','live','finished','bye')),
      score1            INTEGER NOT NULL DEFAULT 0,
      score2            INTEGER NOT NULL DEFAULT 0,
      legs1             INTEGER NOT NULL DEFAULT 0,
      legs2             INTEGER NOT NULL DEFAULT 0,
      points1           INTEGER NOT NULL DEFAULT 0,
      darts1            INTEGER NOT NULL DEFAULT 0,
      points2           INTEGER NOT NULL DEFAULT 0,
      darts2            INTEGER NOT NULL DEFAULT 0,
      winner_entrant_id INTEGER REFERENCES entrants(id),
      created_at        TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fixtures_comp ON fixtures(competition_id, stage, group_no, round, position);
    CREATE INDEX IF NOT EXISTS idx_fixtures_src1 ON fixtures(src1);
    CREATE INDEX IF NOT EXISTS idx_fixtures_src2 ON fixtures(src2);

    CREATE TABLE IF NOT EXISTS games (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      fixture_id  INTEGER REFERENCES fixtures(id) ON DELETE CASCADE,
      game_no     INTEGER NOT NULL DEFAULT 1,
      kind        TEXT NOT NULL DEFAULT 'single' CHECK (kind IN ('single','double')),
      a1          INTEGER REFERENCES players(id),
      a2          INTEGER REFERENCES players(id),
      b1          INTEGER REFERENCES players(id),
      b2          INTEGER REFERENCES players(id),
      status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('waiting','pending','live','finished')),
      start_score INTEGER NOT NULL DEFAULT 501,
      legs_to_win INTEGER NOT NULL DEFAULT 3,
      double_out  INTEGER NOT NULL DEFAULT 1,
      legs1       INTEGER NOT NULL DEFAULT 0,
      legs2       INTEGER NOT NULL DEFAULT 0,
      points1     INTEGER NOT NULL DEFAULT 0,
      darts1      INTEGER NOT NULL DEFAULT 0,
      points2     INTEGER NOT NULL DEFAULT 0,
      darts2      INTEGER NOT NULL DEFAULT 0,
      winner_side INTEGER,
      board_id    INTEGER REFERENCES boards(id) ON DELETE SET NULL,
      marker_id   INTEGER REFERENCES players(id) ON DELETE SET NULL,
      marker_locked INTEGER NOT NULL DEFAULT 0,
      starter     INTEGER NOT NULL DEFAULT 0,
      started_at  TEXT,
      finished_at TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_games_fixture ON games(fixture_id, game_no);
    CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);

    CREATE TABLE IF NOT EXISTS visits (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id    INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      leg        INTEGER NOT NULL,
      slot       INTEGER NOT NULL CHECK (slot IN (0,1)),
      score      INTEGER NOT NULL,
      darts      INTEGER NOT NULL DEFAULT 3,
      bust       INTEGER NOT NULL DEFAULT 0,
      client_id  TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_visits_game ON visits(game_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_client ON visits(game_id, client_id) WHERE client_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL CHECK (role IN ('admin','scorer')),
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  // Nachträglich hinzugekommene Spalten
  const gameCols = db.prepare('PRAGMA table_info(games)').all().map((c) => c.name);
  if (!gameCols.includes('marker_id')) db.exec('ALTER TABLE games ADD COLUMN marker_id INTEGER REFERENCES players(id) ON DELETE SET NULL');
  const compCols = db.prepare('PRAGMA table_info(competitions)').all().map((c) => c.name);
  if (!compCols.includes('group_legs')) db.exec('ALTER TABLE competitions ADD COLUMN group_legs TEXT');
  // K.-o.: ab einer bestimmten Runde mehr Legs (ko_late_from = Runden vor Schluss: 0 Finale, 1 Halbfinale, …)
  if (!compCols.includes('ko_late_from')) db.exec('ALTER TABLE competitions ADD COLUMN ko_late_from INTEGER');
  // Ausbullen ab X Darts je Spieler und Leg
  if (!compCols.includes('bull_after')) db.exec('ALTER TABLE competitions ADD COLUMN bull_after INTEGER');
  if (!gameCols.includes('bull_after')) db.exec('ALTER TABLE games ADD COLUMN bull_after INTEGER');
  const visitCols = db.prepare('PRAGMA table_info(visits)').all().map((c) => c.name);
  if (!visitCols.includes('bull')) db.exec('ALTER TABLE visits ADD COLUMN bull INTEGER NOT NULL DEFAULT 0');
  if (!visitCols.includes('bull_finish')) db.exec('ALTER TABLE visits ADD COLUMN bull_finish INTEGER NOT NULL DEFAULT 0');
  // Doppel: wer die Aufnahme geworfen hat (am Tablet bei Highlights ausgewählt); leer = nach der Wurfreihenfolge
  if (!visitCols.includes('thrower')) db.exec('ALTER TABLE visits ADD COLUMN thrower INTEGER REFERENCES players(id) ON DELETE SET NULL');
  if (!compCols.includes('ko_late_legs')) db.exec('ALTER TABLE competitions ADD COLUMN ko_late_legs INTEGER');
  if (!gameCols.includes('starter')) db.exec('ALTER TABLE games ADD COLUMN starter INTEGER NOT NULL DEFAULT 0');
  // Von Hand eingetragenes Ergebnis (Legs je Seite), z. B. wenn ein Spieler weg muss
  if (!gameCols.includes('manual_legs1')) db.exec('ALTER TABLE games ADD COLUMN manual_legs1 INTEGER');
  if (!gameCols.includes('manual_legs2')) db.exec('ALTER TABLE games ADD COLUMN manual_legs2 INTEGER');
  if (!gameCols.includes('marker_locked')) db.exec('ALTER TABLE games ADD COLUMN marker_locked INTEGER NOT NULL DEFAULT 0');
  // Mannschaftsbegegnung: Aufstellung je Halbzeit (Positionen der Einzel + Doppelpaare) als JSON
  db.exec(`CREATE TABLE IF NOT EXISTS fixture_lineups (
    fixture_id INTEGER NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
    half       INTEGER NOT NULL,
    side       INTEGER NOT NULL,
    data       TEXT NOT NULL,
    PRIMARY KEY (fixture_id, half, side)
  )`);
  // Spieler zieht zurück: 1 = in der Tabelle hinten, 2 = erst nach der Gruppenphase (Tabelle bleibt)
  const entCols = db.prepare('PRAGMA table_info(entrants)').all().map((c) => c.name);
  if (!entCols.includes('withdrawn')) db.exec('ALTER TABLE entrants ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0');
  // Spiel kampflos gewertet (Gegner hat zurückgezogen) – wird beim Aufheben des Rückzugs wieder entfernt
  if (!gameCols.includes('walkover')) db.exec('ALTER TABLE games ADD COLUMN walkover INTEGER NOT NULL DEFAULT 0');
  // Am Tablet auf „Spiel starten“ gedrückt: Spiel gilt schon vor dem ersten Wurf als laufend (Live/Fernseher)
  if (!gameCols.includes('opened')) db.exec('ALTER TABLE games ADD COLUMN opened INTEGER NOT NULL DEFAULT 0');
  // Best of 2 Legs: 1:1 = unentschieden (Gruppenphase, Jeder gegen jeden, freie Spiele)
  if (!gameCols.includes('draw_ok')) db.exec('ALTER TABLE games ADD COLUMN draw_ok INTEGER NOT NULL DEFAULT 0');
  // Boards, auf denen ein Wettbewerb gespielt wird (JSON-Liste von Board-IDs; leer = alle Boards)
  if (!compCols.includes('boards')) db.exec('ALTER TABLE competitions ADD COLUMN boards TEXT');
  // Spiel um Platz 3 (Verlierer der Halbfinals) im K.-o.
  if (!compCols.includes('third_place')) db.exec('ALTER TABLE competitions ADD COLUMN third_place INTEGER NOT NULL DEFAULT 0');
  // Gelöscht, aber noch in alten Spielen: aus Listen und Auswahl verschwunden. Spieler heißen dort dann „Gelöschter Spieler“,
  // der echte Name steht nur noch in deleted_name (zum Zurückholen); Mannschaften behalten ihren Namen.
  for (const t of ['players', 'teams']) {
    if (!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'deleted')) db.exec(`ALTER TABLE ${t} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`);
  }
  if (!db.prepare('PRAGMA table_info(players)').all().some((c) => c.name === 'deleted_name')) db.exec('ALTER TABLE players ADD COLUMN deleted_name TEXT');
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
}

/**
 * Version 1 (nur Einzel, Tabelle "matches") → Version 2.
 * Spieler, Benutzer und Sitzungen bleiben erhalten. Alte Wettbewerbe und Spiele
 * werden unverändert als legacy_* aufbewahrt, aber nicht mehr angezeigt.
 */
function migrateLegacy(db) {
  const tables = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name));
  if (!tables.has('matches')) return;
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  for (const t of ['visits', 'matches', 'competition_players', 'competitions']) {
    if (tables.has(t)) db.exec(`ALTER TABLE ${t} RENAME TO legacy_${t}`);
  }
  db.exec('DROP INDEX IF EXISTS idx_visits_match; DROP INDEX IF EXISTS idx_visits_client; DROP INDEX IF EXISTS idx_matches_comp; DROP INDEX IF EXISTS idx_matches_status;');
  db.exec('COMMIT');
  db.exec('PRAGMA foreign_keys = ON');
  console.log('Datenbank auf Version 2 aktualisiert (alte Turniere/Spiele als legacy_* archiviert).');
}

/**
 * Liefert q(sql): vorbereitete Abfrage, je SQL-Text nur einmal vorbereitet und danach wiederverwendet (schneller, v. a. auf
 * dem Pi). Obergrenze, weil manche Abfragen je nach Anzahl der Werte unterschiedlich lauten.
 */
function preparer(db) {
  const cache = new Map();
  return (sql) => {
    let st = cache.get(sql);
    if (!st) {
      if (cache.size >= 500) cache.clear();
      cache.set(sql, st = db.prepare(sql));
    }
    return st;
  };
}

/** Führt fn in einer Transaktion aus (verschachtelt über Savepoints). */
let depth = 0;
function tx(db, fn) {
  const sp = `sp${depth++}`;
  db.exec(`SAVEPOINT ${sp}`);
  try {
    const r = fn();
    db.exec(`RELEASE ${sp}`);
    return r;
  } catch (e) {
    db.exec(`ROLLBACK TO ${sp}`);
    db.exec(`RELEASE ${sp}`);
    throw e;
  } finally {
    depth--;
  }
}

module.exports = { openDb, tx, preparer };
