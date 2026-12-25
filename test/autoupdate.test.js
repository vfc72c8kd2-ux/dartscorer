'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFileSync, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { openDb } = require('../server/db');
const { createApp } = require('../server/app');

const SCRIPT = path.join(__dirname, '..', 'deploy', 'auto-update.sh');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** Nachgestellter Vereinsrechner: GitHub (origin), Programmordner (app), Datenordner (data). */
async function rechner() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-update-'));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const origin = path.join(tmp, 'origin.git');
  const dev = path.join(tmp, 'dev');
  const app = path.join(tmp, 'app');
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data);
  git(tmp, 'init', '--bare', '-q', origin);
  git(tmp, 'clone', '-q', origin, dev);
  // Version veröffentlichen: server/index.js = kleiner Server (Probelauf ruft /api/public/competitions ab)
  // tests: Ergebnisse der Läufe auf GitHub für diesen Stand (null = läuft noch)
  const runsFile = path.join(tmp, 'runs.json');
  const runs = [];
  const testsOf = (sha, ...conclusions) => {
    runs.splice(0, runs.length, ...runs.filter((x) => x.head_sha !== sha), ...conclusions.map((conclusion) => ({ head_sha: sha, conclusion })));
    fs.writeFileSync(runsFile, JSON.stringify({ workflow_runs: runs }));
  };
  const publish = (name, { broken = false, tests = ['success'] } = {}) => {
    fs.mkdirSync(path.join(dev, 'server'), { recursive: true });
    fs.writeFileSync(path.join(dev, 'server', 'index.js'), broken
      ? 'process.exit(1);\n'
      : `// ${name}\nconst fs = require('node:fs');\n`
        + 'if (!process.env.DM_PROBELAUF || !/probe\\.db$/.test(process.env.DB_FILE) || !fs.existsSync(process.env.DB_FILE)) process.exit(2);\n'
        + "require('node:http').createServer((q, r) => r.end('[]')).listen(Number(process.env.PORT), '127.0.0.1');\n");
    fs.mkdirSync(path.join(dev, 'deploy'), { recursive: true });
    for (const f of ['update.sh', 'getestet.sh']) fs.copyFileSync(path.join(__dirname, '..', 'deploy', f), path.join(dev, 'deploy', f));
    git(dev, 'add', '-A');
    git(dev, 'commit', '-q', '-m', name);
    git(dev, 'push', '-q', 'origin', 'HEAD:main');
    const sha = git(dev, 'rev-parse', 'HEAD');
    testsOf(sha, ...tests);
    return sha;
  };
  const v1 = publish('v1');
  git(tmp, 'clone', '-q', origin, app);
  // Datenbank des Vereins (der Probelauf bekommt eine Kopie)
  new DatabaseSync(path.join(data, 'dartscorer.db')).exec('CREATE TABLE t (x); INSERT INTO t VALUES (1);');
  const port = await freePort();
  const run = (extra = {}) => {
    const r = spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, APP_DIR: app, APP_USER: os.userInfo().username, DATA_DIR: data, AU_WAIT: '0', AU_PORT: String(port), AU_BACKUP: '/nicht/vorhanden', AU_RUNS_URL: `file://${runsFile}`, ...extra },
    });
    assert.strictEqual(r.status, 0, r.stderr);
    if (process.env.AU_DEBUG) console.error(r.stdout, r.stderr);
    return JSON.parse(fs.readFileSync(path.join(data, 'update-status.json'), 'utf8'));
  };
  const head = () => git(app, 'rev-parse', 'HEAD');
  return { tmp, git, app, data, publish, testsOf, runsFile, run, head, v1, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

test('Automatisches Update beim Hochfahren: neue Version, kaputte Version zurück, aus, offline, fest eingestellt', async (t) => {
  const r = await rechner();
  t.after(r.cleanup);
  const bad = path.join(r.data, 'update-uebersprungen');

  let st = r.run();
  assert.strictEqual(st.result, 'aktuell');
  assert.strictEqual(r.head(), r.v1);

  // Neue Version auf main → wird eingespielt (Probelauf mit Kopie der Datenbank auf dem Nebenport)
  const v2 = r.publish('v2');
  st = r.run();
  assert.strictEqual(st.result, 'aktualisiert', st.message);
  assert.strictEqual(r.head(), v2);
  assert.strictEqual(st.from, r.v1);
  assert.ok(!fs.readdirSync(r.data).some((f) => f.includes('probe')), 'Kopie der Datenbank wird wieder entfernt');

  // Version startet nicht → zurück auf die vorherige, beim nächsten Hochfahren übersprungen
  const v3 = r.publish('v3', { broken: true });
  st = r.run();
  assert.strictEqual(st.result, 'fehler');
  assert.match(st.message, /Probelauf nicht gestartet.*bisherige Version .* läuft weiter/);
  assert.strictEqual(r.head(), v2, 'kaputte Version wird zurückgenommen');
  assert.strictEqual(fs.readFileSync(bad, 'utf8').trim(), v3);
  st = r.run();
  assert.match(st.message, /beim letzten Versuch nicht gestartet/);
  assert.strictEqual(r.head(), v2);

  // Danach behobene Version → wird eingespielt
  const v4 = r.publish('v4');
  st = r.run();
  assert.strictEqual(st.result, 'aktualisiert');
  assert.strictEqual(r.head(), v4);
  assert.ok(!fs.existsSync(bad));

  // Ausgeschaltet → nichts passiert
  const v5 = r.publish('v5');
  fs.writeFileSync(path.join(r.data, 'auto-update-aus'), '');
  st = r.run();
  assert.strictEqual(st.result, 'aus');
  assert.strictEqual(r.head(), v4);
  fs.rmSync(path.join(r.data, 'auto-update-aus'));

  // Kein Internet → bisherige Version
  const url = r.git(r.app, 'remote', 'get-url', 'origin');
  r.git(r.app, 'remote', 'set-url', 'origin', path.join(r.tmp, 'gibt-es-nicht.git'));
  st = r.run();
  assert.strictEqual(st.result, 'offline');
  assert.strictEqual(r.head(), v4);
  r.git(r.app, 'remote', 'set-url', 'origin', url);

  // Ältere Version fest eingestellt (git checkout v1.0) → bleibt
  r.git(r.app, 'checkout', '-q', '--detach', r.v1);
  st = r.run();
  assert.strictEqual(st.result, 'fest');
  assert.strictEqual(r.head(), r.v1);
  r.git(r.app, 'checkout', '-q', 'main');

  // Jetzt wieder normal → v5
  st = r.run();
  assert.strictEqual(st.result, 'aktualisiert');
  assert.strictEqual(r.head(), v5);
});

test('Automatisches Update: nur Stände mit bestandenen Tests', async (t) => {
  const r = await rechner();
  t.after(r.cleanup);

  // Tests laufen noch bzw. es gibt noch keinen Lauf → bisherige Version
  const v2 = r.publish('v2', { tests: [] });
  let st = r.run();
  assert.strictEqual(st.result, 'wartet');
  r.testsOf(v2, null, null);
  st = r.run();
  assert.strictEqual(st.result, 'wartet');
  assert.match(st.message, /Tests sind noch nicht bestanden/);
  assert.strictEqual(r.head(), r.v1);

  // Ein Lauf rot (auch wenn ein anderer für denselben Stand grün ist) → nicht einspielen
  r.testsOf(v2, 'success', 'failure');
  assert.strictEqual(r.run().result, 'wartet');
  assert.strictEqual(r.head(), r.v1);

  // GitHub gibt keine Auskunft → nicht einspielen
  r.testsOf(v2, 'success');
  for (const url of ['file:///gibt/es/nicht.json', `file://${__filename}`]) {
    st = r.run({ AU_RUNS_URL: url });
    assert.strictEqual(st.result, 'fehler');
    assert.match(st.message, /GitHub hat nicht verraten/);
    assert.strictEqual(r.head(), r.v1);
  }

  // Neuester Stand rot, der davor grün → der davor
  const v3 = r.publish('v3', { tests: ['failure'] });
  st = r.run();
  assert.strictEqual(st.result, 'aktualisiert', st.message);
  assert.strictEqual(r.head(), v2);

  // Test wiederholt und bestanden (dev grün, main läuft noch: derselbe Stand) → einspielen
  r.testsOf(v3, 'success', null);
  assert.strictEqual(r.run().result, 'aktualisiert');
  assert.strictEqual(r.head(), v3);
});

test('Update von Hand: nur getestete Stände, --ungetestet für den Notfall', async (t) => {
  const r = await rechner();
  t.after(r.cleanup);
  // sudo, npm, systemctl und sleep nur nachgestellt
  const bin = path.join(r.tmp, 'bin');
  fs.mkdirSync(bin);
  for (const cmd of ['sudo', 'npm', 'systemctl', 'sleep']) fs.writeFileSync(path.join(bin, cmd), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const update = (args = [], env = {}) => spawnSync('bash', [path.join(r.app, 'deploy', 'update.sh'), ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, AU_RUNS_URL: `file://${r.runsFile}`, ...env },
  });

  const v2 = r.publish('v2', { tests: [null] });
  let res = update();
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(res.stdout, /noch nicht bestanden/);
  assert.strictEqual(r.head(), r.v1);

  r.testsOf(v2, 'success');
  res = update([], { AU_RUNS_URL: 'file:///gibt/es/nicht.json' });
  assert.strictEqual(res.status, 1);
  assert.strictEqual(r.head(), r.v1);
  res = update();
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(r.head(), v2);

  const v3 = r.publish('v3', { tests: ['failure'] });
  res = update(['--ungetestet']);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(r.head(), v3);
});

test('Automatisches Update: Anzeige und Ein/Aus in der Verwaltung', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-update-api-'));
  const unitFile = path.join(data, 'unit.service');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const { app, auth } = createApp(openDb(':memory:'), { updateOptions: { dataDir: data, unitFile } });
  auth.createUser({ username: 'admin', password: 'geheim123', role: 'admin' });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'X-DM': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
  assert.strictEqual((await call('GET', '/api/settings/update')).status, 401);
  await call('POST', '/api/auth/login', { username: 'admin', password: 'geheim123' });
  let st = (await call('GET', '/api/settings/update')).data;
  assert.strictEqual(st.installed, false);
  assert.strictEqual(st.enabled, true);
  assert.strictEqual(st.last, null);
  assert.ok(st.version, 'Version aus git');
  fs.writeFileSync(unitFile, '');
  fs.writeFileSync(path.join(data, 'update-status.json'), JSON.stringify({ at: '2026-12-03T18:00:00Z', result: 'aktuell', message: 'Neueste Version.' }));
  st = (await call('PUT', '/api/settings/update', { enabled: false })).data;
  assert.strictEqual(st.installed, true);
  assert.strictEqual(st.enabled, false);
  assert.ok(fs.existsSync(path.join(data, 'auto-update-aus')));
  assert.strictEqual(st.last.message, 'Neueste Version.');
  st = (await call('PUT', '/api/settings/update', { enabled: true })).data;
  assert.strictEqual(st.enabled, true);
  assert.ok(!fs.existsSync(path.join(data, 'auto-update-aus')));
});
