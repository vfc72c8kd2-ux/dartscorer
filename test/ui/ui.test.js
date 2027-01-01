'use strict';
/*
 * Bedienung im echten Browser: Tablet-Scorer, Verwaltung und öffentliche Seiten.
 * Aufruf: npm run test:ui. Braucht Playwright mit Chromium (keine Abhängigkeit des Programms; auf GitHub richtet
 * .github/workflows/tests.yml es ein). Fehlt Playwright, werden die Tests übersprungen.
 */
const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../../server/db');
const { createApp } = require('../../server/app');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* nicht installiert */ }
const skip = chromium ? false : 'Playwright ist nicht installiert';
const PASSWORD = 'geheim123';
let browser;
test.before(async () => { if (chromium) browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

/** Server mit eigener Datenbank und angemeldetem Tablet an Board 1. */
async function setup(t, { size = [1280, 800], clock = false } = {}) {
  const db = openDb(':memory:');
  let port = 0;
  const env = {};
  env.start = async () => {
    const created = createApp(db);
    if (!created.auth.userCount()) created.auth.createUser({ username: 'chef', password: PASSWORD, role: 'admin' });
    env.svc = created.svc;
    env.server = await new Promise((resolve) => { const s = created.app.listen(port, '127.0.0.1', () => resolve(s)); });
    port = env.server.address().port;
  };
  env.stop = () => new Promise((resolve) => { env.server.close(resolve); env.server.closeAllConnections(); });
  await env.start();
  const base = `http://127.0.0.1:${port}`;
  env.players = ['Anna', 'Ben', 'Cem', 'Dora'].map((name) => env.svc.savePlayer({ name }).id);
  env.board = env.svc.saveBoard({ name: 'Board 1' });
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: true });
  const errors = [];
  ctx.on('weberror', (e) => errors.push(e.error().message));
  t.after(async () => { await ctx.close(); await env.stop(); });
  await ctx.request.post(`${base}/api/auth/login`, { headers: { 'X-DM': '1' }, data: { username: 'chef', password: PASSWORD } });
  await ctx.addInitScript((b) => {
    if (location.protocol === 'about:') return;   // leere Seite vor dem ersten Laden
    localStorage.setItem('dm_board', JSON.stringify(b));
    localStorage.setItem('dm_fullscreen', 'off');
  }, { id: env.board.id, name: env.board.name });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  if (clock) await page.clock.install();
  return Object.assign(env, {
    base, ctx, page, errors,
    tablet: () => page.goto(`${base}/scorer`),
    key: (text) => page.locator('.s-input .key').filter({ hasText: new RegExp(`^${text}(halten: Check)?$`) }).tap(),
    /** wartet, bis beide Restzahlen stimmen */
    rests: (a, b) => page.waitForFunction(([x, y]) => [...document.querySelectorAll('.s-player .rest')].map((e) => e.textContent).join() === `${x},${y}`, [a, b]),
    menu: async (entry) => { await page.locator('.s-top button', { hasText: 'Menü' }).tap(); await page.locator('dialog[open] button', { hasText: entry }).tap(); },
    freeGame: (visits = [], extra = {}) => {
      const g = env.svc.createFriendly({ a: [env.players[0]], b: [env.players[1]], board_id: env.board.id, legs_to_win: 1, ...extra });
      env.svc.openGame(g.id);
      for (const score of visits) env.svc.addVisit(g.id, { score });
      return g.id;
    },
    tournament: () => {
      const c = env.svc.saveCompetition({ name: 'Turnier', format: 'roundrobin', legs_to_win: 1 });
      env.svc.setEntrants(c.id, env.players.map((p) => ({ player1_id: p })));
      env.svc.startCompetition(c.id, {});
      return c.id;
    },
  });
}

test('Tablet: Spiel starten, Anwurf tauschen, eintippen, Undo', { skip }, async (t) => {
  const e = await setup(t);
  e.tournament();
  await e.tablet();
  await e.page.locator('.nx-start').tap();
  await e.rests(501, 501);
  assert.strictEqual(e.svc.listGames({ status: 'live' }).length, 1, 'läuft ab „Spiel starten“');
  await e.page.locator('.s-starter-btn').tap();
  await e.page.waitForFunction(() => document.querySelectorAll('.s-player')[1].classList.contains('active'));
  await e.key(6); await e.key(0); await e.key('OK');
  await e.rests(501, 441);
  await e.key(26);                       // Schnelltaste
  await e.rests(475, 441);
  await e.key('Undo');
  await e.rests(501, 441);
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: Tasten bleiben nach dem ersten Wurf gleich, Meldungen verdecken keine Taste, 179 wird überschrieben', { skip }, async (t) => {
  const e = await setup(t, { size: [800, 480] });
  e.freeGame();
  await e.tablet();
  await e.page.locator('.s-starter-btn').waitFor();
  // in einem Schritt messen: nach jeder Eingabe werden die Tasten neu aufgebaut
  const seven = () => e.page.evaluate(() => {
    const r = [...document.querySelectorAll('.s-pad .key')].find((k) => k.textContent === '7').getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  });
  const before = await seven();
  await e.key(1); await e.key(7); await e.key(9); await e.key('OK');
  const toast = await e.page.locator('.toast', { hasText: '179' }).boundingBox();
  const input = await e.page.locator('.s-input').boundingBox();
  assert.ok(toast.y + toast.height <= input.y, 'Meldung liegt über den Tasten');
  await e.key(6); await e.key(0); await e.key('OK');
  await e.rests(441, 501);
  assert.deepStrictEqual(await seven(), before, 'Tasten verrutschen nicht');
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: Menü geht in beiden Eingabearten auf, auch nach dem Anwurf-Tausch', { skip }, async (t) => {
  const e = await setup(t);
  e.freeGame();
  await e.tablet();
  await e.page.locator('.s-starter-btn').tap();
  await e.menu('jeden Pfeil einzeln');
  await e.page.locator('.s-darts').waitFor();
  await e.key('Triple'); await e.key(20); await e.key(20); await e.key(1);
  await e.page.waitForFunction(() => /,420$|^420,/.test([...document.querySelectorAll('.s-player .rest')].map((x) => x.textContent).join()));
  await e.menu('ganze Aufnahme');
  await e.page.locator('.s-pad').waitFor();
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: ältere Aufnahme im laufenden Leg korrigieren', { skip }, async (t) => {
  const e = await setup(t);
  const id = e.freeGame([100, 26, 60, 45]);
  await e.tablet();
  await e.rests(341, 430);
  await e.menu('Aufnahme korrigieren');
  await e.page.locator('button.fix-row').first().tap();
  const pad = (n) => e.page.locator('.fix-pad .key').filter({ hasText: new RegExp(`^${n}$`) }).tap();
  await pad(1); await pad(4); await pad(0);
  assert.match(await e.page.locator('.fix-info').innerText(), /Neuer Rest: 301/);
  await pad('Speichern');
  await e.rests(301, 430);
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  assert.strictEqual(e.svc.getGame(id).state.players[0].remaining, 301);
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: ohne Verbindung weiterspielen, danach übertragen', { skip }, async (t) => {
  const e = await setup(t);
  const id = e.freeGame([100]);
  await e.tablet();
  await e.rests(401, 501);
  await e.page.route('**/api/games/**', (r) => r.abort());
  await e.key(60); await e.key(45);
  await e.rests(356, 441);
  assert.strictEqual(e.svc.getGame(id).visits.length, 1);
  await e.page.unroute('**/api/games/**');
  await e.page.evaluate(() => Outbox.retryNow());
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  assert.deepStrictEqual(e.svc.getGame(id).visits.map((v) => v.score), [100, 60, 45]);
  assert.deepStrictEqual(e.errors, []);
});

