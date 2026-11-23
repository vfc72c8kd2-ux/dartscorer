'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS players (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      nickname   TEXT,
      club       TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS competitions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL,
      kind         TEXT NOT NULL CHECK (kind IN ('tournament','league')),
      format       TEXT NOT NULL CHECK (format IN ('ko','roundrobin')),
      double_round INTEGER NOT NULL DEFAULT 0,
      start_score  INTEGER NOT NULL DEFAULT 501,
      legs_to_win  INTEGER NOT NULL DEFAULT 3,
      double_out   INTEGER NOT NULL DEFAULT 1,
      date         TEXT,
      location     TEXT,
      status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','finished')),
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS competition_players (
      competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      seed           INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (competition_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      competition_id INTEGER REFERENCES competitions(id) ON DELETE CASCADE,
      round          INTEGER NOT NULL DEFAULT 1,
      position       INTEGER NOT NULL DEFAULT 0,
      player1_id     INTEGER REFERENCES players(id),
      player2_id     INTEGER REFERENCES players(id),
      status         TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('waiting','pending','live','finished','bye')),
      start_score    INTEGER NOT NULL DEFAULT 501,
      legs_to_win    INTEGER NOT NULL DEFAULT 3,
      double_out     INTEGER NOT NULL DEFAULT 1,
      legs1          INTEGER NOT NULL DEFAULT 0,
      legs2          INTEGER NOT NULL DEFAULT 0,
      points1        INTEGER NOT NULL DEFAULT 0,
      darts1         INTEGER NOT NULL DEFAULT 0,
      points2        INTEGER NOT NULL DEFAULT 0,
      darts2         INTEGER NOT NULL DEFAULT 0,
      winner_id      INTEGER REFERENCES players(id),
      board          TEXT,
      started_at     TEXT,
      finished_at    TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_matches_comp ON matches(competition_id, round, position);
    CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);

    CREATE TABLE IF NOT EXISTS visits (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id   INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      leg        INTEGER NOT NULL,
      slot       INTEGER NOT NULL CHECK (slot IN (0,1)),
      score      INTEGER NOT NULL,
      darts      INTEGER NOT NULL DEFAULT 3,
      bust       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_visits_match ON visits(match_id, id);

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL CHECK (role IN ('admin','scorer')),
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Migration: Geräte-ID je Aufnahme für idempotente Offline-Übertragung
  const visitCols = db.prepare('PRAGMA table_info(visits)').all().map((c) => c.name);
  if (!visitCols.includes('client_id')) db.exec('ALTER TABLE visits ADD COLUMN client_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_client ON visits(match_id, client_id) WHERE client_id IS NOT NULL');
  return db;
}

/** Führt fn in einer Transaktion aus. */
function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { openDb, tx };
