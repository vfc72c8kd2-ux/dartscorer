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
    if (m === 'GET' && p === '/accounts/a1/storage/kv/namespaces/kv1/keys') {
      const prefix = u.searchParams.get('prefix') || '';
      return ok(Object.keys(state.kv).filter((k) => k.startsWith(prefix)).map((k) => ({ name: k, metadata: state.kv[k].metadata })));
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
  assert.strictEqual(text(cf, 'a:/api/public/players'), '[]', 'Spielerseiten erst nach dem Turnier (Schreibvorgänge sparen)');
  assert.strictEqual(text(cf, 'a:/api/public/years'), '[]', 'Jahresstatistik ebenso');
  assert.strictEqual(JSON.parse(text(cf, 'a:/api/public/competitions'))[0].name, 'Vereinsmeisterschaft');
  for (const f of ['/turnier', '/js/turnier.js', '/js/common.js', '/js/mode.js', '/css/style.css', '/css/tokens.css', '/css/turnier.css']) assert.ok(cf.state.kv[`f:${f}`], `fehlt: ${f}`);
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

/** Worker-Umgebung über dem nachgestellten Speicher (lesen, schreiben, auflisten). */
function workerEnv(cf, now) {
  const conv = (b, type) => (type === 'json' ? JSON.parse(b.toString()) : type === 'text' ? b.toString() : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  return { TEST_NOW: now, KOPIE: {
    get: async (k, o = {}) => (cf.state.kv[k] ? conv(cf.state.kv[k].value, o.type) : null),
    getWithMetadata: async (k, o = {}) => (cf.state.kv[k] ? { value: conv(cf.state.kv[k].value, o.type), metadata: cf.state.kv[k].metadata } : { value: null, metadata: null }),
    put: async (k, v, o = {}) => { cf.state.kv[k] = { value: Buffer.from(v), metadata: o.metadata || null }; },
    list: async ({ prefix = '' } = {}) => ({ keys: Object.keys(cf.state.kv).filter((k) => k.startsWith(prefix)).map((k) => ({ name: k, metadata: cf.state.kv[k].metadata })), list_complete: true }),
  } };
}

test('Online-Anmeldung: Seite bei Cloudflare nimmt Anmeldungen und Austragen mit Vereins-Code an, auch wenn der Pi aus ist', async () => {
  const { svc, cf, kopie } = setup();
  svc.savePlayer({ name: 'Anna Schmidt' });
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  assert.throws(() => kopie.saveSignup({ on: true, weekday: 3, code: 'ab' }), /mindestens 3 Zeichen/);
  kopie.saveSignup({ on: true, weekday: 3, code: 'Bull180' });
  await kopie.upload();
  const meta = JSON.parse(text(cf, 'reg:meta'));
  assert.strictEqual(meta.on, true);
  assert.strictEqual(meta.weekday, 3);
  assert.ok(!JSON.stringify(meta).includes('Bull180'), 'Code nur als Prüfsumme');
  assert.deepStrictEqual(meta.names, ['Anna Schmidt']);
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const env = workerEnv(cf, '2026-12-08T10:00:00Z');            // Dienstag → Training am Mittwoch, 09.12.
  const realFetch = globalThis.fetch;
  let piCalls = 0;
  globalThis.fetch = async () => { piCalls++; return new Response('Error 1033', { status: 530 }); };
  try {
    const call = async (method, body) => {
      const r = await worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api', { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), env);
      return { status: r.status, data: await r.json() };
    };
    const page = await worker.fetch(new Request('https://dart.meinverein.de/anmeldung'), env);
    const html = await page.text();
    assert.match(html, /Ich bin dabei/);
    assert.match(html, /Hier austragen/);
    assert.ok(!/Abgesagt|Ich komme nicht/.test(html), 'keine Absagen mehr auf der Seite');
    let r = await call('GET');
    assert.strictEqual(r.data.date, '2026-12-09');
    assert.strictEqual(r.data.label, 'Training am Mittwoch, 09.12.2026');
    assert.deepStrictEqual(r.data.list, []);
    assert.strictEqual((await call('POST', { name: 'Gast Gerd', code: 'falsch', coming: true })).status, 403);
    assert.strictEqual((await call('POST', { name: 'x', code: 'bull180', coming: true })).status, 400, 'zu kurzer Name');
    r = await call('POST', { name: '  anna   schmidt ', code: ' bull180 ', coming: true });   // Groß/Klein und Leerzeichen egal
    assert.strictEqual(r.status, 200);
    r = await call('POST', { name: 'Gast Gerd', code: 'BULL180', coming: true });
    r = await call('POST', { name: 'Bernd', code: 'Bull180', coming: false });
    assert.deepStrictEqual(r.data.list, [{ name: 'anna schmidt', coming: true }, { name: 'Gast Gerd', coming: true }], 'Ausgetragene stehen nicht in der Liste');
    r = await call('POST', { name: 'Bernd', code: 'Bull180', coming: true });   // umentschieden: derselbe Eintrag
    assert.strictEqual(r.data.list.filter((x) => x.name === 'Bernd').length, 1);
    r = await call('POST', { name: 'Bernd', code: 'Bull180', coming: false });   // wieder ausgetragen
    assert.ok(!r.data.list.some((x) => x.name === 'Bernd'));
    assert.strictEqual(piCalls, 0, 'Anmeldung fragt den Pi gar nicht');
  } finally {
    globalThis.fetch = realFetch;
  }
  // Ohne Vereins-Code (Standard): kein Code nötig
  kopie.saveSignup({ on: true, weekday: 3, code: '' });
  await kopie.upload();
  let open = await (await worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api'), env)).json();
  assert.strictEqual(open.needsCode, false);
  const ohne = await worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api', { method: 'POST', body: JSON.stringify({ name: 'Dora', coming: true }) }), env);
  assert.strictEqual(ohne.status, 200);
  assert.ok((await ohne.json()).list.some((x) => x.name === 'Dora'));
  // Ausgeschaltet → Seite sagt das
  kopie.saveSignup({ on: false, weekday: 3, code: 'Bull180' });
  await kopie.upload();
  const off = await (await worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api'), env)).json();
  assert.strictEqual(off.on, false);
});

test('Online-Anmeldung: Pi legt am Trainingstag das Training an, neue Spieler und Teilnehmer', async () => {
  const { svc, cf, kopie } = setup();
  const anna = svc.savePlayer({ name: 'Anna Schmidt' }).id;
  const bernd = svc.savePlayer({ name: 'Bernd' }).id;
  const vorlage = svc.saveCompetition({ name: 'Vorlage', format: 'groups_ko', groups_count: 2, qualifiers: 2, start_score: 501, legs_to_win: 2, ko_legs_to_win: 3, bull_after: 45 });
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  kopie.saveSignup({ on: true, weekday: 3, code: 'Bull180', template: vorlage.id });
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  await kopie.upload();
  const env = workerEnv(cf, '2026-12-08T18:00:00Z');
  const post = (name, coming) => worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, code: 'bull180', coming }) }), env);
  await post('anna schmidt', true);
  await post('Gast Gerd', true);
  await post('Bernd', false);
  await post('Carla', false);
  // Dienstag: noch kein Trainingstag → nichts passiert
  let st = await kopie.importSignups({ now: new Date('2026-12-08T18:00:00Z') });
  assert.strictEqual(st.skipped, 'kein Trainingstag');
  // Mittwoch: Training nach Vorlage, Gast angelegt, Zusagen als Teilnehmer, Absagen nicht
  st = await kopie.importSignups({ now: new Date('2026-12-09T16:00:00Z') });
  const t = svc.getCompetition(st.competition_id);
  assert.strictEqual(t.name, 'Training 09.12.2026');
  assert.strictEqual(t.date, '2026-12-09');
  assert.strictEqual(t.format, 'groups_ko');
  assert.strictEqual(t.legs_to_win, 2);
  assert.strictEqual(t.bull_after, 45);
  const gerd = svc.listPlayers().find((p) => p.name === 'Gast Gerd');
  assert.ok(gerd, 'neuer Spieler angelegt');
  assert.ok(!svc.listPlayers().some((p) => p.name === 'Carla'), 'wer absagt, wird nicht angelegt');
  assert.deepStrictEqual(t.entrants.map((e) => e.player1_id).sort(), [anna, gerd.id].sort());
  assert.strictEqual(st.count, 2);
  // Bernd sagt doch zu, Anna ab → nächstes Abholen passt die Teilnehmer an (kein zweites Training)
  await post('Bernd', true);
  await post('Anna Schmidt', false);
  st = await kopie.importSignups({ now: new Date('2026-12-09T17:00:00Z') });
  assert.strictEqual(st.competition_id, t.id);
  assert.deepStrictEqual(svc.getCompetition(t.id).entrants.map((e) => e.player1_id).sort(), [bernd, gerd.id].sort());
  // Training gestartet → Anmeldung zeigt die nächste Woche, Abholen ändert nichts mehr
  const dirk = svc.savePlayer({ name: 'Dirk' }).id;
  svc.setEntrants(t.id, [bernd, gerd.id, anna, dirk].map((id) => ({ player1_id: id })));
  svc.startCompetition(t.id);
  st = await kopie.importSignups({ now: new Date('2026-12-09T18:00:00Z') });
  assert.strictEqual(st.skipped, 'Training läuft schon');
  await kopie.upload();
  assert.deepStrictEqual(JSON.parse(text(cf, 'reg:meta')).closed, ['2026-12-09']);
  const r = await (await worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api'), workerEnv(cf, '2026-12-09T19:00:00Z'))).json();
  assert.strictEqual(r.date, '2026-12-16', 'nach dem Start: nächste Woche');
});