test('Verwaltung am Handy: Menü zum Aufklappen, Tabellen ohne seitliches Wischen', { skip }, async (t) => {
  const e = await setup(t, { size: [360, 740] });
  const id = e.tournament();
  e.svc.savePlayer({ name: 'Maximilian Oltmanns-Petersen', nickname: 'Max' });
  const { page } = e;
  await page.goto(`${e.base}/`);
  assert.strictEqual(await page.isVisible('#menu'), false);
  assert.ok(await page.evaluate(() => document.querySelector('.topbar').offsetHeight) <= 70);
  await page.tap('#menu-btn');
  await page.tap('#nav a[data-route=players]');
  await page.locator('h1', { hasText: 'Spieler' }).waitFor();
  assert.strictEqual(await page.isVisible('#menu'), false, 'Menü geht nach der Auswahl zu');
  await page.tap('#menu-btn');
  await page.touchscreen.tap(20, 730);
  assert.strictEqual(await page.isVisible('#menu'), false, 'Antippen daneben schließt das Menü');
  for (const [route, text] of [['', 'Übersicht'], ['players', 'Spieler'], ['teams', 'Mannschaften'], ['competitions', 'Turniere & Ligen'], [`competitions/${id}`, 'Turnier'], ['boards', 'Boards'], ['users', 'Benutzer']]) {
    await page.goto(`${e.base}/#/${route}`);
    await page.locator('h1', { hasText: text }).waitFor();
    const over = await page.evaluate(() => [...document.querySelectorAll('.table-wrap')].map((x) => x.scrollWidth - x.clientWidth).concat(document.documentElement.scrollWidth - innerWidth));
    assert.ok(over.every((x) => x <= 0), `${text}: ${over}`);
  }
  // „Löschen“ steht am Handy im Fenster „Bearbeiten“
  await page.goto(`${e.base}/#/players`);
  await page.locator('tr', { hasText: 'Maximilian' }).locator('button:visible').tap();
  page.once('dialog', (d) => d.accept());
  await page.locator('dialog[open] button', { hasText: 'Löschen' }).tap();
  await page.waitForFunction(() => !document.body.innerText.includes('Maximilian'));
  // breite Fenster (Turnier bearbeiten, Rückzug) müssen am Handy sichtbar bleiben
  await page.goto(`${e.base}/#/competitions/${id}`);
  for (const name of ['Bearbeiten', 'Rückzug']) {
    await page.locator('button', { hasText: name }).first().tap();
    await page.locator('dialog[open] h2').first().waitFor({ state: 'visible' });
    await page.locator('dialog[open] .dlg-x').tap();
  }
  // am Laptop bleibt die Kopfzeile wie bisher
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.strictEqual(await page.isVisible('#menu-btn'), false);
  assert.strictEqual(await page.isVisible('#nav a[data-route=users]'), true);
  assert.deepStrictEqual(e.errors, []);
});

test('Übersicht: Turnier mit Fortschritt, nächstes Spiel am freien Board, Spiel ohne Board zuordnen', { skip }, async (t) => {
  const e = await setup(t);
  const { page } = e;
  await page.goto(`${e.base}/`);
  await page.getByText('Gerade läuft kein Turnier.').waitFor();
  e.tournament();
  await page.goto(`${e.base}/#/players`);
  await page.goto(`${e.base}/#/`);
  await page.getByText('0 von 6 Spielen fertig, noch 6').waitFor();
  const next = e.svc.liveNext()[0];
  const card = page.locator('.board-card');
  assert.match(await card.innerText(), new RegExp(`frei[\\s\\S]*Nächstes Spiel[\\s\\S]*${next.names[0]}[\\s\\S]*gegen ${next.names[1]}`));
  // Spiel läuft ohne Board: Hinweis, Board direkt auswählen
  e.svc.addVisit(next.game_id, { score: 60 });
  await page.locator('.no-board').waitFor();
  await page.locator('.no-board select').focus();   // wie beim Antippen: Das Feld ist danach noch markiert
  await page.locator('.no-board select').selectOption({ label: 'Board 1' });
  await page.locator('.board-card.busy').waitFor();
  assert.match(await card.innerText(), /live[\s\S]*441[\s\S]*501/);
  await page.locator('.no-board').waitFor({ state: 'detached' });
  assert.strictEqual(e.svc.getGame(next.game_id).board_name, 'Board 1');
  assert.deepStrictEqual(e.errors, []);
});

