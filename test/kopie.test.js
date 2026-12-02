'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { openDb } = require('../server/db');
const { createService } = require('../server/service');
const { createKopie } = require('../server/kopie');

/** Nachgestelltes Cloudflare: merkt sich Aufrufe, Speicher (KV), Worker und Routen. */
function fakeCloudflare({ zoneName = 'meinverein.de' } = {}) {
  const calls = [];
  const state = { kv: {}, scripts: {}, routes: [], namespaces: [] };
  const ok = (result) => new Response(JSON.stringify({ success: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace('/client/v4', '');
    const m = init.method;
    calls.push(`${m} ${p}${u.search}`);
    if (init.headers.Authorization !== 'Bearer geheim') return new Response(JSON.stringify({ success: false, errors: [{ message: 'Invalid API Token' }] }), { status: 403 });
    if (m === 'GET' && p === '/zones') return ok(u.searchParams.get('name') === zoneName ? [{ id: 'z1', name: zoneName, account: { id: 'a1' } }] : []);
    if (m === 'GET' && p === '/accounts/a1/storage/kv/namespaces') return ok(state.namespaces);
    if (m === 'POST' && p === '/accounts/a1/storage/kv/namespaces') { const n = { id: 'kv1', title: JSON.parse(init.body).title }; state.namespaces.push(n); return ok(n); }
    if (m === 'PUT' && p.startsWith('/accounts/a1/workers/scripts/')) {
      const meta = JSON.parse(await init.body.get('metadata').text());
      state.scripts[p.split('/').pop()] = { meta, code: await init.body.get('worker.mjs').text() };
      return ok({});
    }
    if (m === 'GET' && p === '/zones/z1/workers/routes') return ok(state.routes);
    if (m === 'POST' && p === '/zones/z1/workers/routes') { const r = { id: 'r1', ...JSON.parse(init.body) }; state.routes.push(r); return ok(r); }
    if (m === 'DELETE' && p.startsWith('/zones/z1/workers/routes/')) { state.routes = state.routes.filter((r) => r.id !== p.split('/').pop()); return ok({}); }
    if (m === 'PUT' && p === '/accounts/a1/storage/kv/namespaces/kv1/bulk') {
      for (const e of JSON.parse(init.body)) state.kv[e.key] = { value: e.base64 ? Buffer.from(e.value, 'base64') : Buffer.from(e.value), metadata: e.metadata || null };
      return ok({ successful_key_count: 1 });
    }
    if (m === 'POST' && p === '/accounts/a1/storage/kv/namespaces/kv1/bulk/delete') {
      for (const k of JSON.parse(init.body)) delete state.kv[k];
      return ok({});
    }
    return new Response(JSON.stringify({ success: false, errors: [{ message: `unbekannt: ${m} ${p}` }] }), { status: 404 });
  };
  return { fetchImpl, calls, state };
}

function setup(cfOpts) {
  const db = openDb(':memory:');
  const events = new EventEmitter();
  const svc = createService(db, events);
  const cf = fakeCloudflare(cfOpts);
  const kopie = createKopie({ db, svc, events, fetchImpl: cf.fetchImpl, delays: { change: 20, minGap: 0, retry: 50, start: 10 } });
  return { db, svc, events, cf, kopie };
}

/** Kleines Turnier mit einem beendeten Spiel. */
function tournament(svc) {
  const ids = ['Anna', 'Bernd', 'Carla', 'Dirk'].map((n) => svc.savePlayer({ name: n }).id);
  const c = svc.saveCompetition({ name: 'Vereinsmeisterschaft', format: 'ko', start_score: 301, legs_to_win: 1, ko_legs_to_win: 1 });
  svc.setEntrants(c.id, ids.map((p) => ({ player1_id: p })));
  const comp = svc.startCompetition(c.id);
  const g = comp.fixtures.find((f) => f.round === 1).games[0];
  for (const s of [180, 0, 81]) svc.addVisit(g.id, { score: s });
  return { compId: c.id, gameId: g.id };
}

const text = (cf, key) => cf.state.kv[key] && cf.state.kv[key].value.toString();

test('Kopie bei Cloudflare: Einrichten legt Speicher, Worker und Route an und lädt die Kopie hoch', async () => {
  const { svc, cf, kopie } = setup();
  const { compId, gameId } = tournament(svc);
  await assert.rejects(kopie.setup({ token: 'geheim' }), /Internetadresse/);
  svc.savePublicUrl({ public_url: 'dart.meinverein.de' });
  await assert.rejects(kopie.setup({ token: 'falsch' }), /lehnt den Schlüssel ab/);
  const st = await kopie.setup({ token: 'geheim' });
  assert.strictEqual(st.configured, true);
  assert.strictEqual(st.host, 'dart.meinverein.de');
  assert.ok(st.last_upload && st.size > 0);
  assert.ok(!JSON.stringify(st).includes('geheim'), 'Schlüssel wird nie zurückgegeben');
  // Domain: erst dart.meinverein.de, dann meinverein.de
  assert.deepStrictEqual(cf.calls.filter((c) => c.startsWith('GET /zones?')).slice(-2), ['GET /zones?name=dart.meinverein.de', 'GET /zones?name=meinverein.de']);
  assert.deepStrictEqual(cf.state.namespaces.map((n) => n.title), ['dartscorer-kopie']);
  const script = cf.state.scripts['dartscorer-kopie'];
  assert.deepStrictEqual(script.meta.bindings, [{ type: 'kv_namespace', name: 'KOPIE', namespace_id: 'kv1' }]);
  assert.match(script.code, /export default/);
  assert.deepStrictEqual(cf.state.routes.map((r) => [r.pattern, r.script]), [['dart.meinverein.de/*', 'dartscorer-kopie']]);
  // Inhalt der Kopie: Daten von /turnier und die Dateien der Seite, je ein Eintrag
  for (const p of ['/api/public/competitions', `/api/public/competitions/${compId}`, `/api/public/competitions/${compId}/records`,
    `/api/public/competitions/${compId}/stats?phase=alle`, `/api/public/competitions/${compId}/stats?phase=ko`, `/api/public/games/${gameId}`]) {
    assert.ok(text(cf, `a:${p}`), `fehlt: ${p}`);
  }
  assert.strictEqual(JSON.parse(text(cf, 'a:/api/public/competitions'))[0].name, 'Vereinsmeisterschaft');
  for (const f of ['/turnier', '/js/turnier.js', '/js/common.js', '/css/style.css', '/css/tokens.css', '/css/turnier.css']) assert.ok(cf.state.kv[`f:${f}`], `fehlt: ${f}`);
  assert.match(cf.state.kv['f:/css/style.css'].metadata.t, /text\/css/);
  assert.ok(Object.keys(cf.state.kv).some((k) => k.endsWith('.woff2')), 'Schriften');
  assert.ok(JSON.parse(text(cf, 'meta')).at);
  // Nichts geändert → nichts hochladen; nach einer Änderung nur die geänderten Einträge
  const bulks = () => cf.calls.filter((c) => c.endsWith('/bulk')).length;
  const before = bulks();
  await kopie.upload();
  assert.strictEqual(bulks(), before);
  svc.savePlayer({ name: 'Erik' });
  await kopie.upload();
  assert.strictEqual(bulks(), before, 'Spieler ohne Wettbewerb ändern die Statistik nicht');
  svc.addVisit(gameId, { score: 60 });
  const st2 = await kopie.upload();
  assert.strictEqual(bulks(), before + 1);
  assert.ok(st2.changed > 0 && st2.changed < 12, `nur geänderte Einträge, nicht die Dateien (${st2.changed})`);
  // Gelöschter Wettbewerb → seine Einträge werden entfernt
  const c2 = svc.saveCompetition({ name: 'Zweites', format: 'ko', start_score: 301, legs_to_win: 1, ko_legs_to_win: 1 });
  svc.setEntrants(c2.id, ['Anna', 'Bernd'].map((n) => ({ player1_id: svc.listPlayers().find((x) => x.name === n).id })));
  svc.startCompetition(c2.id);
  await kopie.upload();
  assert.ok(cf.state.kv[`a:/api/public/competitions/${c2.id}`]);
  svc.deleteCompetition(c2.id);
  await kopie.upload();
  assert.ok(!cf.state.kv[`a:/api/public/competitions/${c2.id}`], 'Einträge gelöschter Wettbewerbe verschwinden');
  // Ausschalten: Route weg, Schlüssel vergessen
  const off = await kopie.disable();
  assert.strictEqual(off.configured, false);
  assert.strictEqual(cf.state.routes.length, 0);
});

test('Kopie bei Cloudflare: wird nach Änderungen automatisch hochgeladen', async () => {
  const { svc, cf, kopie } = setup();
  const { gameId } = tournament(svc);
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  const n = cf.calls.filter((c) => c.endsWith('/bulk')).length;
  svc.addVisit(gameId, { score: 100 });
  svc.addVisit(gameId, { score: 26 });
  await new Promise((r) => setTimeout(r, 150));
  assert.strictEqual(cf.calls.filter((c) => c.endsWith('/bulk')).length, n + 1, 'mehrere Würfe → einmal hochladen');
});

test('Kopie bei Cloudflare: Worker liefert die Kopie, wenn der Pi aus ist', async () => {
  const { svc, cf, kopie } = setup();
  const { compId } = tournament(svc);
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const conv = (b, type) => (type === 'json' ? JSON.parse(b.toString()) : type === 'text' ? b.toString() : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const env = { KOPIE: {
    get: async (k, o) => (cf.state.kv[k] ? conv(cf.state.kv[k].value, o.type) : null),
    getWithMetadata: async (k, o) => (cf.state.kv[k] ? { value: conv(cf.state.kv[k].value, o.type), metadata: cf.state.kv[k].metadata } : { value: null, metadata: null }),
  } };
  const realFetch = globalThis.fetch;
  let piOn = true;
  globalThis.fetch = async () => (piOn ? new Response('vom Pi', { status: 200 }) : new Response('Error 1033', { status: 530 }));
  try {
    const get = (p, init) => worker.fetch(new Request(`https://dart.meinverein.de${p}`, init), env);
    // Pi an: alles kommt vom Pi
    assert.strictEqual(await (await get('/turnier')).text(), 'vom Pi');
    // Pi aus: Kopie
    piOn = false;
    let r = await get('/api/public/competitions');
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json())[0].name, 'Vereinsmeisterschaft');
    r = await get(`/api/public/competitions/${compId}/stats?phase=alle`);
    assert.ok(Array.isArray(await r.json()));
    r = await get('/turnier');
    const html = await r.text();
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(html, /Kopie der Statistiken\. Stand vom \d\d\.\d\d\.\d{4}/);
    assert.match(html, /\/js\/turnier\.js/);
    r = await get('/css/style.css');
    assert.match(r.headers.get('content-type'), /text\/css/);
    r = await get('/live');
    assert.match(await r.text(), /Gerade wird nicht gespielt/);
    assert.strictEqual((await get('/api/live')).status, 503);
    assert.strictEqual((await get('/api/public/games/99999')).status, 404);
    assert.strictEqual((await get('/api/auth/login', { method: 'POST', body: '{}' })).status, 503);
    // Pi gar nicht erreichbar (Verbindung bricht ab) → ebenfalls Kopie
    globalThis.fetch = async () => { throw new Error('weg'); };
    assert.strictEqual((await get('/api/public/competitions')).status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});
