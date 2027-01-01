'use strict';
const path = require('node:path');
const { EventEmitter } = require('node:events');
const express = require('express');
const { createService } = require('./service');
const { createAuth } = require('./auth');
const { createKopie } = require('./kopie');
const { createUpdateInfo } = require('./update');

const PUBLIC = path.join(__dirname, '..', 'public');

function createApp(db, { kopieOptions = {}, updateOptions = {} } = {}) {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const svc = createService(db, events);
  const auth = createAuth(db);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(auth.middleware);
  app.use('/api', auth.csrf);

  const SENT = Symbol('Antwort schon verschickt');
  const wrap = (fn) => (req, res) => {
    try {
      const out = fn(req, res);
      if (out === SENT) return;
      if (out === undefined) res.status(204).end();
      else res.json(out);
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      res.status(status).json({ error: e.message });
    }
  };
  const id = (req) => Number(req.params.id);
  /**
   * Öffentliche Antworten einmal berechnen und für alle Zuschauer wiederverwenden, bis sich in der Datenbank etwas ändert
   * (viele Handys auf der Turnierseite laden nach jeder Aufnahme gleichzeitig neu). total_changes() zählt jede Änderung.
   */
  const changes = db.prepare('SELECT total_changes() AS n');
  let shared = { n: -1, texts: new Map() };
  const once = (key, fn) => {
    const { n } = changes.get();
    if (shared.n !== n) shared = { n, texts: new Map() };
    if (!shared.texts.has(key)) shared.texts.set(key, JSON.stringify(fn()));
    return shared.texts.get(key);
  };
  const wrapShared = (key, fn) => wrap((req, res) => { res.type('json').send(once(key(req), () => fn(req))); return SENT; });
  const anyUser = auth.requireRole();
  const admin = auth.requireRole('admin');
  const kopie = createKopie({ db, svc, events, ...kopieOptions });
  const updates = createUpdateInfo(updateOptions);
  // für Cloudflare-Aufrufe (asynchron)
  const wrapAsync = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      res.status(status).json({ error: e.message });
    }
  };

  // ---------- Anmeldung ----------
  app.get('/api/auth/me', (req, res) => res.json({ user: req.user, setupNeeded: auth.userCount() === 0 }));
  app.post('/api/auth/login', auth.loginRateLimit, wrap((req, res) => {
    const s = auth.login(req.body.username, req.body.password);
    auth.setCookie(req, res, s.token, s.expires);
    return { user: s.user };
  }));
  app.post('/api/auth/logout', wrap((req, res) => {
    auth.logout(req.sessionToken);
    auth.clearCookie(res);
  }));
  /** Ersteinrichtung: erstes Admin-Konto, nur solange noch kein Benutzer existiert. */
  app.post('/api/auth/setup', wrap((req, res) => {
    if (auth.userCount() > 0) { const e = new Error('Einrichtung bereits abgeschlossen.'); e.status = 403; throw e; }
    auth.createUser({ ...req.body, role: 'admin' });
    const s = auth.login(req.body.username, req.body.password);
    auth.setCookie(req, res, s.token, s.expires);
    return { user: s.user };
  }));

  // ---------- Benutzerverwaltung (Admin) ----------
  app.get('/api/users', admin, wrap(() => auth.listUsers()));
  app.post('/api/users', admin, wrap((req) => auth.createUser(req.body)));
  app.put('/api/users/:id', admin, wrap((req) => auth.updateUser(id(req), req.body, req.user)));
  app.delete('/api/users/:id', admin, wrap((req) => { auth.deleteUser(id(req), req.user); }));

  // ---------- Spieler ----------
  app.get('/api/players', anyUser, wrap(() => svc.listPlayers()));
  app.post('/api/players', admin, wrap((req) => svc.savePlayer(req.body)));
  app.put('/api/players/:id', admin, wrap((req) => svc.savePlayer(req.body, id(req))));
  app.delete('/api/players/:id', admin, wrap((req) => { svc.deletePlayer(id(req)); }));

  // ---------- Mannschaften ----------
  app.get('/api/teams', anyUser, wrap(() => svc.listTeams()));
  app.post('/api/teams', admin, wrap((req) => svc.saveTeam(req.body)));
  app.put('/api/teams/:id', admin, wrap((req) => svc.saveTeam(req.body, id(req))));
  app.delete('/api/teams/:id', admin, wrap((req) => { svc.deleteTeam(id(req)); }));

  // ---------- Boards ----------
  app.get('/api/boards', anyUser, wrap(() => svc.listBoards()));
  app.post('/api/boards', admin, wrap((req) => svc.saveBoard(req.body)));
  app.put('/api/boards/:id', admin, wrap((req) => svc.saveBoard(req.body, id(req))));
  app.delete('/api/boards/:id', admin, wrap((req) => { svc.deleteBoard(id(req)); }));

  // ---------- Turniere & Ligen (Admin) ----------
  app.get('/api/competitions', admin, wrap(() => svc.listCompetitions()));
  app.post('/api/competitions', admin, wrap((req) => svc.saveCompetition(req.body)));
  app.get('/api/competitions/:id', admin, wrap((req) => svc.getCompetition(id(req))));
  app.put('/api/competitions/:id', admin, wrap((req) => svc.saveCompetition(req.body, id(req))));
  app.delete('/api/competitions/:id', admin, wrap((req) => { svc.deleteCompetition(id(req)); }));
  app.put('/api/competitions/:id/entrants', admin, wrap((req) => {
    const { entrants, base } = req.body;
    const list = Array.isArray(entrants) ? entrants : [];
    return Array.isArray(base) ? svc.changeEntrants(id(req), list, base) : svc.setEntrants(id(req), list);
  }));
  app.post('/api/competitions/:id/start', admin, wrap((req) => svc.startCompetition(id(req), req.body || {})));
  // Teilnehmer zieht zurück (bzw. Rückzug aufheben)
  app.post('/api/competitions/:id/entrants/:eid/withdraw', admin, wrap((req) => svc.withdrawEntrant(id(req), Number(req.params.eid))));
  app.delete('/api/competitions/:id/entrants/:eid/withdraw', admin, wrap((req) => svc.reinstateEntrant(id(req), Number(req.params.eid))));

  // ---------- Spiele & Scoring (Admin + Schreiber) ----------
  app.get('/api/games', anyUser, wrap((req) => svc.listGames({ status: req.query.status, board: req.query.board })));
  app.post('/api/games', anyUser, wrap((req) => svc.createFriendly(req.body)));
  app.get('/api/games/:id', anyUser, wrap((req) => svc.getGame(id(req))));
  app.post('/api/games/cleanup-friendly', admin, wrap(() => svc.deleteIdleFriendlies()));
  app.delete('/api/games/:id', admin, wrap((req) => { svc.deleteGame(id(req)); }));
  // Schreiber dürfen ein Spiel auf ihr Board holen; laufende Spiele nur Admins umhängen (force)
  app.put('/api/games/:id/board', anyUser, wrap((req) => svc.setBoard(id(req), req.body.board_id, { force: req.user.role === 'admin' && !!req.body.force, takeOver: !!req.body.take_over })));
  // Vor dem Start: Steht das Spiel oder ein Spieler schon an einem anderen Board als nächstes?
  app.get('/api/games/:id/announced', anyUser, wrap((req) => ({ message: svc.announcedElsewhere(id(req), req.query.board) })));
  app.put('/api/games/:id/starter', anyUser, wrap((req) => svc.setStarter(id(req), req.body.starter)));
  // „Spiel starten“ am Tablet (läuft sofort live) bzw. ohne Wurf wieder verlassen
  app.post('/api/games/:id/open', anyUser, wrap((req) => svc.openGame(id(req))));
  app.post('/api/games/:id/close', anyUser, wrap((req) => svc.closeGame(id(req))));
  app.put('/api/games/:id/bullfinish', anyUser, wrap((req) => svc.setBullFinish(id(req), req.body)));
  app.put('/api/games/:id/thrower', anyUser, wrap((req) => svc.setThrower(id(req), req.body || {})));
  app.put('/api/games/:id/marker', admin, wrap((req) => svc.setMarker(id(req), req.body.player_id)));
  app.put('/api/games/:id/lineup', anyUser, wrap((req) => svc.setLineup(id(req), req.body)));
  // Mannschaft: Aufstellung für eine Halbzeit (Einzel-Positionen + Doppel), besetzt die Spiele der Halbzeit
  app.put('/api/fixtures/:id/lineup', anyUser, wrap((req) => svc.setHalfLineup(id(req), req.body || {})));
  // Mannschaft: Spieltagskader (höchstens 8 Spieler je Mannschaft)
  app.put('/api/fixtures/:id/squad', anyUser, wrap((req) => svc.setSquad(id(req), req.body || {})));
  app.post('/api/fixtures/:id/swap', admin, wrap((req) => svc.swapHomeAway(id(req))));
  app.get('/api/fixtures/:id/highlights', anyUser, wrap((req) => svc.fixtureHighlights(id(req))));
  app.post('/api/games/:id/visits', anyUser, wrap((req) => svc.addVisit(id(req), req.body)));
  app.put('/api/games/:id/visits', anyUser, wrap((req) => svc.correctVisit(id(req), req.body || {})));
  app.put('/api/games/:id/result', admin, wrap((req) => svc.setResult(id(req), req.body || {})));
  app.delete('/api/games/:id/result', admin, wrap((req) => svc.clearResult(id(req))));
  app.post('/api/games/:id/abort', anyUser, wrap((req) => svc.abortGame(id(req))));
  app.delete('/api/games/:id/visits/last', anyUser, wrap((req) => svc.undoVisit(id(req), { expect: req.query.expect, expectClient: req.query.expect_client })));

  // ---------- Live-Bereich (öffentlich, nur lesend) ----------
  app.get('/api/live', wrap(() => liveSnapshot()));
  app.get('/api/live/next', wrapShared(() => 'next', () => svc.liveNext()));

  // ---------- Statistiken (öffentlich, nur lesend) ----------
  app.get('/api/public/tv', wrap(() => svc.tvSettings()));
  app.put('/api/settings/tv', admin, wrap((req) => svc.saveTvSettings(req.body || {})));
  app.get('/api/public/legal', wrap((req) => svc.publicLegal({ draft: !!req.user && req.user.role === 'admin' })));
  app.get('/api/settings/legal', admin, wrap(() => svc.legalSettings()));
  app.put('/api/settings/legal', admin, wrap((req) => svc.saveLegal(req.body || {})));
  app.put('/api/settings/public', admin, wrap((req) => svc.savePublicUrl(req.body || {})));
  // Kopie der Statistiken bei Cloudflare (springt ein, wenn der Vereinsrechner aus ist)
  app.get('/api/settings/kopie', admin, wrap(() => kopie.status()));
  app.post('/api/settings/kopie', admin, wrapAsync((req) => kopie.setup(req.body || {})));
  app.post('/api/settings/kopie/upload', admin, wrapAsync(() => kopie.upload({ force: true })));
  app.delete('/api/settings/kopie', admin, wrapAsync(() => kopie.disable()));
  // Online-Anmeldung zum Training (Seite läuft bei Cloudflare, siehe server/kopie.js)
  app.get('/api/settings/anmeldung', admin, wrap(() => kopie.signupSettings()));
  app.put('/api/settings/anmeldung', admin, wrap((req) => kopie.saveSignup(req.body || {})));
  app.post('/api/settings/anmeldung/import', admin, wrapAsync(async () => {
    const events = await kopie.importEvents();
    return { ...(await kopie.importSignups()), events: events.map((e) => e.name) };
  }));
  // Turniere von zuhause anlegen: Schlüssel für die Seite /anmeldung/anlegen
  app.get('/api/settings/planen', admin, wrap(() => kopie.planSettings()));
  app.put('/api/settings/planen', admin, wrapAsync((req) => kopie.setPlanKey(req.body || {})));
  app.get('/api/settings/anmeldung/list', admin, wrapAsync(() => kopie.signupList()));
  app.post('/api/settings/anmeldung/remove', admin, wrapAsync((req) => kopie.removeSignup(req.body || {})));
  // Automatisches Update beim Hochfahren (deploy/auto-update.sh): Stand anzeigen, ein-/ausschalten
  app.get('/api/settings/update', admin, wrap(() => updates.status()));
  app.put('/api/settings/update', admin, wrap((req) => updates.setEnabled(!!(req.body || {}).enabled)));
  const phase = (req) => (['gruppe', 'ko'].includes(req.query.phase) ? req.query.phase : 'alle');
  app.get('/api/public/competitions', wrapShared(() => 'list', () => svc.publicCompetitions()));
  app.get('/api/public/competitions/:id', wrapShared((req) => `c${id(req)}`, (req) => svc.publicCompetition(id(req))));
  app.get('/api/public/competitions/:id/records', wrapShared((req) => `r${id(req)}`, (req) => svc.records(id(req))));
  app.get('/api/public/competitions/:id/stats', wrapShared((req) => `s${id(req)}:${phase(req)}`, (req) => svc.playerStats(id(req), phase(req))));
  app.get('/api/public/players', wrapShared(() => 'players', () => svc.publicPlayers()));
  app.get('/api/public/players/:id', wrapShared((req) => `p${id(req)}`, (req) => svc.playerProfile(id(req))));
  app.get('/api/public/years', wrapShared(() => 'years', () => svc.publicYears()));
  app.get('/api/public/years/:id', wrapShared((req) => `y${id(req)}`, (req) => svc.yearStats(id(req))));
  app.get('/api/public/games/:id', wrapShared((req) => `g${id(req)}`, (req) => svc.gameDetail(id(req))));
  app.get('/api/live/stream', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const sendText = (type, text) => res.write(`event: ${type}\ndata: ${text}\n\n`);
    const send = (type, data) => sendText(type, JSON.stringify(data));
    send('snapshot', liveSnapshot());
    const onGame = (gameId) => { try { sendText('game', once(`live${gameId}`, () => publicGame(svc.getGame(gameId)))); } catch { send('removed', { id: gameId }); } };
    const onComp = (compId) => send('competition', { id: compId });
    const onBoards = () => send('boards', {});
    const onTv = () => send('tv', {});
    events.on('game', onGame);
    events.on('tv', onTv);
    events.on('competition', onComp);
    events.on('boards', onBoards);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      events.off('game', onGame);
      events.off('competition', onComp);
      events.off('boards', onBoards);
      events.off('tv', onTv);
    });
  });

  // Rohdaten der Aufnahmen (inkl. Geräte-IDs) nicht öffentlich ausliefern
  function publicGame(g) {
    const { visits, ...rest } = g;
    return rest;
  }

  function liveSnapshot() {
    return {
      live: svc.listGames({ status: 'live' }).map((g) => publicGame(svc.getGame(g.id))),
      upcoming: svc.listGames({ status: 'pending,waiting' }).slice(0, 30),
      recent: svc.listGames({ status: 'finished' }).slice(0, 30),
      next: svc.liveNext(),
    };
  }

  // ---------- Seiten ----------
  const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC, file));
  app.get(['/', '/index.html'], auth.requirePage('admin'), page('index.html'));
  app.get(['/scorer', '/scorer.html'], auth.requirePage('admin', 'scorer'), page('scorer.html'));
  app.get(['/live', '/live.html'], page('live.html'));
  app.get(['/tv', '/tv.html'], page('tv.html'));
  app.get(['/turnier', '/turnier.html'], page('turnier.html'));
  app.get(['/login', '/login.html'], page('login.html'));
  app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
  app.use(express.static(PUBLIC, { index: false }));

  return { app, svc, auth, events, kopie };
}

module.exports = { createApp };