test('Online-Anmeldung: Verwaltung sieht die Liste und kann Einträge entfernen (kommen auch bei alter Liste nicht zurück)', async () => {
  const { svc, cf, kopie } = setup();
  svc.savePlayer({ name: 'Anna Schmidt' });
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  kopie.saveSignup({ on: true, weekday: 3, code: '' });
  await kopie.upload();
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const post = (name, coming, now) => worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, coming }) }), workerEnv(cf, now));
  await post('Anna Schmidt', true, '2026-12-08T10:00:00Z');
  await post('Quatsch Eintrag', true, '2026-12-08T10:01:00Z');
  await post('Bernd', false, '2026-12-08T10:02:00Z');
  // Dienstag: Liste fürs Training am Mittwoch, Zusagen zuerst
  let l = await kopie.signupList({ now: new Date('2026-12-08T12:00:00Z') });
  assert.strictEqual(l.date, '2026-12-09');
  assert.deepStrictEqual(l.list.map((x) => x.name), ['Anna Schmidt', 'Quatsch Eintrag'], 'nur wer dabei ist');
  // Mittwoch: Training angelegt, dann Eintrag entfernen → weg bei Cloudflare und aus dem Training
  const st = await kopie.importSignups({ now: new Date('2026-12-09T16:00:00Z') });
  assert.strictEqual(svc.getCompetition(st.competition_id).entrants.length, 2);
  const key = l.list.find((x) => x.name === 'Quatsch Eintrag').key;
  const stale = cf.state.kv[key];
  await kopie.removeSignup({ key });
  assert.ok(!cf.state.kv[key], 'bei Cloudflare gelöscht');
  const names = () => svc.getCompetition(st.competition_id).entrants.map((e) => svc.listPlayers().find((p) => p.id === e.player1_id).name);
  assert.deepStrictEqual(names(), ['Anna Schmidt']);
  await assert.rejects(kopie.removeSignup({ key }), /gibt es nicht mehr/);
  await assert.rejects(kopie.removeSignup({ key: 'a:/api/public/tv' }), /Unbekannter Eintrag/);
  // Liste bei Cloudflare noch alt (Eintrag taucht wieder auf) → wird trotzdem nicht wieder eingetragen
  cf.state.kv[key] = stale;
  await kopie.importSignups({ now: new Date('2026-12-09T16:10:00Z') });
  assert.deepStrictEqual(names(), ['Anna Schmidt']);
  l = await kopie.signupList({ now: new Date('2026-12-09T16:10:00Z') });
  assert.ok(!l.list.some((x) => x.key === key));
  // Meldet sich der Name danach neu an, zählt das wieder
  await post('Quatsch Eintrag', true, '2026-12-09T16:20:00Z');
  await kopie.importSignups({ now: new Date('2026-12-09T16:30:00Z') });
  assert.deepStrictEqual(names().sort(), ['Anna Schmidt', 'Quatsch Eintrag']);
});

