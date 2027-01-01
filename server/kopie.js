'use strict';
/*
 * Kopie der Statistiken bei Cloudflare: Ist der Vereinsrechner aus, liefert Cloudflare die letzte Kopie
 * von /turnier (Tabellen, Ergebnisse, Statistiken) aus. Live gibt es nur bei laufendem Rechner.
 *
 * Einrichten (Verwaltung → Einstellungen → „Kopie bei Cloudflare“) mit einem API-Schlüssel (Vorlage „Edit Cloudflare
 * Workers“). Der Rechner sucht die Domain der Internetadresse, legt einen Speicher (KV) und den Worker
 * deploy/cloudflare-kopie.mjs an und hängt ihn an die Internetadresse. Danach lädt er die Kopie automatisch hoch:
 * eine Minute nach Änderungen, höchstens alle 5 Minuten, und beim Start.
 * Jede Seite liegt als eigener Eintrag im Speicher („a:“ Daten, „f:“ Dateien, „meta“ Zeitpunkt), damit der Worker
 * je Anfrage nur wenig liest (kostenlose Stufe: 10 ms Rechenzeit je Anfrage). Hochgeladen werden nur geänderte
 * Einträge (kostenlose Stufe: 1000 Schreibvorgänge am Tag).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { preparer } = require('./db');

const PUBLIC = path.join(__dirname, '..', 'public');
const WORKER_FILE = path.join(__dirname, '..', 'deploy', 'cloudflare-kopie.mjs');
const NAME = 'dartscorer-kopie';
const API = 'https://api.cloudflare.com/client/v4';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

function userError(msg) { const e = new Error(msg); e.status = 400; return e; }

function createKopie({ db, svc, events, fetchImpl = (...a) => fetch(...a), apiBase = API, delays = {} }) {
  const wait = { change: 60000, minGap: 300000, retry: 300000, start: 20000, poll: 120000, ...delays };
  const q = preparer(db);
  const get = (k) => (q('SELECT value FROM settings WHERE key=?').get(k) || {}).value || '';
  const set = (k, v) => q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v ?? '');
  const configured = () => !!(get('kopie_token') && get('kopie_kv') && get('kopie_account'));

  // ---------- Cloudflare-Schnittstelle ----------
  async function cf(method, url, { token = get('kopie_token'), body, form } = {}) {
    let res;
    try {
      res = await fetchImpl(apiBase + url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: form || (body ? JSON.stringify(body) : undefined),
      });
    } catch {
      throw userError('Cloudflare ist nicht erreichbar – hat der Vereinsrechner Internet?');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const msg = (data.errors || []).map((e) => e.message).join(', ') || `Fehler ${res.status}`;
      if (res.status === 401 || res.status === 403) throw userError(`Cloudflare lehnt den Schlüssel ab (${msg}). Bitte Schlüssel und Berechtigungen prüfen.`);
      throw userError(`Cloudflare meldet: ${msg}`);
    }
    return data.result;
  }

  // ---------- Kopie zusammenstellen ----------
  function staticFiles() {
    const files = {};
    const add = (urlPath, file) => {
      const type = TYPES[path.extname(file)];
      if (!type || !fs.existsSync(file)) return;
      files[urlPath] = { t: type, b: fs.readFileSync(file).toString('base64') };
    };
    add('/turnier', path.join(PUBLIC, 'turnier.html'));
    add('/turnier.html', path.join(PUBLIC, 'turnier.html'));
    for (const dir of ['css', 'fonts', 'icons']) {
      for (const f of fs.readdirSync(path.join(PUBLIC, dir))) add(`/${dir}/${f}`, path.join(PUBLIC, dir, f));
    }
    for (const f of ['mode.js', 'common.js', 'turnier.js']) add(`/js/${f}`, path.join(PUBLIC, 'js', f));
    return files;
  }

  /** Alle Daten, die /turnier abfragt (gleiche Pfade wie die öffentliche Schnittstelle). */
  function buildApi() {
    const api = {};
    const put = (p, fn) => { try { api[p] = JSON.stringify(fn()); } catch { /* fehlt dann in der Kopie */ } };
    const comps = svc.publicCompetitions();
    api['/api/public/competitions'] = JSON.stringify(comps);
    put('/api/public/tv', () => svc.tvSettings());
    put('/api/public/legal', () => svc.publicLegal());
    // Spielerseiten nur aus beendeten Turnieren und Ligabegegnungen (sonst zu viele Schreibvorgänge an einem Abend)
    const players = svc.publicPlayers({ doneOnly: true });
    api['/api/public/players'] = JSON.stringify(players);
    for (const p of players) put(`/api/public/players/${p.player_id}`, () => svc.playerProfile(p.player_id, { doneOnly: true }));
    const years = svc.publicYears({ doneOnly: true });
    api['/api/public/years'] = JSON.stringify(years);
    for (const y of years) put(`/api/public/years/${y}`, () => svc.yearStats(y, { doneOnly: true }));
    for (const c of comps) {
      let full;
      try { full = svc.publicCompetition(c.id); } catch { continue; }
      api[`/api/public/competitions/${c.id}`] = JSON.stringify(full);
      put(`/api/public/competitions/${c.id}/records`, () => svc.records(c.id));
      for (const phase of ['alle', 'gruppe', 'ko']) put(`/api/public/competitions/${c.id}/stats?phase=${phase}`, () => svc.playerStats(c.id, phase));
      for (const f of full.fixtures || []) {
        for (const g of f.games || []) if (g.status === 'live' || g.status === 'finished') put(`/api/public/games/${g.id}`, () => svc.gameDetail(g.id));
      }
    }
    return api;
  }

  /** Alle Einträge der Kopie: key → { value, base64?, metadata? } */
  function build() {
    const entries = {};
    for (const [p, v] of Object.entries(buildApi())) entries[`a:${p}`] = { value: v };
    for (const [p, f] of Object.entries(staticFiles())) entries[`f:${p}`] = { value: f.b, base64: true, metadata: { t: f.t } };
    // Einstellungen der Online-Anmeldung für den Worker (nur wenn sie schon einmal eingerichtet wurde)
    if (get('anm_weekday') || get('anm_key')) entries['reg:meta'] = { value: JSON.stringify(signupMeta()) };
    return entries;
  }

  // ---------- Online-Anmeldung zum Training ----------
  // Die Anmeldeseite läuft im Worker bei Cloudflare (auch wenn der Pi aus ist). Der Pi lädt dafür „reg:meta“ hoch und
  // holt am Trainingstag die Zu-/Absagen ab: legt „Training TT.MM.JJJJ“ nach Vorlage an, neue Namen als Spieler, und
  // trägt Zusagen als Teilnehmer ein (Absagen wieder aus). Nach dem Start des Turniers ist der Tag „closed“.
  const berlinDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const weekdayOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
  const cleanName = (n) => String(n || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const nameKey = (n) => cleanName(n).toLocaleLowerCase('de');
  const signupOn = () => get('anm_on') === '1';

  // Turniere von zuhause anlegen (/anmeldung/anlegen, Nutzerwunsch 01.01.2027): geplante Turniere liegen bei Cloudflare als
  // „e:<id>“ (Metadaten { n Name, d Datum, h Uhrzeit, p Vorlage, x abgesagt, t }), die Anmeldungen dazu als „e:<id>:<Name>“.
  // Anlegen darf nur, wer den Schlüssel hat; im Speicher steht davon nur die Prüfsumme.
  const SLOT = /^e[a-z0-9]{8}$/;
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const kvBase = () => `/accounts/${get('kopie_account')}/storage/kv/namespaces/${get('kopie_kv')}`;
  const planUrl = () => `https://${get('kopie_host')}/anmeldung/anlegen`;

  function planSettings() {
    const key = get('anm_key');
    return { kopie: configured(), on: !!key, link: key && configured() ? `${planUrl()}#key=${key}` : null };
  }

  /** Neuen Schlüssel erzeugen (der alte gilt dann nicht mehr) bzw. das Anlegen von zuhause ausschalten. */
  async function setPlanKey({ on } = {}) {
    if (on && !configured()) throw userError('Zuerst die Kopie bei Cloudflare einrichten – die Seite läuft dort.');
    const before = get('anm_key');
    set('anm_key', on ? crypto.randomBytes(24).toString('base64url') : '');
    if (configured()) {
      try {
        if (running) await running.catch(() => {});   // läuft gerade ein Hochladen, kennt es den neuen Schlüssel noch nicht
        await upload();
      } catch (e) { set('anm_key', before); throw e; }
    }
    return planSettings();
  }

  /** Vorlagen zur Auswahl auf der Seite „Turnier anlegen“: die letzten Einzel-Turniere mit kurzer Beschreibung. */
  function planTemplates() {
    const label = { ko: 'K.-o.', roundrobin: 'Jeder gegen jeden', groups_ko: 'Gruppen und K.-o.' };
    const bo = (legs) => (Number(legs) === 0 ? 'Best of 2' : `Best of ${2 * legs - 1}`);
    const chosen = trainingTemplate();
    const all = svc.listCompetitions().filter((c) => c.kind === 'tournament' && c.mode === 'single');
    const list = [...all.filter((c) => chosen && c.id === chosen.id), ...all.filter((c) => !chosen || c.id !== chosen.id)].slice(0, 12);
    return list.map(({ id }) => {
      const c = svc.getCompetition(id);
      const legs = c.format === 'ko' ? bo(c.ko_legs_to_win) : c.format === 'roundrobin' ? bo(c.legs_to_win)
        : `Gruppen ${bo(c.legs_to_win)}, K.-o. ${bo(c.ko_legs_to_win)}`;
      return { id, name: c.name, info: `${label[c.format]}, ${c.start_score}, ${legs}` };
    });
  }

  /** Geplante Turniere aus den Einträgen „e:…“ (nur gültige, nach Datum). */
  function plannedFrom(keys) {
    return keys.filter((k) => /^e:e[a-z0-9]{8}$/.test(k.name) && k.metadata && !k.metadata.x)
      .map(({ name, metadata: m }) => ({ id: name.slice(2), name: cleanName(m.n).slice(0, 60), date: String(m.d || ''), time: String(m.h || ''), template: Number(m.p) || null }))
      .filter((e) => e.name && /^\d{4}-\d{2}-\d{2}$/.test(e.date))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  function signupSettings() {
    return {
      on: signupOn(), plan: !!get('anm_key'), weekday: get('anm_weekday') === '' ? 3 : Number(get('anm_weekday')),
      code: get('anm_code'), template: Number(get('anm_template')) || null,
      last_import: get('anm_last') || null, count: Number(get('anm_count')) || 0, error: get('anm_error') || null,
      url: get('kopie_host') ? `https://${get('kopie_host')}/anmeldung` : null, kopie: configured(),
    };
  }

  function signupMeta() {
    const st = signupSettings();
    const all = q(`SELECT key, value FROM settings WHERE key LIKE 'anm_comp_%'`).all()
      .map((r) => ({ slot: r.key.slice('anm_comp_'.length), comp: compOf(r.value) }));
    const closed = all.filter((r) => !SLOT.test(r.slot) && r.comp && r.comp.status !== 'draft').map((r) => r.slot).sort().slice(-10);
    // geplante Turniere: gestartet oder von der Turnierleitung gelöscht → keine Anmeldung mehr
    const legal = svc.publicLegal();
    const done = all.filter((r) => SLOT.test(r.slot) && (!r.comp || r.comp.status !== 'draft')).map((r) => r.slot);
    return {
      on: st.on, weekday: st.weekday, title: 'Training',
      codeHash: st.code ? sha(st.code.trim().toLowerCase()) : '',
      names: svc.listPlayers().map((p) => p.name).sort((a, b) => a.localeCompare(b, 'de')),
      closed,
      ...(legal.on ? { legal: { imprint: legal.imprint_url || '/turnier#/impressum' } } : {}),
      ...(get('anm_key') ? { keyHash: sha(get('anm_key')), templates: planTemplates(), done } : {}),
    };
  }
  const compOf = (id) => { try { return svc.getCompetition(Number(id)); } catch { return null; } };

  function saveSignup(data = {}) {
    const weekday = Number(data.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw userError('Bitte einen Wochentag wählen.');
    const code = String(data.code || '').trim();
    const on = !!data.on;
    if (on && !configured()) throw userError('Zuerst oben die Kopie bei Cloudflare einrichten – die Anmeldung läuft dort.');
    // Vereins-Code ist freiwillig (Nutzerwunsch); wenn, dann mindestens 3 Zeichen
    if (code && code.length < 3) throw userError('Der Vereins-Code braucht mindestens 3 Zeichen (oder leer lassen).');
    const template = data.template ? Number(data.template) : null;
    if (template) svc.getCompetition(template);
    set('anm_on', on ? '1' : '0');
    set('anm_weekday', String(weekday));
    set('anm_code', code);
    set('anm_template', template ? String(template) : '');
    if (configured()) schedule(0);
    return signupSettings();
  }

  /** Vorlage für das automatische Training: gewählte Vorlage, sonst das zuletzt angelegte Turnier. */
  function trainingTemplate() {
    const id = Number(get('anm_template'));
    if (id) { try { return svc.getCompetition(id); } catch { /* gelöscht */ } }
    const last = svc.listCompetitions().find((c) => c.kind === 'tournament' && c.mode === 'single');
    return last ? svc.getCompetition(last.id) : null;
  }

  function createTraining(day, { slot = day, name, template } = {}) {
    const t = (template && compOf(template)) || trainingTemplate() || {};
    const [y, m, d] = day.split('-');
    const keys = ['format', 'groups_count', 'qualifiers', 'consolation', 'third_place', 'start_score', 'legs_to_win', 'ko_legs_to_win',
      'ko_late_from', 'ko_late_legs', 'bull_after', 'double_out', 'boards', 'location'];
    const data = { name: name || `Training ${d}.${m}.${y}`, kind: 'tournament', mode: 'single', date: day };
    for (const k of keys) if (t[k] !== undefined && t[k] !== null) data[k] = t[k];
    const c = svc.saveCompetition(data);
    set(`anm_comp_${slot}`, String(c.id));
    return c;
  }

  /** Datum des Trainings, für das man sich gerade anmeldet (wie im Worker): heute, falls Trainingstag und noch nicht gestartet, sonst das nächste. */
  function signupDay(now = new Date()) {
    const today = berlinDay(now);
    const [y, m, d] = today.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    let plus = (signupSettings().weekday - day.getUTCDay() + 7) % 7;
    if (plus === 0 && signupMeta().closed.includes(today)) plus = 7;
    day.setUTCDate(day.getUTCDate() + plus);
    return day.toISOString().slice(0, 10);
  }

  // In der Verwaltung entfernte Einträge: Schlüssel → Zeitpunkt der entfernten Angabe. Die Liste bei Cloudflare ist evtl.
  // noch eine Weile alt; so kommt ein entfernter Name nicht zurück. Meldet er sich danach neu an (neuerer Zeitpunkt), zählt das.
  const removedSignups = () => { try { return JSON.parse(get('anm_removed') || '{}'); } catch { return {}; } };
  const isRemoved = (removed, key, m) => removed[key] && String(m.t || '') <= removed[key];

  const kvKeys = async (prefix) => (await cf('GET', `${kvBase()}/keys?prefix=${encodeURIComponent(prefix)}&limit=1000`)) || [];
  /** Anmeldungen zu einem Termin: Trainingstag („s:<Datum>:…“) oder geplantes Turnier („e:<id>:…“, keys = schon geholte Liste). */
  async function signupKeys(slot, keys) {
    const prefix = `${SLOT.test(slot) ? 'e' : 's'}:${slot}:`;
    const list = keys ? keys.filter((k) => k.name.startsWith(prefix)) : await kvKeys(prefix);
    const removed = removedSignups();
    return list.filter((k) => k.metadata && cleanName(k.metadata.n).length >= 2 && !isRemoved(removed, k.name, k.metadata));
  }

  // Stand des letzten Abgleichs (Einstellung „anm_sync“): done = Schlüssel → [Zeitpunkt, Zusage 1/0] der zuletzt
  // übernommenen Angabe, ids = Teilnehmer danach. Jede Zu-/Absage wird nur einmal übernommen, und was sich seitdem an den Teilnehmern
  // geändert hat, kommt von der Turnierleitung. So haben Änderungen von Hand Vorrang vor dem Abgleich.
  const syncKey = (slot) => (SLOT.test(slot) ? `anm_sync_${slot}` : 'anm_sync');
  function syncState(compId, slot) {
    try {
      const s = JSON.parse(get(syncKey(slot)));
      if (s.comp === compId) return s;
    } catch { /* noch kein Abgleich */ }
    return { comp: compId, done: {}, ids: null };
  }

  /** Liste der Zu-/Absagen für das nächste Training (Verwaltung). */
  async function signupList({ now = new Date() } = {}) {
    if (!configured()) throw userError('Die Kopie bei Cloudflare ist noch nicht eingerichtet.');
    const day = signupDay(now);
    // nur wer dabei ist (Ausgetragene sind uninteressant)
    const names = (keys) => keys.filter((k) => k.metadata.c)
      .map((k) => ({ key: k.name, name: cleanName(k.metadata.n), coming: true, at: k.metadata.t || null }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const list = signupOn() ? names(await signupKeys(day)) : [];
    const events = [];
    if (get('anm_key')) {
      const keys = await kvKeys('e:');
      const today = berlinDay(now);
      for (const e of plannedFrom(keys)) if (e.date >= today) events.push({ ...e, list: names(await signupKeys(e.id, keys)) });
    }
    return { date: day, training: signupOn(), list, events };
  }

  /** Eintrag entfernen: bei Cloudflare löschen und, solange das Training noch nicht gestartet ist, als Teilnehmer austragen. */
  async function removeSignup({ key } = {}) {
    if (!configured()) throw userError('Die Kopie bei Cloudflare ist noch nicht eingerichtet.');
    const m = /^(?:s:(\d{4}-\d{2}-\d{2})|e:(e[a-z0-9]{8})):./.exec(String(key || ''));
    if (!m) throw userError('Unbekannter Eintrag.');
    const slot = m[1] || m[2];
    const entry = (await signupKeys(slot)).find((k) => k.name === key);
    if (!entry) throw userError('Diesen Eintrag gibt es nicht mehr.');
    await cf('POST', `${kvBase()}/bulk/delete`, { body: [key] });
    // merken (Trainings nach 3 Wochen vergessen, geplante Turniere nach einem Jahr)
    const removed = removedSignups();
    const old = berlinDay(new Date(Date.now() - 21 * 864e5));
    const veryOld = berlinDay(new Date(Date.now() - 365 * 864e5));
    for (const k of Object.keys(removed)) if (k.startsWith('e:') ? removed[k] < veryOld : k.slice(2, 12) < old) delete removed[k];
    removed[key] = String(entry.metadata.t || new Date().toISOString());
    set('anm_removed', JSON.stringify(removed));
    // aus dem Training austragen (nur Entwurf; Spieler selbst bleibt angelegt)
    const compId = Number(get(`anm_comp_${slot}`));
    if (compId && entry.metadata.c) {
      try {
        const comp = svc.getCompetition(compId);
        const pid = (svc.listPlayers().find((p) => nameKey(p.name) === nameKey(entry.metadata.n)) || {}).id;
        if (comp.status === 'draft' && pid) {
          const ids = comp.entrants.map((e) => e.player1_id).filter((id) => id && id !== pid);
          if (ids.length !== comp.entrants.length) svc.setEntrants(comp.id, ids.map((id) => ({ player1_id: id })));
          // hier ist der Zeitpunkt bekannt (anm_removed): Eine neue Anmeldung danach soll sofort wieder zählen
          const sync = syncState(comp.id, slot);
          if (sync.ids) set(syncKey(slot), JSON.stringify({ ...sync, ids: sync.ids.filter((id) => id !== pid) }));
        }
      } catch { /* Training gelöscht */ }
    }
    return signupList();
  }

  /**
   * Zu-/Absagen für heute bei Cloudflare abholen und ins Training übernehmen (nur am Trainingstag).
   * Übernommen werden nur neue Angaben; Änderungen der Turnierleitung seit dem letzten Abgleich bleiben (siehe syncState).
   */
  async function importSignups({ now = new Date() } = {}) {
    if (!configured() || !signupOn()) return { ...signupSettings(), skipped: 'aus' };
    const day = berlinDay(now);
    if (weekdayOf(day) !== signupSettings().weekday) return { ...signupSettings(), skipped: 'kein Trainingstag' };
    await forgetOldSignups(day);
    return pull(day, () => signupKeys(day), () => createTraining(day));
  }

  /** Anmeldungen früherer Trainings nach einem halben Jahr löschen (so steht es im Datenschutztext), einmal je Trainingstag. */
  async function forgetOldSignups(day) {
    if (get('anm_cleaned') === day) return;
    try {
      const old = berlinDay(new Date(Date.parse(`${day}T12:00:00Z`) - 180 * 864e5));
      const keys = (await kvKeys('s:')).map((k) => k.name).filter((k) => k.slice(2, 12) < old);
      if (keys.length) await cf('POST', `${kvBase()}/bulk/delete`, { body: keys });
      set('anm_cleaned', day);
    } catch { /* beim nächsten Abholen noch einmal */ }
  }

  /** Geplante Turniere, die heute stattfinden, mit ihren Anmeldungen abholen. Gibt die Turniere von heute zurück. */
  async function importEvents({ now = new Date() } = {}) {
    if (!configured() || !get('anm_key')) return [];
    const day = berlinDay(now);
    let keys;
    try { keys = await kvKeys('e:'); } catch (e) { set('anm_error', e.message); throw e; }
    const today = plannedFrom(keys).filter((e) => e.date === day);
    for (const e of today) {
      // von der Turnierleitung gelöscht → nicht wieder anlegen
      const known = get(`anm_comp_${e.id}`);
      if (known && !compOf(known)) continue;
      await pull(e.id, () => signupKeys(e.id, keys), () => createTraining(day, { slot: e.id, name: e.name, template: e.template }), true);
    }
    return today;
  }

  /** Einen Termin abgleichen. always: auch ohne Anmeldungen anlegen (die Turnierleitung hat es ja geplant). */
  async function pull(slot, fetchKeys, create, always = false) {
    const training = () => compOf(get(`anm_comp_${slot}`));
    const started = (c) => c && c.status !== 'draft';
    if (started(training())) return { ...signupSettings(), skipped: 'Training läuft schon' };
    try {
      const keys = await fetchKeys();
      const entries = keys.map((k) => k.metadata);
      // erst jetzt lesen: Während der Abfrage kann die Turnierleitung etwas geändert oder das Training gestartet haben
      let comp = training();
      if (started(comp)) return { ...signupSettings(), skipped: 'Training läuft schon' };
      if (!comp && !entries.length && !always) { set('anm_last', new Date().toISOString()); set('anm_count', '0'); set('anm_error', ''); return signupSettings(); }
      if (!comp) comp = create();
      // Spieler zu den Namen (neue werden angelegt)
      const players = new Map(svc.listPlayers().map((p) => [nameKey(p.name), p.id]));
      const idOf = (name, create) => {
        const k = nameKey(name);
        if (!players.has(k) && create) players.set(k, svc.savePlayer({ name: cleanName(name) }).id);
        return players.get(k);
      };
      const current = comp.entrants.map((e) => e.player1_id).filter(Boolean);
      const ids = new Set(current);
      const sync = syncState(comp.id, slot);
      const changedByHand = (id) => sync.ids && sync.ids.includes(id) !== current.includes(id);
      for (const { name: key, metadata: m } of keys) {
        const at = String(m.t || '');
        const coming = m.c ? 1 : 0;
        const [doneAt, doneComing] = sync.done[key] || [];
        // schon übernommen, oder die Liste bei Cloudflare ist noch alt
        if (sync.done[key] && (at < doneAt || (at === doneAt && coming === doneComing))) continue;
        sync.done[key] = [at, coming];
        const id = idOf(m.n, !!m.c);
        if (!id || changedByHand(id)) continue;
        if (m.c) ids.add(id); else ids.delete(id);
      }
      const next = [...ids];
      if (next.length !== current.length || next.some((id) => !current.includes(id))) {
        svc.setEntrants(comp.id, next.map((id) => ({ player1_id: id })));
      }
      set(syncKey(slot), JSON.stringify({ ...sync, ids: next }));
      if (!always) {
        set('anm_last', new Date().toISOString());
        set('anm_count', String(entries.filter((m) => m.c).length));
      }
      set('anm_error', '');
      return { ...signupSettings(), competition_id: comp.id };
    } catch (e) {
      set('anm_error', e.message);
      throw e;
    }
  }

  const digest = (e) => crypto.createHash('sha1').update(e.value).update(JSON.stringify(e.metadata || {})).digest('base64');

  // ---------- Hochladen ----------
  let timer = null;
  let lastAttempt = 0;
  let running = null;

  async function upload({ force = false } = {}) {
    if (!configured()) throw userError('Die Kopie bei Cloudflare ist noch nicht eingerichtet.');
    if (running) return running;
    running = (async () => {
      lastAttempt = Date.now();
      try {
        await ensureWorker();
        const entries = build();
        const known = force ? {} : JSON.parse(get('kopie_keys') || '{}');
        const now = {};
        const changed = [];
        for (const [key, e] of Object.entries(entries)) {
          now[key] = digest(e);
          if (known[key] !== now[key]) changed.push({ key, ...e });
        }
        const gone = Object.keys(JSON.parse(get('kopie_keys') || '{}')).filter((k) => !(k in now));
        if (!changed.length && !gone.length) return status();
        const base = `/accounts/${get('kopie_account')}/storage/kv/namespaces/${get('kopie_kv')}`;
        changed.push({ key: 'meta', value: JSON.stringify({ at: new Date().toISOString() }) });
        for (let i = 0; i < changed.length; i += 5000) await cf('PUT', `${base}/bulk`, { body: changed.slice(i, i + 5000) });
        if (gone.length) await cf('POST', `${base}/bulk/delete`, { body: gone });
        set('kopie_keys', JSON.stringify(now));
        set('kopie_last', new Date().toISOString());
        set('kopie_size', String(Object.values(entries).reduce((n, e) => n + e.value.length, 0)));
        set('kopie_count', String(changed.length - 1));
        set('kopie_error', '');
        return status();
      } catch (e) {
        set('kopie_error', e.message);
        throw e;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** Worker-Programm hochladen, wenn es neu ist oder sich nach einem Update geändert hat. */
  async function ensureWorker(force = false) {
    const code = fs.readFileSync(WORKER_FILE, 'utf8');
    const hash = crypto.createHash('sha256').update(code).update(get('kopie_kv')).digest('hex');
    if (!force && hash === get('kopie_worker_hash')) return;
    const meta = {
      main_module: 'worker.mjs',
      compatibility_date: '2024-11-01',
      bindings: [{ type: 'kv_namespace', name: 'KOPIE', namespace_id: get('kopie_kv') }],
    };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'metadata.json');
    form.append('worker.mjs', new Blob([code], { type: 'application/javascript+module' }), 'worker.mjs');
    await cf('PUT', `/accounts/${get('kopie_account')}/workers/scripts/${NAME}`, { form });
    set('kopie_worker_hash', hash);
  }

  /** Nach Änderungen etwas warten (mehrere Würfe → ein Hochladen), höchstens alle 2 Minuten. */
  function schedule(delay = wait.change) {
    if (!configured()) return;
    const earliest = lastAttempt + wait.minGap - Date.now();
    const ms = Math.max(delay, earliest, 0);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      upload().catch(() => { schedule(wait.retry); });
    }, ms);
    if (timer.unref) timer.unref();
  }

  // ---------- Einrichten ----------
  async function setup({ token } = {}) {
    token = String(token || '').trim();
    if (!token) throw userError('Bitte den API-Schlüssel von Cloudflare einfügen.');
    const publicUrl = svc.tvSettings().public_url;
    if (!publicUrl) throw userError('Bitte zuerst oben die Internetadresse eintragen und speichern.');
    const host = new URL(publicUrl).hostname.toLowerCase();
    // Domain (Zone) zur Internetadresse suchen: dart.meinverein.de → meinverein.de
    const labels = host.split('.');
    let zone = null;
    for (let i = 0; i <= labels.length - 2 && !zone; i++) {
      const name = labels.slice(i).join('.');
      const found = await cf('GET', `/zones?name=${encodeURIComponent(name)}`, { token });
      zone = (found || [])[0] || null;
    }
    if (!zone) throw userError(`Die Domain von ${host} wurde in deinem Cloudflare-Konto nicht gefunden. Darf der Schlüssel die Domain lesen?`);
    const account = zone.account.id;
    // Speicher (KV) anlegen oder wiederverwenden
    const spaces = await cf('GET', `/accounts/${account}/storage/kv/namespaces?per_page=100`, { token });
    let kv = (spaces || []).find((n) => n.title === NAME);
    if (!kv) kv = await cf('POST', `/accounts/${account}/storage/kv/namespaces`, { token, body: { title: NAME } });
    set('kopie_token', token);
    set('kopie_account', account);
    set('kopie_zone', zone.id);
    set('kopie_kv', kv.id);
    set('kopie_host', host);
    set('kopie_keys', '');
    try {
      await ensureWorker(true);
      // Worker an die Internetadresse hängen
      const pattern = `${host}/*`;
      const routes = await cf('GET', `/zones/${zone.id}/workers/routes`);
      const route = (routes || []).find((r) => r.pattern === pattern);
      if (route && route.script !== NAME) await cf('PUT', `/zones/${zone.id}/workers/routes/${route.id}`, { body: { pattern, script: NAME } });
      const id = route ? route.id : (await cf('POST', `/zones/${zone.id}/workers/routes`, { body: { pattern, script: NAME } })).id;
      set('kopie_route', id);
      return await upload({ force: true });
    } catch (e) {
      set('kopie_error', e.message);
      throw e;
    }
  }

  /** Ausschalten: Worker von der Internetadresse lösen (Seiten kommen dann wieder nur vom Pi) und Schlüssel vergessen. */
  async function disable() {
    const zone = get('kopie_zone');
    const route = get('kopie_route');
    let warning = '';
    if (zone && route && get('kopie_token')) {
      try { await cf('DELETE', `/zones/${zone}/workers/routes/${route}`); } catch (e) { warning = e.message; }
    }
    for (const k of ['kopie_token', 'kopie_account', 'kopie_zone', 'kopie_kv', 'kopie_host', 'kopie_route', 'kopie_keys', 'kopie_count', 'kopie_worker_hash', 'kopie_last', 'kopie_size', 'kopie_error']) set(k, '');
    clearTimeout(timer); timer = null;
    return { ...status(), warning };
  }

  function status() {
    return {
      configured: configured(),
      host: get('kopie_host'),
      last_upload: get('kopie_last') || null,
      size: Number(get('kopie_size')) || 0,
      changed: Number(get('kopie_count')) || 0,
      error: get('kopie_error') || null,
    };
  }

  // Änderungen an Spielen und Wettbewerben → Kopie erneuern
  for (const ev of ['game', 'competition', 'players', 'teams', 'tv']) events.on(ev, () => schedule());

  // Am Trainingstag regelmäßig Anmeldungen abholen; geplante Turniere alle 2 Minuten, wenn heute eines ist, sonst halbstündlich
  // (die kostenlose Stufe erlaubt 1000 Listen-Abfragen am Tag)
  let nextEvents = 0;
  async function importAll() {
    const jobs = [importSignups()];
    if (Date.now() >= nextEvents) {
      jobs.push(importEvents().then((today) => { nextEvents = today.length ? 0 : Date.now() + 30 * 60000; }));
    }
    await Promise.allSettled(jobs);   // Fehler steht in anm_error
  }
  let pollTimer = null;
  function poll() {
    pollTimer = setTimeout(() => {
      importAll().finally(poll);
    }, wait.poll);
    if (pollTimer.unref) pollTimer.unref();
  }

  function start() {
    if (configured()) schedule(wait.start);
    setTimeout(importAll, wait.start).unref?.();
    if (!pollTimer) poll();
  }

  return { setup, upload, disable, status, start, build, schedule, signupSettings, saveSignup, importSignups, signupList, removeSignup, importEvents, planSettings, setPlanKey };
}

module.exports = { createKopie };