test('Einstellungen zugeklappt mit Stand, Kopfzeile am Laptop in einer Reihe', { skip }, async (t) => {
  const e = await setup(t);
  const { page } = e;
  await page.goto(`${e.base}/#/settings`);
  const card = (name) => page.locator('.set-card', { hasText: name });
  const head = async (name) => (await card(name).locator('summary').first().innerText()).replace(/\s+/g, ' ');
  await card('Updates').getByText('Version').first().waitFor();
  assert.strictEqual(await page.locator('.set-card[open]').count(), 0);
  assert.match(await head('Von außen'), /aus.*nur im Vereinsheim/);
  await card('Von außen').locator('summary').first().click();
  await card('Von außen').locator('input').fill('dart.beispiel.de');
  await card('Von außen').locator('button', { hasText: 'Speichern' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Gespeichert'));
  assert.match(await head('Von außen'), /an.*dart\.beispiel\.de/);
  await card('Fernseher').locator('summary').first().click();
  await card('Fernseher').locator('input[type=checkbox]').check();
  await card('Fernseher').locator('input[type=url]').fill('https://beispiel.de/liga');
  await card('Fernseher').locator('button', { hasText: 'Speichern' }).click();
  await card('Fernseher').getByText('Auswahl zwischen').waitFor();
  assert.strictEqual(e.svc.tvSettings().extern_on, true);
  for (const width of [700, 1024, 1240, 1241, 1280, 1366, 1600, 1601, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.querySelector('.topbar').offsetHeight) <= 64, `Kopfzeile einzeilig bei ${width}`);
  }
  assert.deepStrictEqual(e.errors, []);
});

test('Impressum und Datenschutz: Vorschau mit fehlenden Angaben, danach Links auf Turnier- und Live-Seite', { skip }, async (t) => {
  const e = await setup(t);
  const { page } = e;
  await page.goto(`${e.base}/turnier#/impressum`);
  await page.getByText('Vereinsname fehlt noch').waitFor();
  assert.strictEqual(await page.locator('.legal-links').count(), 0);
  await page.goto(`${e.base}/#/settings`);
  const card = page.locator('.set-card', { hasText: 'Impressum und Datenschutz' });
  await card.locator('summary').first().click();
  const fill = (label, value) => card.getByLabel(label).fill(value);
  await fill('Vereinsname', 'DC Test');
  await fill('Straße und Hausnummer', 'Testweg 1');
  await fill('PLZ und Ort', '12345 Teststadt');
  await fill('Vertreten durch', 'Test Person');
  await card.getByLabel('Auf den öffentlichen Seiten anzeigen').check();
  await card.locator('button', { hasText: 'Speichern' }).click();
  await page.getByText('Zum Veröffentlichen fehlt noch: E-Mail').waitFor();
  await card.getByLabel('E-Mail').fill('test@example.org');
  await card.locator('button', { hasText: 'Speichern' }).click();
  await card.getByText('auf den öffentlichen Seiten verlinkt').waitFor();
  await page.goto(`${e.base}/live`);
  await page.locator('.legal-links a', { hasText: 'Datenschutz' }).click();
  await page.locator('.legal-text').getByText('Wer ist verantwortlich?').waitFor();
  await page.locator('.legal-text').getByText('Jugendliche unter 16').waitFor();
  assert.ok(!(await page.locator('.legal-text').innerText()).match(/fehlt noch|Cloudflare|Online-Anmeldung/));
  await page.goto(`${e.base}/live?tv`);
  await page.waitForTimeout(300);
  assert.strictEqual(await page.locator('.legal-links').count(), 0);
  assert.deepStrictEqual(e.errors, []);
});

test('Verwaltung: Teilnehmer ändern wirft inzwischen online Angemeldete nicht hinaus', { skip }, async (t) => {
  const e = await setup(t);
  const [anna, ben, cem, dora] = e.players;
  const c = e.svc.saveCompetition({ name: 'Training', format: 'roundrobin', legs_to_win: 1 });
  e.svc.setEntrants(c.id, [anna, ben].map((p) => ({ player1_id: p })));
  await e.page.goto(`${e.base}/#/competitions/${c.id}`);
  await e.page.locator('.seed-list li').nth(1).waitFor();
  // Während die Seite offen ist, trägt der Abgleich Cem und einen neuen Gast ein
  const gast = e.svc.savePlayer({ name: 'Gast Gerd' }).id;
  e.svc.setEntrants(c.id, [anna, ben, cem, gast].map((p) => ({ player1_id: p })));
  await e.page.locator('.seed-list li', { hasText: 'Ben' }).locator('button').click();
  // Danach zeigt die Seite den Stand des Servers, auch den neuen Gast
  await e.page.waitForFunction(() => [...document.querySelectorAll('.seed-list .seed-row > span:first-child')].map((x) => x.textContent).join() === 'Anna,Cem,Gast Gerd');
  await e.page.locator('.pick label', { hasText: 'Dora' }).click();
  await e.page.locator('.seed-list li', { hasText: 'Anna' }).locator('button').click();
  await e.page.waitForFunction(() => document.querySelectorAll('.seed-list li').length === 3);
  await e.page.waitForLoadState('networkidle');
  assert.deepStrictEqual(e.svc.getCompetition(c.id).entrants.map((x) => x.player1_id).sort(), [cem, gast, dora].sort());
  assert.deepStrictEqual(e.errors, []);
});

test('Live: verbindet sich nach einer Fehlermeldung und nach dem Entsperren von selbst neu', { skip }, async (t) => {
  const e = await setup(t);
  let fail = true;
  let requests = 0;
  // wie Cloudflare, wenn der Vereinsrechner kurz weg ist: Antwort 503 statt Netzfehler
  await e.page.route('**/api/live/stream', (r) => { requests++; return fail ? r.fulfill({ status: 503, json: { error: 'aus' } }) : r.continue(); });
  await e.page.goto(`${e.base}/live`);
  const badge = (text) => e.page.waitForFunction((x) => document.getElementById('conn').textContent === x, text);
  await badge('VERBINDE…');
  e.freeGame([60]);
  fail = false;
  await badge('live');
  await e.page.waitForFunction(() => document.body.innerText.includes('441'));
  // Handy gesperrt und nach einer Minute wieder entsperrt: Verbindung wird erneuert
  const before = requests;
  await e.page.evaluate(() => {
    const show = (hidden) => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
    show(true);
    const now = Date.now;
    Date.now = () => now() + 60000;
    show(false);
  });
  await e.page.waitForTimeout(500);
  assert.strictEqual(requests, before + 1);
  await badge('live');
  await e.page.waitForFunction(() => document.body.innerText.includes('441'));
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: WLAN-Aussetzer genau beim Start – das Board wird nachgemeldet', { skip }, async (t) => {
  const e = await setup(t);
  e.tournament();
  await e.tablet();
  const blocked = /\/api\/games\/\d+\/(board|open)$/;
  await e.page.route(blocked, (r) => r.abort());
  await e.page.locator('.nx-start').tap();
  await e.rests(501, 501);
  await e.key(60);
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  const live = () => e.svc.listGames({ status: 'live' })[0];
  assert.strictEqual(live().board_id, null);
  await e.page.unroute(blocked);
  await e.page.waitForFunction(() => localStorage.getItem('dm_starts_todo') === '{}');
  assert.strictEqual(live().board_name, 'Board 1');
  assert.strictEqual(e.svc.liveNext().length, 0, 'kein nächstes Spiel am belegten Board');
  await e.key(45);
  await e.rests(441, 456);
  // Turnierleitung nimmt das Board weg: Das Tablet mischt sich danach nicht mehr ein
  e.svc.setBoard(live().id, null, { force: true });
  await e.page.waitForTimeout(4500);
  assert.strictEqual(live().board_id, null);
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: verspätete Server-Antwort verwirft keine Aufnahme', { skip }, async (t) => {
  const e = await setup(t);
  const id = e.freeGame([100]);
  await e.tablet();
  await e.rests(401, 501);
  let release;
  const held = new Promise((r) => { release = r; });
  await e.page.route(`**/api/games/${id}`, async (r) => { const res = await r.fetch(); await held; await r.fulfill({ response: res }); });
  const late = e.page.evaluate(() => reloadGame());
  await e.key(60);
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  release();
  await late;
  await e.rests(401, 441);
  await e.key(45);
  await e.rests(356, 441);
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  assert.deepStrictEqual(e.svc.getGame(id).visits.map((v) => v.score), [100, 60, 45]);
});

test('Tablet: nach einem Verbindungsaussetzer steht das richtige nächste Spiel da', { skip }, async (t) => {
  const e = await setup(t);
  e.tournament();
  await e.tablet();
  const before = await e.page.locator('.nx-names').innerText();
  const next = e.svc.listBoards()[0].next_game_id;
  await e.stop();
  e.svc.setResult(next, { legs1: 1, legs2: 0 });   // Turnierleitung trägt ein, das Tablet bekommt nichts mit
  await new Promise((r) => { setImmediate(r); });
  await e.start();
  await e.page.waitForFunction((x) => { const n = document.querySelector('.nx-names'); return n && n.innerText !== x; }, before, { timeout: 15000 });
  const want = e.svc.liveNext()[0].names;
  assert.strictEqual((await e.page.locator('.nx-names').innerText()).replace(/\s*gegen\s*/, ' gegen '), want.join(' gegen '));
  assert.deepStrictEqual(e.errors, []);
});

test('Tablets: 6 Spieler auf 3 Boards – nie dieselbe Begegnung oder ein beschäftigter Spieler an zwei Boards', { skip }, async (t) => {
  const e = await setup(t);
  const boards = [e.board, e.svc.saveBoard({ name: 'Board 2' }), e.svc.saveBoard({ name: 'Board 3' })];
  e.players.push(...['Emil', 'Fritz'].map((name) => e.svc.savePlayer({ name }).id));
  e.tournament();
  const pages = [];
  for (const b of boards) {
    const p = await e.ctx.newPage();
    await p.addInitScript((x) => { if (location.protocol !== 'about:') localStorage.setItem('dm_board', JSON.stringify(x)); }, { id: b.id, name: b.name });
    pages.push(p);
  }
  /** Was zeigen die drei Tablets? Namenspaar oder null (Board wartet) */
  const shown = async () => {
    const out = [];
    for (const p of pages) {
      await p.goto(`${e.base}/scorer`);
      await p.locator('.nx-name, .next-empty, .s-player').first().waitFor();
      out.push(await p.locator('.nx-name').allTextContents());
    }
    return out;
  };
  const start = () => { for (const n of e.svc.liveNext()) { e.svc.setBoard(n.game_id, n.board_id); e.svc.openGame(n.game_id); } };
  const finish = (boardId) => {
    const g = e.svc.listGames({ status: 'live' }).find((x) => x.board_id === boardId);
    e.svc.setResult(g.id, { legs1: 1, legs2: 0 });
  };
  start();
  finish(boards[0].id); finish(boards[1].id);   // zwei Spiele sind durch, das dritte läuft noch
  let names = await shown();
  assert.deepStrictEqual(names.map((n) => n.length), [2, 2, 0], 'zwei neue Spiele stehen da');
  // Jetzt ist auch das dritte durch, die neuen sind noch nicht gestartet: andere Auswahl, alle drei Boards spielen
  finish(boards[2].id);
  names = await shown();
  assert.strictEqual(new Set(names.flat()).size, 6, `alle sechs spielen, jeder an einem Board: ${JSON.stringify(names)}`);
  // Nächste Runde: Diesmal laufen die beiden neuen Spiele schon, wenn das dritte endet – Board 3 wartet
  start();
  finish(boards[0].id); finish(boards[1].id);
  start();
  finish(boards[2].id);
  await pages[2].locator('.next-empty', { hasText: 'von selbst' }).waitFor();
  assert.strictEqual(await pages[2].locator('.nx-start').count(), 0);
  // Ein Spiel ist vorbei, Board 1 mit einem freien Spiel zweier Gäste belegt: Board 3 bekommt ohne Zutun sein nächstes Spiel
  finish(boards[0].id);
  const guests = ['Gast 1', 'Gast 2'].map((name) => e.svc.savePlayer({ name }).id);
  e.svc.openGame(e.svc.createFriendly({ a: [guests[0]], b: [guests[1]], board_id: boards[0].id }).id);
  await pages[2].locator('.nx-start').waitFor();
  assert.deepStrictEqual(e.errors, []);
});

test('Tablets: Start mit beschäftigtem Spieler wird abgelehnt, angezeigtes Spiel bleibt an seinem Board', { skip }, async (t) => {
  const e = await setup(t);
  const b2 = e.svc.saveBoard({ name: 'Board 2' });
  e.tournament();
  await e.tablet();
  await e.page.locator('.nx-start').waitFor();
  const p2 = await e.ctx.newPage();
  await p2.addInitScript((x) => { if (location.protocol !== 'about:') localStorage.setItem('dm_board', JSON.stringify(x)); }, { id: b2.id, name: b2.name });
  await p2.goto(`${e.base}/scorer`);
  await p2.locator('.nx-start').waitFor();
  // Tablet 1 zeigt noch einen alten Stand (Verbindung weg), sein Spiel steht inzwischen an Board 2: Start holt es dort nicht weg
  const old = await e.page.locator('.nx-name').allTextContents();
  await e.page.evaluate(() => { softRenderList = () => {}; });
  e.svc.setBoard(e.svc.listGames({ status: 'pending' }).find((x) => x.names.join() === old.join()).id, b2.id, { force: true });
  await p2.waitForFunction((n) => [...document.querySelectorAll('.nx-name')].map((x) => x.textContent).join() === n, old.join());
  await e.page.locator('.nx-start').tap();
  await e.page.getByText('steht schon an Board 2').waitFor();
  await e.page.waitForFunction((n) => { const now = [...document.querySelectorAll('.nx-name')].map((x) => x.textContent); return now.length === 2 && !now.some((x) => n.includes(x)); }, old);
  assert.deepStrictEqual(await p2.locator('.nx-name').allTextContents(), old, 'Board 2 bleibt stehen');
  assert.strictEqual(e.svc.listGames({ status: 'live' }).length, 0);
  // In der Liste bewusst einen Spieler wählen, der an Board 2 steht: erst nach Rückfrage, danach sucht Board 2 neu
  const g = e.svc.listGames({ status: 'pending' }).find((x) => !x.board_id && x.names.filter((n) => old.includes(n)).length === 1);
  let asked = 0;
  let answer = false;
  e.page.on('dialog', (d) => { asked++; assert.match(d.message(), /steht schon an Board 2/); return answer ? d.accept() : d.dismiss(); });
  await e.page.locator('.next-other').tap();
  const tile = e.page.locator('button.tile', { hasText: `${g.names[0]}  vs  ${g.names[1]}` }).first();
  await tile.tap();
  await e.page.waitForTimeout(300);
  assert.strictEqual(asked, 1);
  assert.strictEqual(e.svc.listGames({ status: 'live' }).length, 0, 'abgelehnt: nichts gestartet');
  answer = true;
  await tile.tap();
  await e.page.locator('.s-player').first().waitFor();
  await p2.waitForFunction((busy) => {
    const now = [...document.querySelectorAll('.nx-name')].map((x) => x.textContent);
    return now.length === 2 && !now.some((n) => busy.includes(n));
  }, g.names);
  // „Andere Partie wählen“ mit einem beschäftigten Spieler: Hinweis, Spiel startet nicht und bleibt frei
  await p2.locator('.next-other').tap();
  await p2.locator('button.tile', { hasText: 'Spieler noch auf Board 1' }).first().tap();
  await p2.getByText('spielt noch auf Board 1').waitFor();
  await p2.locator('.nx-start').waitFor();
  assert.strictEqual(e.svc.listGames({ status: 'live' }).length, 1);
  assert.deepStrictEqual(e.svc.listGames({ status: 'pending', board: b2.id }).map((x) => x.names), [old], 'nur das vorher zugewiesene Spiel');
  assert.deepStrictEqual(e.errors, []);
});

test('Tablet: Spielende mit Revanche und automatischem Weiter', { skip }, async (t) => {
  const e = await setup(t, { clock: true });
  e.freeGame([180, 26, 81, 45], { start_score: 301 });
  await e.tablet();
  await e.rests(40, 230);
  await e.key(4); await e.key(0); await e.key('OK');
  await e.page.locator('.choice button').first().tap();   // mit einem Dart
  await e.page.locator('.s-finished').waitFor();
  await e.page.waitForFunction(() => Outbox.pendingCount() === 0);
  await e.page.locator('.s-finished button', { hasText: 'Revanche' }).tap();
  await e.rests(301, 301);
  assert.match(await e.page.locator('.s-starter-text').innerText(), /Ben/, 'Anwurf wechselt');
  // zweites Spiel von der Turnierleitung aus beenden, dann nichts antippen
  const g = e.svc.listGames({ status: 'live' })[0];
  for (const score of [180, 26, 81, 45]) e.svc.addVisit(g.id, { score });
  e.svc.addVisit(g.id, { score: 40, darts: 1 });
  await e.page.clock.runFor(1000);
  await e.page.locator('#auto-next', { hasText: 'Weiter in' }).waitFor();
  await e.page.clock.runFor(31000);
  await e.page.waitForFunction(() => location.hash === '');
  assert.deepStrictEqual(e.errors, []);
});

for (const size of [[1280, 800], [800, 1280], [800, 480], [390, 800]]) {
  test(`Tablet: alles sichtbar bei ${size.join(' x ')}`, { skip }, async (t) => {
    const e = await setup(t, { size });
    e.freeGame();
    await e.tablet();
    await e.rests(501, 501);
    for (const mode of ['ganze Aufnahme', 'Pfeil für Pfeil']) {
      if (mode !== 'ganze Aufnahme') { await e.menu('jeden Pfeil einzeln'); await e.page.locator('.s-darts').waitFor(); }
      const cut = await e.page.evaluate(() => [...document.querySelectorAll('.key, .s-top button')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width < 20 || r.height < 20 || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
      }).map((b) => b.textContent));
      assert.deepStrictEqual(cut, [], `${mode}: abgeschnittene Tasten`);
    }
  });
}