/** Trainingsabend am Mittwoch, 09.12.2026: Anmelden über die Seite bei Cloudflare, Abholen durch den Pi. */
async function trainingNight() {
  const { svc, cf, kopie } = setup();
  for (const name of ['Anna', 'Bernd', 'Carla']) svc.savePlayer({ name });
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  kopie.saveSignup({ on: true, weekday: 3, code: '' });
  await kopie.upload();
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const at = (time) => `2026-12-09T${time}:00Z`;
  let comp = null;
  const pid = (name) => svc.listPlayers().find((p) => p.name === name).id;
  const names = () => svc.getCompetition(comp).entrants.map((e) => e.name).sort();
  return {
    svc, cf, kopie, names,
    post: (time, name, coming) => worker.fetch(new Request('https://dart.meinverein.de/anmeldung/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, coming }) }), workerEnv(cf, at(time))),
    pull: async (time) => { comp = (await kopie.importSignups({ now: new Date(at(time)) })).competition_id || comp; return names(); },
    /** Turnierleitung setzt die Teilnehmer von Hand. */
    byHand: (...list) => svc.setEntrants(comp, list.map((n) => ({ player1_id: pid(n) }))),
  };
}

test('Online-Anmeldung: von Hand Entfernte trägt der Abgleich nicht wieder ein', async () => {
  const n = await trainingNight();
  await n.post('15:00', 'Anna', true);
  await n.post('15:01', 'Bernd', true);
  assert.deepStrictEqual(await n.pull('16:00'), ['Anna', 'Bernd']);
  n.byHand('Bernd');
  assert.deepStrictEqual(await n.pull('16:02'), ['Bernd']);
  // andere Anmeldungen kommen weiter an, Anna bleibt draußen
  await n.post('16:03', 'Carla', true);
  assert.deepStrictEqual(await n.pull('16:04'), ['Bernd', 'Carla']);
  // meldet sich Anna danach neu an, zählt das wieder
  await n.post('16:10', 'Anna', true);
  assert.deepStrictEqual(await n.pull('16:12'), ['Anna', 'Bernd', 'Carla']);
});

test('Online-Anmeldung: wer abgesagt hat und von Hand eingetragen wird, bleibt drin', async () => {
  const n = await trainingNight();
  await n.post('15:00', 'Anna', true);
  await n.post('15:01', 'Bernd', false);
  assert.deepStrictEqual(await n.pull('16:00'), ['Anna']);
  n.byHand('Anna', 'Bernd');
  assert.deepStrictEqual(await n.pull('16:02'), ['Anna', 'Bernd']);
  assert.deepStrictEqual(await n.pull('16:04'), ['Anna', 'Bernd']);
  // Absage kam erst nach dem letzten Abholen, Carla wurde inzwischen von Hand eingetragen
  await n.post('16:05', 'Carla', false);
  n.byHand('Anna', 'Bernd', 'Carla');
  assert.deepStrictEqual(await n.pull('16:06'), ['Anna', 'Bernd', 'Carla']);
  // sagt Bernd später noch einmal ab, zählt das wieder
  await n.post('16:10', 'Bernd', false);
  assert.deepStrictEqual(await n.pull('16:12'), ['Anna', 'Carla']);
});

test('Online-Anmeldung: Änderung von Hand während des Abholens geht nicht verloren', async () => {
  const n = await trainingNight();
  await n.post('15:00', 'Anna', true);
  await n.post('15:01', 'Bernd', true);
  await n.pull('16:00');
  await n.post('16:01', 'Carla', true);
  const pulling = n.pull('16:02');   // Antwort von Cloudflare steht noch aus
  n.byHand('Bernd');
  assert.deepStrictEqual(await pulling, ['Bernd', 'Carla']);
});

test('Online-Anmeldung: in der Liste entfernt und gleich wieder angemeldet zählt', async () => {
  const n = await trainingNight();
  await n.post('15:00', 'Anna', true);
  await n.post('15:01', 'Bernd', true);
  await n.pull('16:00');
  await n.kopie.removeSignup({ key: 's:2026-12-09:anna' });
  assert.deepStrictEqual(n.names(), ['Bernd']);
  await n.post('16:01', 'Anna', true);
  assert.deepStrictEqual(await n.pull('16:02'), ['Anna', 'Bernd']);
});

test('Anmeldeseite: eingebettetes Logo ist dasselbe wie public/icons/logo-klein.svg', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const svg = fs.readFileSync(path.join(root, 'public/icons/logo-klein.svg'), 'utf8').replace(/\n\s*/g, '');
  const worker = fs.readFileSync(path.join(root, 'deploy/cloudflare-kopie.mjs'), 'utf8');
  assert.ok(worker.includes(`const LOGO = '${svg}'`), 'Logo im Worker und in public/icons unterscheiden sich');
});

/** Turniere von zuhause: Pi eingerichtet, Seite „Turnier anlegen“ bei Cloudflare mit Schlüssel. */
async function planSetup({ training = true } = {}) {
  const { svc, cf, kopie } = setup();
  svc.savePlayer({ name: 'Anna' });
  const vorlage = svc.saveCompetition({ name: 'Vorlage 301', format: 'groups_ko', groups_count: 2, qualifiers: 2, start_score: 301, legs_to_win: 2, ko_legs_to_win: 3 });
  svc.saveCompetition({ name: 'Anderes', format: 'ko', start_score: 501, ko_legs_to_win: 2 });
  await assert.rejects(kopie.setPlanKey({ on: true }), /Zuerst die Kopie/);
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  if (training) kopie.saveSignup({ on: true, weekday: 3, code: '' });
  const link = (await kopie.setPlanKey({ on: true })).link;
  const key = new URL(link).hash.slice('#key='.length);
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const call = async (path, now, body, k) => {
    const r = await worker.fetch(new Request(`https://dart.meinverein.de${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(k ? { 'x-dm-key': k } : {}) }, body: body && JSON.stringify(body) }), workerEnv(cf, now));
    return { status: r.status, data: await r.json() };
  };
  return { svc, cf, kopie, key, vorlage,
    plan: (now, body, k = key) => call('/anmeldung/anlegen/api', now, body, k),
    signup: (now, body) => call('/anmeldung/api', now, body) };
}

test('Turnier von zuhause: nur mit Schlüssel, erscheint bei der Anmeldung, der Pi legt es am Turniertag an', async () => {
  const { svc, cf, kopie, key, vorlage, plan, signup } = await planSetup();
  const di = '2026-12-29T18:00:00Z';                        // Dienstag; Training Mittwoch 30.12., Turnier Freitag 01.01.
  assert.ok(key.length >= 32);
  assert.ok(!Object.values(cf.state.kv).some((e) => e.value.toString().includes(key)), 'Schlüssel liegt nur als Prüfsumme bei Cloudflare');
  const turnier = { name: 'Neujahrsturnier', date: '2027-01-01', time: '18:30', template: vorlage.id };
  assert.strictEqual((await plan(di, turnier, 'falsch')).status, 403);
  assert.strictEqual((await plan(di, turnier, '')).status, 403);
  assert.strictEqual((await plan(di, undefined, 'falsch')).status, 403, 'auch Lesen nur mit Schlüssel');
  for (const falsch of [{ name: 'x' }, { date: '2026-12-28' }, { date: '2027-02-30' }, { date: '' }, { time: '25:00' }]) {
    assert.strictEqual((await plan(di, { ...turnier, ...falsch })).status, 400, JSON.stringify(falsch));
  }
  let r = await plan(di, turnier);
  assert.strictEqual(r.status, 200);
  const id = r.data.saved;
  assert.deepStrictEqual(r.data.templates.find((t) => t.id === vorlage.id).info, 'Gruppen und K.-o., 301, Gruppen Best of 3, K.-o. Best of 5');
  // Anmeldeseite: Training und Turnier, jeder wählt
  r = await signup(di);
  assert.deepStrictEqual(r.data.slots.map((s) => [s.title, s.when]), [['Training', 'Mittwoch, 30.12.2026'], ['Neujahrsturnier', 'Freitag, 01.01.2027, 18:30\u00a0Uhr']]);
  await signup(di, { name: 'Anna', coming: true, slot: id });
  r = await signup(di, { name: 'Gast Gerd', coming: true, slot: id });
  await signup(di, { name: 'Bernd', coming: true });
  r = await signup(di);
  assert.deepStrictEqual(r.data.slots.map((s) => s.list.map((x) => x.name)), [['Bernd'], ['Anna', 'Gast Gerd']]);
  assert.strictEqual((await signup(di, { name: 'Carla', coming: true, slot: 'e00000000' })).status, 409);
  assert.strictEqual((await plan(di)).data.events[0].count, 2);
  // Ändern behält die Anmeldungen
  await plan(di, { ...turnier, id, time: '19:00' });
  r = await signup(di);
  assert.strictEqual(r.data.slots[1].when, 'Freitag, 01.01.2027, 19:00\u00a0Uhr');
  assert.strictEqual(r.data.slots[1].list.length, 2);
  // Verwaltung: Liste und Entfernen
  const l = await kopie.signupList({ now: new Date(di) });
  assert.deepStrictEqual(l.events.map((e) => [e.name, e.list.length]), [['Neujahrsturnier', 2]]);
  // Vorher passiert am Pi nichts, am Turniertag kommt der Entwurf
  const count = () => svc.listCompetitions().length;
  const before = count();
  await kopie.importEvents({ now: new Date('2026-12-31T18:00:00Z') });
  assert.strictEqual(count(), before);
  const fr = { now: new Date('2027-01-01T15:00:00Z') };
  await kopie.importEvents(fr);
  const comp = svc.getCompetition(svc.listCompetitions().find((c) => c.name === 'Neujahrsturnier').id);
  assert.deepStrictEqual([comp.status, comp.date, comp.format, comp.start_score], ['draft', '2027-01-01', 'groups_ko', 301]);
  assert.deepStrictEqual(comp.entrants.map((e) => e.name).sort(), ['Anna', 'Gast Gerd']);
  await kopie.importEvents(fr);
  assert.strictEqual(count(), before + 1, 'nicht doppelt');
  await kopie.removeSignup({ key: `e:${id}:${encodeURIComponent('gast gerd')}` });
  assert.deepStrictEqual(svc.getCompetition(comp.id).entrants.map((e) => e.name), ['Anna']);
  // Von Hand geändert: bleibt, neue Anmeldungen kommen dazu
  svc.setEntrants(comp.id, []);
  await signup('2027-01-01T15:30:00Z', { name: 'Carla', coming: true, slot: id });
  await signup('2027-01-01T15:31:00Z', { name: 'Dirk', coming: true, slot: id });
  await kopie.importEvents(fr);
  assert.deepStrictEqual(svc.getCompetition(comp.id).entrants.map((e) => e.name).sort(), ['Carla', 'Dirk']);
  // Gestartet: keine Anmeldung und keine Änderung mehr
  svc.startCompetition(svc.saveCompetition({ ...comp, format: 'ko' }, comp.id).id);
  await kopie.upload();
  r = await signup('2027-01-01T17:00:00Z');
  assert.deepStrictEqual(r.data.slots.map((s) => s.title), ['Training']);
  assert.strictEqual((await plan('2027-01-01T17:00:00Z', { ...turnier, id })).status, 404);
});

test('Turnier von zuhause: absagen, neuer Schlüssel, ausschalten, auch ohne Online-Anmeldung zum Training', async () => {
  const { svc, kopie, key, plan, signup } = await planSetup({ training: false });
  const now = '2026-12-29T18:00:00Z';
  assert.strictEqual((await signup(now)).data.on, false, 'nichts geplant, Training aus');
  const a = (await plan(now, { name: 'Neujahrsturnier', date: '2027-01-01' })).data.saved;
  const b = (await plan(now, { name: 'Dreikönigsturnier', date: '2027-01-06' })).data.saved;
  assert.deepStrictEqual((await signup(now)).data.slots.map((s) => s.title), ['Neujahrsturnier', 'Dreikönigsturnier']);
  assert.strictEqual((await signup(now, { name: 'Anna', coming: true })).status, 409, 'Training ist aus');
  await plan(now, { id: a, cancel: true });
  assert.deepStrictEqual((await signup(now)).data.slots.map((s) => s.id), [b]);
  await kopie.importEvents({ now: new Date('2027-01-01T12:00:00Z') });
  assert.ok(!svc.listCompetitions().some((c) => c.name === 'Neujahrsturnier'), 'abgesagt → wird nicht angelegt');
  // In der Verwaltung gelöscht → kommt beim nächsten Abgleich nicht zurück
  const drei = { now: new Date('2027-01-06T12:00:00Z') };
  await kopie.importEvents(drei);
  svc.deleteCompetition(svc.listCompetitions().find((c) => c.name === 'Dreikönigsturnier').id);
  await kopie.importEvents(drei);
  assert.ok(!svc.listCompetitions().some((c) => c.name === 'Dreikönigsturnier'));
  // Neuer Schlüssel: der alte gilt nicht mehr
  const neu = new URL((await kopie.setPlanKey({ on: true })).link).hash.slice(5);
  assert.notStrictEqual(neu, key);
  assert.strictEqual((await plan(now)).status, 403);
  assert.strictEqual((await plan(now, undefined, neu)).status, 200);
  await kopie.setPlanKey({ on: false });
  assert.strictEqual((await plan(now, undefined, neu)).status, 403);
  assert.strictEqual((await plan(now, undefined, '')).status, 403);
});

test('Anmeldeseite: Hinweis auf Veröffentlichung, Links zu Impressum und Datenschutz nur wenn eingeschaltet, alte Anmeldungen gelöscht', async () => {
  const { svc, cf, kopie } = setup();
  svc.savePublicUrl({ public_url: 'https://dart.meinverein.de' });
  await kopie.setup({ token: 'geheim' });
  kopie.saveSignup({ on: true, weekday: 3 });
  await kopie.upload();
  const worker = (await import('../deploy/cloudflare-kopie.mjs')).default;
  const html = async (path = '/anmeldung') => (await worker.fetch(new Request(`https://dart.meinverein.de${path}`), workerEnv(cf, '2026-12-08T10:00:00Z'))).text();
  assert.match(await html(), /im Internet für alle zu sehen[\s\S]*unter 16/);
  assert.ok(!/Impressum|datenschutz/.test(await html()));
  const club = { on: true, name: 'DC Test', street: 'Testweg 1', city: '12345 Teststadt', board: 'Test Person', email: 'test@example.org' };
  svc.saveLegal(club);
  await kopie.upload();
  assert.match(await html(), /href="\/turnier#\/impressum"[\s\S]*href="\/turnier#\/datenschutz"/);
  const legal = JSON.parse(text(cf, 'a:/api/public/legal'));
  assert.deepStrictEqual([legal.name, legal.signup, legal.internet, legal.copy], ['DC Test', true, true, true]);
  svc.saveLegal({ ...club, imprint_url: 'https://verein.example/impressum?a="b' });
  await kopie.upload();
  assert.match(await html(), /href="https:\/\/verein\.example\/impressum\?a=&quot;b"/);
  // Anmeldungen früherer Trainings: nach einem halben Jahr weg, jüngere bleiben
  for (const day of ['2026-06-03', '2026-09-02']) cf.state.kv[`s:${day}:anna`] = { value: Buffer.from('1'), metadata: { n: 'Anna', c: 1, t: `${day}T10:00:00Z` } };
  await kopie.importSignups({ now: new Date('2026-12-09T10:00:00Z') });
  assert.deepStrictEqual(Object.keys(cf.state.kv).filter((k) => k.startsWith('s:')), ['s:2026-09-02:anna']);
});
