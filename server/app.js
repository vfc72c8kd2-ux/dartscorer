'use strict';
const path = require('node:path');
const { EventEmitter } = require('node:events');
const express = require('express');
const { createService } = require('./service');
const { createAuth } = require('./auth');

const PUBLIC = path.join(__dirname, '..', 'public');

function createApp(db) {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const svc = createService(db, events);
  const auth = createAuth(db);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(auth.middleware);
  app.use('/api', auth.csrf);

  const wrap = (fn) => (req, res) => {
    try {
      const out = fn(req, res);
      if (out === undefined) res.status(204).end();
      else res.json(out);
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      res.status(status).json({ error: e.message });
    }
  };
  const id = (req) => Number(req.params.id);
  const anyUser = auth.requireRole();
  const admin = auth.requireRole('admin');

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

  // ---------- Turniere & Ligen (Admin) ----------
  app.get('/api/competitions', admin, wrap(() => svc.listCompetitions()));
  app.post('/api/competitions', admin, wrap((req) => svc.saveCompetition(req.body)));
  app.get('/api/competitions/:id', admin, wrap((req) => svc.getCompetition(id(req))));
  app.put('/api/competitions/:id', admin, wrap((req) => svc.saveCompetition(req.body, id(req))));
  app.delete('/api/competitions/:id', admin, wrap((req) => { svc.deleteCompetition(id(req)); }));
  app.put('/api/competitions/:id/players', admin, wrap((req) => svc.setCompetitionPlayers(id(req), req.body.playerIds || [])));
  app.post('/api/competitions/:id/start', admin, wrap((req) => svc.startCompetition(id(req), req.body || {})));

  // ---------- Spiele & Scoring (Admin + Schreiber) ----------
  app.get('/api/matches', anyUser, wrap((req) => svc.listMatches({ status: req.query.status })));
  app.post('/api/matches', anyUser, wrap((req) => svc.createFriendly(req.body)));
  app.get('/api/matches/:id', anyUser, wrap((req) => svc.getMatch(id(req))));
  app.delete('/api/matches/:id', admin, wrap((req) => { svc.deleteMatch(id(req)); }));
  app.put('/api/matches/:id/board', anyUser, wrap((req) => svc.setBoard(id(req), req.body.board)));
  app.post('/api/matches/:id/visits', anyUser, wrap((req) => svc.addVisit(id(req), req.body)));
  app.delete('/api/matches/:id/visits/last', anyUser, wrap((req) => svc.undoVisit(id(req), { expect: req.query.expect, expectClient: req.query.expect_client })));

  // ---------- Live-Bereich (öffentlich, nur lesend) ----------
  app.get('/api/live', wrap(() => liveSnapshot()));
  app.get('/api/live/stream', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', liveSnapshot());
    const onMatch = (matchId) => { try { send('match', publicMatch(svc.getMatch(matchId))); } catch { send('removed', { id: matchId }); } };
    const onComp = (compId) => send('competition', { id: compId });
    events.on('match', onMatch);
    events.on('competition', onComp);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      events.off('match', onMatch);
      events.off('competition', onComp);
    });
  });

  // Geräte-IDs der Aufnahmen nicht öffentlich ausliefern
  function publicMatch(m) {
    const { visits, ...rest } = m;
    return rest;
  }

  function liveSnapshot() {
    return {
      live: svc.listMatches({ status: 'live' }).map((m) => publicMatch(svc.getMatch(m.id))),
      upcoming: svc.listMatches({ status: 'pending' }).slice(0, 20),
      recent: svc.listMatches({ status: 'finished' }).slice(0, 20),
    };
  }

  // ---------- Seiten ----------
  const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC, file));
  app.get(['/', '/index.html'], auth.requirePage('admin'), page('index.html'));
  app.get(['/scorer', '/scorer.html'], auth.requirePage('admin', 'scorer'), page('scorer.html'));
  app.get(['/live', '/live.html'], page('live.html'));
  app.get(['/login', '/login.html'], page('login.html'));
  app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
  app.use(express.static(PUBLIC, { index: false }));

  return { app, svc, auth, events };
}

module.exports = { createApp };