test('Verwaltung und öffentliche Seiten laden ohne Fehler', { skip }, async (t) => {
  const e = await setup(t);
  const c = e.tournament();
  e.svc.setBoard(e.svc.listGames({ status: 'pending' })[0].id, e.board.id);
  for (const [path, title] of [['', 'Übersicht'], ['players', 'Spieler'], ['teams', 'Mannschaften'], ['competitions', 'Turniere & Ligen'],
    [`competitions/${c}`, 'Turnier'], ['boards', 'Boards'], ['users', 'Benutzer'], ['settings', 'Einstellungen']]) {
    await e.page.goto(`${e.base}/#/${path}`);
    await e.page.locator('#app h1', { hasText: title }).first().waitFor();
    const heads = await e.page.locator('#app h2').allInnerTexts();
    if (path === 'boards') assert.deepStrictEqual(heads, ['Spielaufruf']);
    if (path === 'settings') assert.deepStrictEqual(heads, ['Fernseher', 'Von außen erreichbar', 'Kopie bei Cloudflare', 'Online-Anmeldung zum Training', 'Turniere von zuhause', 'Impressum und Datenschutz', 'Updates']);
  }
  for (const [url, sel] of [['/live', '#app h1'], ['/tv', 'iframe'], ['/turnier', '.tn-item'],
    ...['spiele', 'tabelle', 'statistik', 'rekorde'].map((x) => [`/turnier#/c/${c}/${x}`, '.tn-body'])]) {
    await e.page.goto(e.base + url);
    await e.page.locator(sel).first().waitFor();
  }
  assert.deepStrictEqual(e.errors, []);
});

