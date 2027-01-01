'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../server/db');
const { createApp } = require('../server/app');

async function startServer() {
  const { app } = createApp(openDb(':memory:'));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

/** Kleiner HTTP-Client mit Cookie-Speicher. */
function client(base) {
  let cookie = '';
  return async (method, url, body, { csrf = true } = {}) => {
    const res = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: { ...(csrf ? { 'X-DM': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, location: res.headers.get('location') };
  };
}

test('Ersteinrichtung, Login und Rollen', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const anon = client(base);
  const admin = client(base);
  const scorer = client(base);

  assert.strictEqual((await anon('GET', '/api/auth/me')).data.setupNeeded, true);
  assert.strictEqual((await anon('GET', '/api/players')).status, 401);
  assert.strictEqual((await anon('GET', '/')).status, 302, 'Verwaltung leitet zum Login');
  assert.strictEqual((await anon('GET', '/live')).status, 200, 'Live ist öffentlich');
  assert.strictEqual((await anon('GET', '/api/live')).status, 200);

  assert.strictEqual((await admin('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' })).status, 200);
  assert.strictEqual((await anon('POST', '/api/auth/setup', { username: 'x', password: 'geheim123' })).status, 403, 'Setup nur einmal');

  // CSRF-Header ist Pflicht
  assert.strictEqual((await admin('POST', '/api/players', { name: 'A' }, { csrf: false })).status, 403);
  const p1 = (await admin('POST', '/api/players', { name: 'Anna' })).data;
  const p2 = (await admin('POST', '/api/players', { name: 'Ben' })).data;

  assert.strictEqual((await admin('POST', '/api/users', { username: 'tablet', password: 'abc', role: 'scorer' })).status, 400, 'Passwort zu kurz');
  assert.strictEqual((await admin('POST', '/api/users', { username: 'tablet', password: 'tablet1', role: 'scorer' })).status, 200);

  assert.strictEqual((await scorer('POST', '/api/auth/login', { username: 'tablet', password: 'falsch' })).status, 401);
  assert.strictEqual((await scorer('POST', '/api/auth/login', { username: 'tablet', password: 'tablet1' })).status, 200);

  // Schreiber: Scorer ja, Verwaltung nein
  assert.strictEqual((await scorer('GET', '/scorer')).status, 200);
  assert.match((await scorer('GET', '/')).location, /denied=1/);
  assert.strictEqual((await scorer('GET', '/api/competitions')).status, 403);
  assert.strictEqual((await scorer('POST', '/api/players', { name: 'X' })).status, 403);
  assert.strictEqual((await scorer('GET', '/api/users')).status, 403);
  const m = await scorer('POST', '/api/games', { a: [p1.id], b: [p2.id], start_score: 301, legs_to_win: 1 });
  assert.strictEqual(m.status, 200);
  assert.strictEqual((await scorer('POST', `/api/games/${m.data.id}/visits`, { score: 60 })).status, 200);

  // Letzter Admin bleibt geschützt
  const users = (await admin('GET', '/api/users')).data;
  const me = users.find((u) => u.username === 'chef');
  assert.strictEqual((await admin('DELETE', `/api/users/${me.id}`)).status, 400);
  assert.strictEqual((await admin('PUT', `/api/users/${me.id}`, { role: 'scorer' })).status, 400);

  // Passwortänderung beendet Sitzungen des Benutzers
  const tablet = users.find((u) => u.username === 'tablet');
  await admin('PUT', `/api/users/${tablet.id}`, { password: 'neuesPW1' });
  assert.strictEqual((await scorer('GET', '/api/games')).status, 401);

  await admin('POST', '/api/auth/logout');
  assert.strictEqual((await admin('GET', '/api/players')).status, 401);
});

test('Offline-Übertragung: Wiederholung und Konflikte', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const api = client(base);
  await api('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' });
  const a = (await api('POST', '/api/players', { name: 'A' })).data;
  const b = (await api('POST', '/api/players', { name: 'B' })).data;
  const id = (await api('POST', '/api/games', { a: [a.id], b: [b.id], start_score: 501, legs_to_win: 1 })).data.id;
  const url = `/api/games/${id}/visits`;

  // Doppelt gesendete Aufnahme (Antwort ging verloren) wird nur einmal gezählt
  let r = await api('POST', url, { score: 100, client_id: 'c1', base: 0 });
  const firstId = r.data.visits[0].id;
  r = await api('POST', url, { score: 100, client_id: 'c1', base: 0 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.visits.length, 1);

  // Veralteter Stand → Konflikt
  r = await api('POST', url, { score: 60, client_id: 'c2', base: 0 });
  assert.strictEqual(r.status, 409);
  r = await api('POST', url, { score: 60, client_id: 'c2', base: firstId });
  assert.strictEqual(r.status, 200);

  // Undo per Geräte-ID, Wiederholung ist harmlos
  r = await api('DELETE', `${url}/last?expect_client=c2`);
  assert.strictEqual(r.data.visits.length, 1);
  r = await api('DELETE', `${url}/last?expect_client=c2`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.visits.length, 1, 'zweites Undo löscht nichts weiter');

  // Undo einer Aufnahme, die nicht mehr die letzte ist → Konflikt
  await api('POST', url, { score: 45, client_id: 'c3' });
  r = await api('DELETE', `${url}/last?expect_client=c1`);
  assert.strictEqual(r.status, 409);

  // Geräte-IDs werden öffentlich nicht ausgeliefert
  const live = (await client(base)('GET', '/api/live')).data;
  assert.ok(!JSON.stringify(live).includes('c3'));
});

