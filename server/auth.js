'use strict';
/*
 * Benutzer, Rollen und Sitzungen.
 *   admin  – alles (Verwaltung, Turniere, Ligen, Benutzer)
 *   scorer – Scorer: Spiele lesen, freie Spiele anlegen, Aufnahmen eintragen
 *   (ohne Login) – nur Live-Ansicht
 */
const crypto = require('node:crypto');
const { userError } = require('../shared/game');
const { preparer } = require('./db');

const COOKIE = 'dm_session';
const SESSION_DAYS = 30;
const ROLES = ['admin', 'scorer'];

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createAuth(db) {
  const q = preparer(db);
  const publicUser = (u) => u && { id: u.id, username: u.username, role: u.role, created_at: u.created_at };

  // ---------- Benutzer ----------
  function userCount() { return q('SELECT COUNT(*) AS n FROM users').get().n; }

  function listUsers() { return q('SELECT * FROM users ORDER BY username COLLATE NOCASE').all().map(publicUser); }

  function validate(data, { requirePassword }) {
    const username = String(data.username || '').trim();
    if (!/^[\w.\-@äöüÄÖÜß ]{2,40}$/.test(username)) throw userError('Benutzername: 2–40 Zeichen (Buchstaben, Ziffern, . - _ @).');
    const role = data.role || 'scorer';
    if (!ROLES.includes(role)) throw userError('Ungültige Rolle.');
    const password = data.password ? String(data.password) : '';
    if ((requirePassword || password) && password.length < 6) throw userError('Passwort muss mindestens 6 Zeichen haben.');
    return { username, role, password };
  }

  function createUser(data) {
    const { username, role, password } = validate(data, { requirePassword: true });
    try {
      const id = Number(q('INSERT INTO users (username, password_hash, role) VALUES (?,?,?)').run(username, hashPassword(password), role).lastInsertRowid);
      return publicUser(q('SELECT * FROM users WHERE id=?').get(id));
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw userError('Benutzername ist bereits vergeben.');
      throw e;
    }
  }

  function updateUser(id, data, actor) {
    const user = q('SELECT * FROM users WHERE id=?').get(id);
    if (!user) { const e = new Error('Benutzer nicht gefunden.'); e.status = 404; throw e; }
    const { username, role, password } = validate({ username: user.username, role: user.role, ...data }, { requirePassword: false });
    if (user.role === 'admin' && role !== 'admin' && adminCount() <= 1) throw userError('Es muss mindestens ein Admin bleiben.');
    if (actor && actor.id === id && role !== 'admin') throw userError('Du kannst dir die Admin-Rolle nicht selbst entziehen.');
    try {
      q('UPDATE users SET username=?, role=? WHERE id=?').run(username, role, id);
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw userError('Benutzername ist bereits vergeben.');
      throw e;
    }
    if (password) {
      q('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(password), id);
      // Andere Sitzungen dieses Benutzers beenden
      q('DELETE FROM sessions WHERE user_id=?').run(id);
    }
    return publicUser(q('SELECT * FROM users WHERE id=?').get(id));
  }

  function deleteUser(id, actor) {
    const user = q('SELECT * FROM users WHERE id=?').get(id);
    if (!user) return;
    if (actor && actor.id === id) throw userError('Du kannst dich nicht selbst löschen.');
    if (user.role === 'admin' && adminCount() <= 1) throw userError('Der letzte Admin kann nicht gelöscht werden.');
    q('DELETE FROM users WHERE id=?').run(id);
  }

  function adminCount() { return q(`SELECT COUNT(*) AS n FROM users WHERE role='admin'`).get().n; }

  // ---------- Sitzungen ----------
  function login(username, password) {
    const user = q('SELECT * FROM users WHERE username=?').get(String(username || '').trim());
    // Auch bei unbekanntem Benutzer hashen, damit die Antwortzeit nichts verrät
    const ok = user ? verifyPassword(String(password || ''), user.password_hash) : (hashPassword('x'), false);
    if (!ok) { const e = new Error('Benutzername oder Passwort falsch.'); e.status = 401; throw e; }
    const token = crypto.randomBytes(32).toString('base64url');
    const expires = Date.now() + SESSION_DAYS * 864e5;
    q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha256(token), user.id, expires);
    q('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    return { token, expires, user: publicUser(user) };
  }

  function logout(token) {
    if (token) q('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
  }

  function userForToken(token) {
    if (!token) return null;
    const row = q(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > ?`).get(sha256(token), Date.now());
    return publicUser(row);
  }

  // ---------- Express-Middleware ----------
  function middleware(req, res, next) {
    req.sessionToken = parseCookies(req.headers.cookie)[COOKIE] || null;
    req.user = userForToken(req.sessionToken);
    next();
  }

  function setCookie(req, res, token, expires) {
    const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Expires=${new Date(expires).toUTCString()}`];
    if (req.secure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }
  function clearCookie(res) {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
  }

  /** Für API-Routen: 401 ohne Login, 403 bei falscher Rolle. */
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
      if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'Keine Berechtigung.' });
      next();
    };
  }

  /** Für HTML-Seiten: Weiterleitung zum Login. */
  function requirePage(...roles) {
    return (req, res, next) => {
      if (req.user && (!roles.length || roles.includes(req.user.role))) return next();
      const target = req.user ? '/login?denied=1&next=' : '/login?next=';
      res.redirect(target + encodeURIComponent(req.originalUrl));
    };
  }

  /**
   * CSRF-Schutz: Ändernde Anfragen müssen den Header X-DM tragen.
   * Fremde Webseiten können diesen ohne CORS-Freigabe nicht setzen.
   */
  function csrf(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-DM') !== '1') return res.status(403).json({ error: 'Ungültige Anfrage.' });
    next();
  }

  // Einfache Bremse gegen Passwort-Raten: max. 10 Fehlversuche / 15 min je IP
  const attempts = new Map();
  function loginRateLimit(req, res, next) {
    const now = Date.now();
    const key = req.ip;
    const a = (attempts.get(key) || []).filter((t) => now - t < 15 * 60e3);
    attempts.set(key, a);
    if (a.length >= 10) return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' });
    res.on('finish', () => { if (res.statusCode === 401) a.push(now); });
    next();
  }

  return {
    userCount, listUsers, createUser, updateUser, deleteUser,
    login, logout, middleware, setCookie, clearCookie, requireRole, requirePage, csrf, loginRateLimit,
  };
}

module.exports = { createAuth, hashPassword, verifyPassword };