test('Turnierseite: K.-o.-Spiele in der Liste, laufende zuerst, Endstand, lange Namen am Handy', { skip }, async (t) => {
  const e = await setup(t, { size: [390, 844] });
  const { page, svc } = e;
  svc.savePlayer({ name: 'Maximiliane Müller-Lüdenscheidt' }, e.players[0]);
  const c = svc.saveCompetition({ name: 'Pokal', format: 'ko', legs_to_win: 1, ko_legs_to_win: 1, start_score: 301 }).id;
  svc.setEntrants(c, e.players.map((p) => ({ player1_id: p })));
  svc.startCompetition(c, {});
  const second = svc.listGames({ status: 'pending' })[1];
  svc.setBoard(second.id, e.board.id);
  svc.openGame(second.id);
  await page.goto(`${e.base}/turnier#/c/${c}`);
  await page.locator('.tg').first().waitFor();
  assert.deepStrictEqual(await page.locator('.tg-sec h2').allInnerTexts(), ['Läuft gerade', 'Halbfinale']);
  assert.strictEqual(await page.locator('.tg').count(), 2, 'Finale erst, wenn beide Gegner feststehen');
  assert.match(await page.locator('.tg.live .tg-top').innerText(), /Board 1/, 'laufendes Spiel nennt sein Board');
  assert.ok(await page.locator('.tg-n').evaluateAll((l) => l.every((x) => x.scrollWidth <= x.clientWidth + 1 && getComputedStyle(x).textOverflow !== 'ellipsis' || x.clientWidth === 0)), 'Namen stehen ganz da');
  assert.ok(await page.locator('.tn-mast .tn-tabs').isVisible(), 'Reiter im Kopfband');
  await page.goto(`${e.base}/turnier#/`);
  await page.locator('.tn-mast .tn-now', { hasText: '0 von 3 Spielen beendet' }).waitFor();
  await page.goto(`${e.base}/turnier#/c/${c}`);
  for (let g; (g = svc.listGames({ status: 'pending,live' })[0]);) svc.setResult(g.id, { legs1: 1, legs2: 0 });
  await page.reload();
  await page.locator('.pod-1').waitFor();
  assert.strictEqual(await page.locator('.pod li').count(), 3);
  assert.deepStrictEqual(await page.locator('.tg-sec h2').allInnerTexts(), ['Finale', 'Halbfinale']);
  await page.goto(`${e.base}/turnier#/`);
  await page.locator('.tn-winner', { hasText: 'Sieger:' }).waitFor();
  // Tabelle: trotz langem Namen ist der Average ohne Wischen zu sehen
  const rr = e.tournament();
  await page.goto(`${e.base}/turnier#/c/${rr}/tabelle`);
  await page.locator('.st-name').first().waitFor();
  assert.ok(await page.locator('.table-wrap').evaluate((w) => w.scrollWidth <= w.clientWidth + 1), 'Tabelle passt aufs Handy');
  assert.deepStrictEqual(e.errors, []);
});

