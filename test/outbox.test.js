'use strict';
// Offline-Puffer des Tablets (public/js/outbox.js) mit nachgestelltem Browser und Server
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const Game = require('../shared/game');

function load(fetchImpl) {
  const store = {};
  const ctx = vm.createContext({
    Game, crypto: crypto.webcrypto, fetch: fetchImpl, setTimeout, clearTimeout, AbortController, URLSearchParams, console,
    navigator: { onLine: true }, window: { addEventListener() {} },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'outbox.js'), 'utf8') + '\nthis.Outbox = Outbox;', ctx);
  return ctx.Outbox;
}
const game = (visits = []) => ({ id: 1, start_score: 501, legs_to_win: 2, double_out: 1, visits });
const tick = () => new Promise((r) => setTimeout(r, 10));

test('Tablet: verspätete Server-Antwort überschreibt keine neuere Aufnahme', async () => {
  const visits = [];
  const conflicts = [];
  const Outbox = load(async (url, opt) => {
    const b = JSON.parse(opt.body);
    const last = visits.length ? visits.at(-1).id : 0;
    if (b.base !== last) return { ok: false, status: 409, json: async () => ({ error: 'Konflikt' }) };
    visits.push({ id: last + 1, leg: 1, slot: visits.length % 2, score: b.score, darts: 3, bust: 0, client_id: b.client_id });
    return { ok: true, status: 200, json: async () => game(visits.map((v) => ({ ...v }))) };
  });
  Outbox.subscribe((id, info) => { if (info && info.conflict) conflicts.push(info); });
  Outbox.setServer(game());
  const since = Outbox.rev(1);      // Anfrage „Spiel neu laden“ geht raus …
  Outbox.addVisit(1, 60);           // … währenddessen wird eine Aufnahme eingetippt und übertragen
  await tick();
  assert.strictEqual(Outbox.setServer(game(), { since }), false); // alte Antwort kommt zu spät an
  assert.strictEqual(Outbox.view(1).state.players[0].remaining, 441);
  Outbox.addVisit(1, 45);
  await tick();
  assert.strictEqual(conflicts.length, 0);
  assert.strictEqual(visits.length, 2);
  // ohne neue Eingabe wird der Server-Stand übernommen
  assert.strictEqual(Outbox.setServer(game(), { since: Outbox.rev(1) }), true);
});

test('Tablet: Aufnahme korrigieren offline, danach Übertragung in der richtigen Reihenfolge', async () => {
  let online = false;
  const sent = [];
  const Outbox = load(async (url, opt) => {
    if (!online) throw new Error('offline');
    sent.push([opt.method, JSON.parse(opt.body).score]);
    const e = Outbox.entry(1); // Server bestätigt: Stand nach dieser Eingabe
    const b = JSON.parse(opt.body);
    const vs = e.server.visits.map((v) => ({ ...v }));
    if (opt.method === 'POST') vs.push({ id: vs.length + 1, leg: 1, slot: vs.length % 2, score: b.score, darts: 3, bust: 0, client_id: b.client_id });
    else vs.find((v) => v.client_id === b.client_id).score = b.score;
    return { ok: true, status: 200, json: async () => game(vs) };
  });
  Outbox.setServer(game());
  Outbox.addVisit(1, 100);
  Outbox.addVisit(1, 26);
  const first = Outbox.view(1).visits[0];
  Outbox.edit(1, first, 140);
  assert.strictEqual(Outbox.view(1).state.players[0].remaining, 361);
  assert.throws(() => Outbox.edit(1, first, 179), /keine gültige/);
  assert.strictEqual(Outbox.view(1).pending, 3);
  await tick();
  online = true;
  Outbox.retryNow();
  await tick();
  assert.deepStrictEqual(sent, [['POST', 100], ['POST', 26], ['PUT', 140]]);
  assert.strictEqual(Outbox.pendingCount(), 0);
  assert.strictEqual(Outbox.view(1).state.players[0].remaining, 361);
});
