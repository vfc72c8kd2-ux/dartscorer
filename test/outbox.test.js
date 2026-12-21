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