test('Abgeschlossene Turniere: nur die letzten 3, ältere zum Aufklappen (Turnierseite und Verwaltung)', { skip }, async (t) => {
  const e = await setup(t, { size: [390, 844] });
  const { page, svc } = e;
  const add = (name) => {
    const id = svc.saveCompetition({ name, format: 'roundrobin', legs_to_win: 1 }).id;
    svc.setEntrants(id, e.players.slice(0, 2).map((p) => ({ player1_id: p })));
    svc.startCompetition(id, {});
    return id;
  };
  const finish = (id) => { for (const g of svc.listGames({ status: 'pending' }).filter((x) => x.competition_id === id)) svc.setResult(g.id, { legs1: 1, legs2: 0 }); };
  const league = add('Lange Liga');   // zuerst angelegt, zuletzt beendet
  for (const n of [1, 2, 3]) finish(add(`Training ${n}`));
  const links = (sel) => page.locator(`${sel}:visible`).allInnerTexts();
  await page.goto(`${e.base}/turnier`);
  await page.locator('.tn-item').first().waitFor();
  assert.strictEqual(await page.locator('.older').count(), 0, 'bis 3 abgeschlossene nichts zum Aufklappen');
  await new Promise((r) => { setTimeout(r, 1100); });   // Zeiten sind sekundengenau
  finish(league);
  add('Läuft noch');
  for (const [url, sel] of [['/turnier', '.tn-item strong'], ['/#/competitions', '#app td a strong']]) {
    await page.goto(e.base + url);
    await page.locator('.older').waitFor();
    assert.deepStrictEqual(await links(sel), ['Läuft noch', 'Lange Liga', 'Training 3', 'Training 2']);
    assert.strictEqual(await page.locator('.older summary').innerText(), 'Ältere (1)');
    await page.locator('.older summary').tap();
    assert.strictEqual((await links(sel)).at(-1), 'Training 1');
    // ansehen und zurück: bleibt aufgeklappt
    await page.locator(sel, { hasText: 'Training 1' }).tap();
    await page.locator('#app h1', { hasText: 'Training 1' }).waitFor();
    await page.goBack();
    await page.locator('.older').waitFor();
    assert.strictEqual((await links(sel)).at(-1), 'Training 1');
  }
  assert.deepStrictEqual(e.errors, []);
});

