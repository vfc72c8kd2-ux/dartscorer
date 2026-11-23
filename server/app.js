'use strict';
const path = require('node:path');
const { EventEmitter } = require('node:events');
const express = require('express');
const { createService } = require('./service');

function createApp(db) {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const svc = createService(db, events);
  const app = express();
  app.use(express.json());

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

  // Spieler
  app.get('/api/players', wrap(() => svc.listPlayers()));
  app.post('/api/players', wrap((req) => svc.savePlayer(req.body)));
  app.put('/api/players/:id', wrap((req) => svc.savePlayer(req.body, id(req))));
  app.delete('/api/players/:id', wrap((req) => { svc.deletePlayer(id(req)); }));

  // Turniere & Ligen
  app.get('/api/competitions', wrap(() => svc.listCompetitions()));
  app.post('/api/competitions', wrap((req) => svc.saveCompetition(req.body)));
  app.get('/api/competitions/:id', wrap((req) => svc.getCompetition(id(req))));
  app.put('/api/competitions/:id', wrap((req) => svc.saveCompetition(req.body, id(req))));
  app.delete('/api/competitions/:id', wrap((req) => { svc.deleteCompetition(id(req)); }));
  app.put('/api/competitions/:id/players', wrap((req) => svc.setCompetitionPlayers(id(req), req.body.playerIds || [])));
  app.post('/api/competitions/:id/start', wrap((req) => svc.startCompetition(id(req), req.body || {})));

  // Spiele & Scoring
  app.get('/api/matches', wrap((req) => svc.listMatches({ status: req.query.status })));
  app.post('/api/matches', wrap((req) => svc.createFriendly(req.body)));
  app.get('/api/matches/:id', wrap((req) => svc.getMatch(id(req))));
  app.delete('/api/matches/:id', wrap((req) => { svc.deleteMatch(id(req)); }));
  app.put('/api/matches/:id/board', wrap((req) => svc.setBoard(id(req), req.body.board)));
  app.post('/api/matches/:id/visits', wrap((req) => svc.addVisit(id(req), req.body)));
  app.delete('/api/matches/:id/visits/last', wrap((req) => svc.undoVisit(id(req))));

  // Live-Bereich: Momentaufnahme + Server-Sent Events
  app.get('/api/live', wrap(() => liveSnapshot()));
  app.get('/api/live/stream', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', liveSnapshot());
    const onMatch = (matchId) => { try { send('match', svc.getMatch(matchId)); } catch { send('removed', { id: matchId }); } };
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

  function liveSnapshot() {
    return {
      live: svc.listMatches({ status: 'live' }).map((m) => svc.getMatch(m.id)),
      upcoming: svc.listMatches({ status: 'pending' }).slice(0, 20),
      recent: svc.listMatches({ status: 'finished' }).slice(0, 20),
    };
  }

  // Frontend
  app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/scorer', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'scorer.html')));
  app.get('/live', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'live.html')));

  return { app, svc, events };
}

module.exports = { createApp };