test('Scorer als App installierbar (Manifest und Symbole ohne Login)', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const res = await fetch(base + '/scorer.webmanifest');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /manifest\+json/);
  const m = await res.json();
  assert.strictEqual(m.start_url, '/scorer');
  assert.strictEqual(m.display, 'fullscreen');
  for (const size of ['192x192', '512x512']) {
    const icon = m.icons.find((i) => i.sizes === size);
    assert.ok(icon, `Symbol ${size} fehlt`);
    const r = await fetch(base + icon.src);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
  }
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'scorer.html'), 'utf8');
  assert.ok(html.includes('<link rel="manifest" href="/scorer.webmanifest">'), 'Scorer-Seite verweist auf das Manifest');
});

test('Fernseher: Link für Ligaspiele speichern (nur Admin), öffentlich lesbar', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const anon = client(base);
  const admin = client(base);
  assert.strictEqual((await anon('GET', '/tv')).status, 200, 'Fernseher-Startseite ohne Login');
  assert.deepStrictEqual((await anon('GET', '/api/public/tv')).data, { extern_on: false, extern_url: '', extern_label: 'Ligaspiel (3K Live)', public_url: '' }, 'Ligaspiel-Live standardmäßig aus');
  await admin('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' });
  assert.strictEqual((await anon('PUT', '/api/settings/tv', { extern_url: 'https://x.de' })).status, 401);
  assert.strictEqual((await admin('PUT', '/api/settings/tv', { extern_url: 'javascript:alert(1)' })).status, 400, 'nur http(s)-Links');
  const r = await admin('PUT', '/api/settings/tv', { extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual((await anon('GET', '/api/public/tv')).data, { extern_on: false, extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga', public_url: '' }, 'ohne Häkchen bleibt es aus');
  assert.strictEqual((await admin('PUT', '/api/settings/tv', { extern_on: true, extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga' })).data.extern_on, true);
  // Häkchen „Ligaspiel-Live anbieten“ aus: Link bleibt gespeichert, der Fernseher zeigt direkt das Turnier-Live
  assert.strictEqual((await admin('PUT', '/api/settings/tv', { extern_on: false, extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga' })).status, 200);
  assert.deepStrictEqual((await anon('GET', '/api/public/tv')).data, { extern_on: false, extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga', public_url: '' });
  assert.strictEqual((await admin('PUT', '/api/settings/tv', { extern_on: true, extern_url: 'https://live.3k-darts.com/mandant/123', extern_label: 'Liga' })).data.extern_on, true);
  // Internetadresse für die QR-Codes: nur Admin darf sie setzen, lesen darf jeder (Tablet)
  assert.strictEqual((await anon('PUT', '/api/settings/public', { public_url: 'https://x.de' })).status, 401);
  assert.strictEqual((await admin('PUT', '/api/settings/public', { public_url: 'dart.verein.de' })).status, 200);
  assert.strictEqual((await anon('GET', '/api/public/tv')).data.public_url, 'https://dart.verein.de');
});

test('Impressum und Datenschutz: erst mit Häkchen öffentlich, Vorschau nur für Admins', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const anon = client(base);
  const admin = client(base);
  await admin('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' });
  assert.strictEqual((await anon('GET', '/api/settings/legal')).status, 401);
  assert.strictEqual((await anon('PUT', '/api/settings/legal', { name: 'X' })).status, 401);
  const club = { name: 'DC Test', street: 'Testweg 1', city: '12345 Teststadt', board: 'Test Person' };
  assert.strictEqual((await admin('PUT', '/api/settings/legal', { ...club })).status, 200, 'Entwurf darf unvollständig sein');
  assert.deepStrictEqual((await anon('GET', '/api/public/legal')).data, { on: false });
  assert.strictEqual((await admin('GET', '/api/public/legal')).data.name, 'DC Test');
  const r = await admin('PUT', '/api/settings/legal', { ...club, on: true });
  assert.strictEqual(r.status, 400);
  assert.match(r.data.error, /fehlt noch: E-Mail/);
  assert.strictEqual((await admin('PUT', '/api/settings/legal', { imprint_url: 'javascript:alert(1)' })).status, 400);
  await admin('PUT', '/api/settings/legal', { ...club, email: 'test@example.org', on: true });
  const pub = (await anon('GET', '/api/public/legal')).data;
  assert.deepStrictEqual([pub.on, pub.name, pub.signup, pub.internet, pub.copy], [true, 'DC Test', false, false, false]);
});

test('Spiel starten am Tablet: sofort live, freies Spiel ohne Wurf verlassen = gelöscht, Aufräumen', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const api = client(base);
  await api('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' });
  const a = (await api('POST', '/api/players', { name: 'A' })).data;
  const b = (await api('POST', '/api/players', { name: 'B' })).data;
  const board = (await api('POST', '/api/boards', { name: 'Board 1' })).data;
  const newGame = async () => (await api('POST', '/api/games', { a: [a.id], b: [b.id], start_score: 501, legs_to_win: 2, board_id: board.id })).data.id;
  let id = await newGame();
  const liveIds = async () => (await client(base)('GET', '/api/live')).data.live.map((g) => g.id);

  assert.strictEqual((await api('GET', `/api/games/${id}`)).data.status, 'pending');
  assert.deepStrictEqual(await liveIds(), [], 'vor dem Start nicht live');

  // „Spiel starten“ → sofort live, ohne Wurf
  let r = await api('POST', `/api/games/${id}/open`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.status, 'live');
  assert.deepStrictEqual(await liveIds(), [id]);
  // Anwurf tauschen geht weiterhin bis zum ersten Wurf
  assert.strictEqual((await api('PUT', `/api/games/${id}/starter`, { starter: 1 })).status, 200);

  // Ohne Wurf zurück zur Liste → freies Spiel wird gelöscht (sonst sammeln sich offene Spiele am Board)
  r = await api('POST', `/api/games/${id}/close`);
  assert.strictEqual(r.data.deleted, true);
  assert.strictEqual((await api('GET', `/api/games/${id}`)).status, 404);
  assert.deepStrictEqual(await liveIds(), []);

  // Aufräumen in der Verwaltung: nur freie Spiele ohne Wurf
  const idle = await newGame();
  const thrown = await newGame();
  await api('POST', `/api/games/${thrown}/visits`, { score: 60 });
  r = await api('POST', '/api/games/cleanup-friendly');
  assert.strictEqual(r.data.deleted, 1);
  assert.strictEqual((await api('GET', `/api/games/${idle}`)).status, 404);
  assert.strictEqual((await api('GET', `/api/games/${thrown}`)).status, 200, 'angefangenes Spiel bleibt');
  await api('POST', `/api/games/${thrown}/abort`);
  id = await newGame();

  // Nach dem ersten Wurf bleibt es beim Verlassen live, auch wenn der Wurf zurückgenommen wird
  await api('POST', `/api/games/${id}/open`);
  await api('POST', `/api/games/${id}/visits`, { score: 60 });
  r = await api('POST', `/api/games/${id}/close`);
  assert.strictEqual(r.data.status, 'live');
  r = await api('DELETE', `/api/games/${id}/visits/last`);
  assert.strictEqual(r.data.status, 'live', 'Undo bis 501 → Spiel läuft weiter');

  // Board entfernen (Turnierleitung) → nicht mehr live
  r = await api('PUT', `/api/games/${id}/board`, { board_id: null, force: true });
  assert.strictEqual(r.data.status, 'pending');

  // Ohne Board lässt sich nichts starten
  r = await api('POST', `/api/games/${id}/open`);
  assert.strictEqual(r.status, 400);
});

test('Turnierseite: wiederverwendete Antworten sind nach jeder Änderung aktuell', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const admin = client(base);
  const anon = client(base);
  await admin('POST', '/api/auth/setup', { username: 'chef', password: 'geheim123' });
  const ids = [];
  for (const name of ['Anna', 'Ben']) ids.push((await admin('POST', '/api/players', { name })).data.id);
  const c = (await admin('POST', '/api/competitions', { name: 'T', format: 'roundrobin', legs_to_win: 1 })).data;
  assert.strictEqual((await anon('GET', `/api/public/competitions/${c.id}`)).status, 404, 'Entwurf nicht öffentlich');
  await admin('PUT', `/api/competitions/${c.id}/entrants`, { entrants: ids.map((p) => ({ player1_id: p })) });
  await admin('POST', `/api/competitions/${c.id}/start`, {});
  const load = async () => (await anon('GET', `/api/public/competitions/${c.id}`)).data.fixtures[0].games[0];
  const g = await load();
  assert.deepStrictEqual(await load(), g);
  await admin('POST', `/api/games/${g.id}/visits`, { score: 180 });
  assert.strictEqual((await load()).points1, 180);
  assert.strictEqual((await load()).highlights.length, 1);
  assert.strictEqual((await anon('GET', `/api/public/competitions/${c.id}/stats?phase=ko`)).data.length, 0);
  assert.strictEqual((await anon('GET', `/api/public/competitions/${c.id}/stats`)).data.find((x) => x.count180).darts, 3);
  await admin('DELETE', `/api/games/${g.id}/visits/last`);
  assert.strictEqual((await load()).points1, 0);
  assert.strictEqual((await anon('GET', `/api/public/games/${g.id}`)).data.highlights.length, 0);
});