test('Turnierseite: „Wann bin ich dran?“ und Spielerseite', { skip }, async (t) => {
  const e = await setup(t, { size: [390, 844] });
  const { page, svc } = e;
  const c = e.tournament();
  const next = svc.liveNext()[0];
  const g = svc.getGame(next.game_id);
  const me = g.sides[0][0];
  const text = (x) => page.locator('.me', { hasText: x }).waitFor();
  await page.goto(`${e.base}/turnier#/c/${c}`);
  await page.locator('.me select').selectOption({ label: me.name });
  await text('Du bist dran: Board 1');
  await text(`gegen ${g.sides[1][0].name}`);
  // Name bleibt gespeichert, neuer Stand kommt von selbst
  await page.reload();
  await text('Du bist dran: Board 1');
  svc.setBoard(g.id, e.board.id);
  svc.openGame(g.id);
  await text('Du spielst gerade an Board 1');
  if (g.marker_id) {
    await page.evaluate((id) => localStorage.setItem('dm_me', id), svc.getGame(g.id).marker_id);
    await page.reload();
    await text('Du schreibst gerade an Board 1');
  }
  await page.getByText('Anderer Name').tap();
  await page.locator('.me select').waitFor();
  // „Nicht anzeigen“ bleibt gespeichert, der Link unten holt den Kasten zurück
  await page.getByText('Nicht anzeigen').tap();
  await page.locator('.me-back').waitFor();
  await page.reload();
  await page.locator('.me-back').waitFor();
  assert.strictEqual(await page.locator('.me').count(), 0);
  await page.locator('.me-back').tap();
  await page.locator('.me select').waitFor();
  for (let i = 0; i < 40 && svc.getGame(g.id).status !== 'finished'; i++) {
    const st = svc.getGame(g.id).state;
    const rest = st.players[st.turn].remaining;
    svc.addVisit(g.id, { score: rest > 180 ? 100 : rest > 100 ? rest - 40 : rest === 40 ? 40 : Math.max(0, rest - 40) });
  }
  assert.strictEqual(svc.getGame(g.id).status, 'finished');
  await page.goto(`${e.base}/turnier#/spieler`);
  await page.locator('.pl-item', { hasText: me.name }).tap();
  await page.locator('h1', { hasText: me.name }).waitFor();
  assert.match(await page.locator('.pl-table').innerText(), new RegExp(g.sides[1][0].name));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'kein seitliches Wischen');
  // Jahresstatistik: von der Startseite erreichbar, sortierbar, Name führt zur Spielerseite
  await page.goto(`${e.base}/turnier#/`);
  await page.locator('.pl-link', { hasText: 'Jahresstatistik' }).tap();
  await page.locator('h1', { hasText: /^Jahresstatistik \d{4}$/ }).waitFor();
  await page.locator('.st-sort', { hasText: 'Abende' }).tap();
  await page.locator('.st-sort.on', { hasText: 'Abende' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nur die Tabelle wischt seitlich');
  await page.locator('.st-table .pl-name', { hasText: me.name }).tap();
  await page.locator('h1', { hasText: me.name }).waitFor();
  assert.deepStrictEqual(e.errors, []);
});

test('Turnierseite und Verwaltung: dunkel wie am Gerät eingestellt, Knopf schaltet um und bleibt gemerkt', { skip }, async (t) => {
  const e = await setup(t, { size: [390, 844] });
  const { page } = e;
  const mode = () => page.evaluate(() => document.documentElement.dataset.mode || 'light');
  const bright = () => page.evaluate(() => { // Helligkeit des Seitengrunds, wie der Browser ihn zeichnet
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = getComputedStyle(document.body).backgroundColor;
    c.fillRect(0, 0, 1, 1);
    return c.getImageData(0, 0, 1, 1).data[0];
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(`${e.base}/turnier`);
  assert.strictEqual(await mode(), 'light');
  assert.ok(await bright() > 200);
  // Gerät schaltet abends um: die offene Seite geht mit
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
  assert.ok(await bright() < 40);
  // Eigene Wahl geht vor und bleibt nach dem Neuladen
  await page.getByRole('button', { name: 'Helle Ansicht' }).tap();
  assert.strictEqual(await mode(), 'light');
  await page.reload();
  await page.getByRole('button', { name: 'Dunkle Ansicht' }).waitFor();
  assert.strictEqual(await mode(), 'light');
  // Dieselbe Wahl gilt in der Verwaltung und auf der Anmeldeseite, der Knopf ist dort ohne „Menü“ zu sehen
  await page.goto(`${e.base}/#/players`);
  await page.locator('#app h1').first().waitFor();
  assert.strictEqual(await mode(), 'light');
  await page.getByRole('button', { name: 'Dunkle Ansicht' }).tap();
  assert.ok(await bright() < 40);
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('dm_mode')), null, 'wieder wie am Gerät');
  await page.goto(`${e.base}/login?denied`);
  assert.strictEqual(await mode(), 'dark');
  // folgt dem Gerät wieder von selbst
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => !document.documentElement.dataset.mode);
  assert.deepStrictEqual(e.errors, []);
});

test('Anleitung: alle Bilder da, Adresse eingesetzt', { skip }, async (t) => {
  const e = await setup(t);
  await e.page.goto(`${e.base}/anleitung.html`);
  const missing = await e.page.evaluate(async () => {
    const out = [];
    for (const i of document.images) { i.loading = 'eager'; await i.decode().catch(() => out.push(i.src)); }
    return out;
  });
  assert.deepStrictEqual(missing, []);
  assert.strictEqual(await e.page.locator('.ip').first().textContent(), new URL(e.base).host);
  assert.deepStrictEqual(e.errors, []);
});

test('Vollbild: schon der erste Fingertipp schaltet um', { skip }, async (t) => {
  const s = await setup(t);
  await s.ctx.addInitScript(() => {
    localStorage.removeItem('dm_fullscreen');
    document.addEventListener('fullscreenchange', () => console.log(`Vollbild ${document.fullscreenElement ? 'an' : 'aus'}`));
  });
  s.freeGame([60]);
  // Vor dem Tipp nichts auf der Seite ausführen: Playwright gilt dabei selbst als Berührung und würde das Vollbild erlauben
  await s.tablet();
  await new Promise((r) => setTimeout(r, 800));
  const on = s.page.waitForEvent('console', (m) => m.text() === 'Vollbild an');
  await s.page.touchscreen.tap(640, 795);
  await on;
});

test('Vollbild im Menü ausschalten, auch wenn der Tipp gerade erst umschaltet', { skip }, async (t) => {
  const s = await setup(t);
  const id = s.freeGame([60]);
  await s.ctx.addInitScript(() => localStorage.removeItem('dm_fullscreen'));
  await s.page.goto(`${s.base}/scorer#game=${id}`);
  await s.menu('Vollbild ausschalten');
  await s.page.waitForTimeout(500);
  assert.strictEqual(await s.page.evaluate(() => !!document.fullscreenElement), false);
});

test('Anmeldeseite: für den Scorer als App installierbar, für die Verwaltung nicht', { skip }, async (t) => {
  const s = await setup(t);
  await s.ctx.clearCookies();
  await s.page.goto(`${s.base}/scorer`);
  await s.page.waitForURL(/login/);
  assert.strictEqual(await s.page.locator('link[rel=manifest]').getAttribute('href'), '/scorer.webmanifest');
  await s.page.goto(`${s.base}/login`);
  await s.page.locator('input[name=username]').waitFor();
  assert.strictEqual(await s.page.locator('link[rel=manifest]').count(), 0);
});

test('Tablet: freies Spiel mit 170 starten, Checkout 170 zeigt sich sofort', { skip }, async (t) => {
  const e = await setup(t);
  await e.tablet();
  const form = e.page.locator('form.card');
  await e.page.locator('button', { hasText: 'Freies Spiel' }).first().tap();
  await form.locator('[name=start_score]').selectOption('170');
  await form.locator('[name=a1]').selectOption({ label: 'Anna' });
  await form.locator('[name=b1]').selectOption({ label: 'Ben' });
  await form.locator('button.primary').tap();
  await e.rests(170, 170);
  await e.page.getByText(/T20\s*T20\s*Bull/).first().waitFor();
  assert.deepStrictEqual(e.errors, []);
});

test('Verwaltung: Spieler nach gespieltem Turnier löschen und wieder anlegen, Statistik ohne ihn', { skip }, async (t) => {
  const e = await setup(t);
  const { page } = e;
  const id = e.tournament();
  const games = () => e.svc.getCompetition(id).fixtures.flatMap((f) => f.games);
  await page.goto(`${e.base}/#/players`);
  const row = page.locator('tr', { hasText: 'Anna' });
  const remove = async () => {
    const asked = new Promise((resolve) => { page.once('dialog', (d) => { resolve(d.message()); d.accept(); }); });
    await row.locator('button', { hasText: 'Löschen' }).click();
    return asked;
  };
  assert.match(await remove(), /verschwindet überall, auch aus Statistiken/);
  await page.getByText('Anna ist noch in „Turnier“ dabei').waitFor();
  for (const g of games()) e.svc.setResult(g.id, { legs1: 1, legs2: 0 });
  await remove();
  await row.waitFor({ state: 'detached' });
  await page.goto(`${e.base}/#/competitions/${id}`);
  await page.locator('.toast').first().waitFor({ state: 'detached' });
  await page.locator('td', { hasText: 'Gelöschter Spieler' }).first().waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes('Anna'));
  for (const hash of ['spieler', 'jahr']) {
    await page.goto(`${e.base}/turnier#/${hash}`);
    await page.getByText('Ben').first().waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Anna|Gelöscht/);
  }
  await page.goto(`${e.base}/#/players`);
  await page.locator('button', { hasText: 'Spieler anlegen' }).click();
  await page.locator('dialog[open] input[name=name]').fill('Anna');
  await page.locator('dialog[open] button', { hasText: 'Speichern' }).click();
  await page.getByText('Anna war gelöscht und ist wieder da').waitFor();
  await row.waitFor();
  assert.deepStrictEqual(e.errors, []);
});

test('Verwaltung: Meldung liegt über dem Fenster, kein doppeltes Speichern, Nachfrage bei ungespeicherten Eingaben', { skip }, async (t) => {
  const e = await setup(t);
  e.svc.saveBoard({ name: 'Board 2' });
  const { page } = e;
  const open = async () => { await page.locator('button', { hasText: '+ Turnier' }).click(); await page.getByLabel('Name *').fill('Neu'); };
  const save = page.locator('dialog[open] button[type=submit]');
  await page.goto(`${e.base}/#/competitions`);
  await open();
  for (const x of await page.locator('dialog [data-board]').all()) await x.uncheck();
  await save.click();
  await page.locator('.toast', { hasText: 'mindestens ein Board' }).waitFor();
  assert.ok(await page.locator('.toast').evaluate((x) => x.matches(':popover-open')), 'Meldung liegt in der obersten Ebene, über dem Fenster');

  // Esc fragt nach: erst bleiben, dann verwerfen; ohne Eingaben keine Frage
  const answers = [false, true];
  let asked = 0;
  page.on('dialog', (d) => { assert.match(d.message(), /noch nicht gespeichert/); return answers[asked++] ? d.accept() : d.dismiss(); });
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('dialog[open]').isVisible());
  await page.locator('.dlg-x').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await page.locator('button', { hasText: '+ Liga' }).click();
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.strictEqual(asked, 2);

  // ohne Verbindung eine verständliche Meldung
  await page.route('**/api/competitions', (r) => r.abort());
  await open();
  await save.click();
  await page.locator('.toast', { hasText: 'Keine Verbindung' }).waitFor();
  await page.unroute('**/api/competitions');

  // langsames WLAN: zweimal getippt, einmal gespeichert
  await page.route('**/api/competitions', async (r) => { await new Promise((z) => setTimeout(z, 300)); await r.continue(); });
  await save.dblclick();
  await page.locator('h1', { hasText: 'Neu' }).waitFor();
  assert.strictEqual(e.svc.listCompetitions().length, 1);
  assert.strictEqual(await page.title(), 'Neu – Dart Manager');
  assert.deepStrictEqual(e.errors, []);
});

test('Turnierseite: Sortierung und Spiel in der Adresse, Bedienung mit der Tastatur', { skip }, async (t) => {
  const e = await setup(t);
  const { page } = e;
  const c = e.tournament();
  const [g, g2] = e.svc.listGames({ status: 'pending' });
  for (const score of [180, 60, 180, 60, 141]) e.svc.addVisit(g.id, { score });
  await page.goto(`${e.base}/turnier#/c/${c}/rekorde`);
  await page.locator('tr.clickable .row-btn').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('dialog[open] .gd').waitFor();
  const link = page.url();
  assert.match(link, new RegExp(`rekorde\\?spiel=${g.id}$`));
  await page.goBack();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.match(page.url(), /rekorde$/, '„Zurück“ schließt nur das Fenster');
  await page.locator('tr.clickable').first().click();
  await page.locator('dialog[open] .dlg-x').click();
  await page.waitForURL(/rekorde$/);

  // verschickter Link öffnet das Spiel, nach dem Schließen steht die Turnierseite da
  await page.goto('about:blank');
  await page.goto(link);
  await page.locator('dialog[open] .gd').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForURL(/rekorde$/);
  assert.strictEqual(await page.title(), 'Turnier – Turniere & Statistiken');

  // Sortierung bleibt nach dem Neuladen, die Tastatur bleibt auf der Spalte
  await page.goto(`${e.base}/turnier#/c/${c}/statistik`);
  await page.locator('.st-sort', { hasText: 'Spiele' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.st-sort.on', { hasText: 'Spiele' }).waitFor();
  assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.fkey), 'games');
  await page.reload();
  await page.locator('.st-sort.on', { hasText: 'Spiele' }).waitFor();

  // ein neuer Wurf nimmt der Tastatur nicht die Stelle
  await page.goto(`${e.base}/turnier#/c/${c}`);
  await page.locator('.tn-tabs a', { hasText: 'Tabelle' }).focus();
  e.svc.addVisit(g2.id, { score: 60 });
  await page.locator('.tg.live').waitFor();
  assert.strictEqual(await page.evaluate(() => document.activeElement.textContent), 'Tabelle');
  await page.route('**/api/public/**', (r) => r.abort());
  await page.goto(`${e.base}/turnier#/spieler`);
  await page.getByText('Keine Verbindung').waitFor();
  assert.deepStrictEqual(e.errors, []);
});
