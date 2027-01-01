/*
 * Cloudflare Worker „dartscorer-kopie“: springt ein, wenn der Vereinsrechner (Pi) aus ist.
 *
 * Wird vom Vereinsrechner automatisch bei Cloudflare hochgeladen (Verwaltung → Einstellungen → „Kopie bei Cloudflare“),
 * nicht von Hand ändern. Jede Anfrage an die Internetadresse geht zuerst wie bisher über den Tunnel zum Pi.
 * Antwortet der Pi nicht, liefert der Worker die letzte Kopie aus dem Speicher (KV). Jede Seite liegt einzeln dort,
 * damit eine Anfrage nur wenig liest und rechnet: „a:<Pfad mit ?…>“ = Daten (JSON-Text), „f:<Pfad>“ = Datei
 * (Inhalt, Dateityp in den Metadaten { t }), „meta“ = { at } (Zeitpunkt der Kopie).
 * Live gibt es nur bei laufendem Pi – dann zeigt /live einen Hinweis.
 * Außerdem: Online-Anmeldung zum Training unter /anmeldung (siehe unten), unabhängig vom Pi.
 */

// Antworten von Cloudflare, wenn der Tunnel bzw. der Pi nicht erreichbar ist
const OFFLINE = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);
const WAIT_MS = 8000;

async function stand(env) {
  try {
    const m = await env.KOPIE.get('meta', { type: 'json', cacheTtl: 60 });
    return m ? `Stand vom ${fmtTime(m.at)}.` : '';
  } catch { return ''; }
}

const fmtTime = (iso) => {
  try {
    return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
};

const json = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-dartscorer': 'kopie' },
});

function page(title, text, link) {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${title}</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.5 system-ui,sans-serif;background:#f6f3ec;color:#1d1d1b}
main{max-width:34rem;padding:2rem;text-align:center}h1{font-size:1.6rem;margin:0 0 .6rem}p{color:#5b5a55;margin:0 0 1.2rem}
a{display:inline-block;padding:.7rem 1.3rem;border-radius:10px;background:#4088c0;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#0d1110;color:#eef2ef}p{color:#a3aba6}}
</style></head><body><main><h1>${title}</h1><p>${text}</p>${link ? `<a href="${link.href}">${link.text}</a>` : ''}</main></body></html>`;
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-dartscorer': 'kopie' } });
}

async function fallback(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const unreachable = 'Der Vereinsrechner ist gerade aus.';
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: unreachable }, 503);
  const kv = (key, type) => env.KOPIE.getWithMetadata(key, { type, cacheTtl: 60 }).catch(() => ({ value: null }));
  const link = { href: '/turnier', text: 'Turniere & Statistiken' };

  if (path.startsWith('/api/public/')) {
    const { value } = await kv(`a:${path}${url.search}`, 'text');
    return value ? json(value) : json({ error: `${unreachable} Diese Seite ist in der Kopie nicht enthalten.` }, 404);
  }
  if (path.startsWith('/api/')) return json({ error: unreachable }, 503);
  if (['/', '/live', '/live.html', '/tv', '/tv.html'].includes(path)) {
    return page('Gerade wird nicht gespielt', `${unreachable} Live-Ergebnisse gibt es, sobald im Vereinsheim gespielt wird. Tabellen und Statistiken bleiben erreichbar. ${await stand(env)}`, link);
  }
  const { value, metadata } = await kv(`f:${path}`, 'arrayBuffer');
  if (value && metadata && metadata.t) {
    let body = value;
    if (metadata.t.startsWith('text/html')) {
      // Hinweis oben auf der Seite: Das ist eine Kopie
      const note = `<div style="background:#fff4d6;color:#5a4300;padding:.6rem 1rem;text-align:center;font:500 15px/1.4 system-ui,sans-serif">${unreachable} Du siehst eine Kopie der Statistiken. ${await stand(env)}</div>`;
      body = new TextDecoder().decode(value).replace(/<body([^>]*)>/i, `<body$1>${note}`);
    }
    return new Response(body, { status: 200, headers: { 'content-type': metadata.t, 'cache-control': 'no-store', 'x-dartscorer': 'kopie' } });
  }
  return page('Gerade nicht erreichbar', `${unreachable} ${await stand(env)}`, link);
}

// =====================================================================
// Online-Anmeldung zum Training (/anmeldung) – läuft immer hier bei Cloudflare, auch wenn der Pi aus ist.
// „reg:meta“ schreibt der Pi: { on, weekday (0 = Sonntag … 3 = Mittwoch), codeHash (SHA-256 des Vereins-Codes),
// title, names (Spieler für Vorschläge), closed (Tage, deren Training schon gestartet ist) }.
// Jede Zu-/Absage ist ein Eintrag „s:<JJJJ-MM-TT>:<Name klein>“, alles Wichtige in den Metadaten { n, c, t }
// (so liefert eine Liste alle Angaben ohne einzelnes Lesen). Der Pi holt sie am Trainingstag ab.
// =====================================================================
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const berlinDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/** Datum des Trainings, für das man sich gerade anmeldet: heute (falls Trainingstag und noch nicht gestartet), sonst das nächste. */
function eventDate(now, weekday, closed = []) {
  const today = berlinDay(now);
  const [y, m, d] = today.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  let add = (weekday - day.getUTCDay() + 7) % 7;
  if (add === 0 && closed.includes(today)) add = 7;
  day.setUTCDate(day.getUTCDate() + add);
  return day.toISOString().slice(0, 10);
}
const cleanName = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
const nameKey = (s) => encodeURIComponent(cleanName(s).toLocaleLowerCase('de'));
async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Geplante Turniere (von zuhause angelegt): „e:<id>“, Metadaten { n Name, d Datum, h Uhrzeit, p Vorlage, x abgesagt, t },
// Anmeldungen dazu „e:<id>:<Name klein>“ wie beim Training. Alles mit einem Präfix = eine Listen-Abfrage.
const EVENT_ID = /^e[a-z0-9]{8}$/;
const dayLabel = (date) => {
  const [y, m, d] = date.split('-');
  return `${WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]}, ${d}.${m}.${y}`;
};
async function listKeys(env, prefix) {
  const out = new Map();
  let cursor;
  do {
    const r = await env.KOPIE.list({ prefix, cursor });
    for (const k of r.keys) if (k.metadata) out.set(k.name, k.metadata);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out;
}
/** Kommende geplante Turniere, nach Datum. */
function upcoming(keys, meta, today) {
  return [...keys].filter(([k, m]) => EVENT_ID.test(k.slice(2)) && !m.x && m.d >= today && !(meta.done || []).includes(k.slice(2)))
    .map(([k, m]) => ({ id: k.slice(2), title: m.n, date: m.d, time: m.h || '', template: m.p || null }))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
/** Nur wer dabei ist (Nutzerwunsch 12.12.2026: wer nicht kommt, ist uninteressant; „austragen“ = Eintrag mit c: 0) */
const coming = (keys, prefix) => [...keys].filter(([k, m]) => k.startsWith(prefix) && m.c).map(([, m]) => ({ name: m.n, coming: true }))
  .sort((a, b) => a.name.localeCompare(b.name, 'de'));
/** Einträge verschwinden ein halbes Jahr nach dem Turnier von selbst. */
const ttl = (date, now) => ({ expirationTtl: Math.max(3600, Math.round((Date.parse(`${date}T12:00:00Z`) - now.getTime()) / 1000) + 180 * 86400) });

async function anmeldung(request, env, url) {
  const path = url.pathname.replace(/\/$/, '');
  if (!['/anmeldung', '/anmeldung/anlegen'].includes(path) && path !== '/anmeldung/api' && path !== '/anmeldung/anlegen/api') return json({ error: 'Nicht gefunden.' }, 404);
  const meta = await env.KOPIE.get('reg:meta', { type: 'json' }).catch(() => null);
  if (path === '/anmeldung') return signupPage(meta || {});
  if (path === '/anmeldung/anlegen') return planPage(meta || {});
  const now = env.TEST_NOW ? new Date(env.TEST_NOW) : new Date();
  if (path === '/anmeldung/anlegen/api') return plan(request, env, meta || {}, now);
  const off = () => json({ on: false, error: 'Die Online-Anmeldung ist gerade nicht eingeschaltet.' }, request.method === 'POST' ? 403 : 200);
  if (!meta || (!meta.on && !meta.keyHash)) return off();
  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'Nicht erlaubt.' }, 405);
  const date = meta.on ? eventDate(now, Number(meta.weekday), meta.closed || []) : null;
  const planned = meta.keyHash ? await listKeys(env, 'e:') : new Map();
  const events = upcoming(planned, meta, berlinDay(now));
  if (!date && !events.length) return off();
  let mine = null;
  let slot = null;
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json() || {}; } catch { /* leer */ }
    // Vereins-Code nur, wenn in der Verwaltung einer festgelegt ist
    if (meta.codeHash && await sha256(String(body.code || '').trim().toLowerCase()) !== meta.codeHash) return json({ error: 'Der Vereins-Code stimmt nicht.' }, 403);
    const name = cleanName(body.name);
    if (name.length < 2 || name.length > 40 || !/^[\p{L}][\p{L}\p{M}\p{N} .'’-]*$/u.test(name)) return json({ error: 'Bitte deinen Namen eintragen (2 bis 40 Zeichen, nur Buchstaben).' }, 400);
    const event = events.find((e) => e.id === body.slot);
    if (!event && (!date || (body.slot && body.slot !== 'training'))) return json({ error: 'Für dieses Turnier ist die Anmeldung schon beendet. Bitte die Seite neu laden.' }, 409);
    slot = event ? event.id : 'training';
    mine = { key: (event ? `e:${event.id}:` : `s:${date}:`) + nameKey(name), metadata: { n: name, c: body.coming ? 1 : 0, t: now.toISOString() } };
    await env.KOPIE.put(mine.key, '1', { metadata: mine.metadata, ...(event ? ttl(event.date, now) : {}) });
    if (event) planned.set(mine.key, mine.metadata);   // Liste ist bei Cloudflare evtl. noch nicht aktuell
  }
  const slots = events.map((e) => ({ id: e.id, title: e.title, date: e.date, when: dayLabel(e.date) + (e.time ? `, ${e.time}\u00a0Uhr` : ''), list: coming(planned, `e:${e.id}:`) }));
  let training = null;
  if (date) {
    const keys = await listKeys(env, `s:${date}:`);
    if (mine && slot === 'training') keys.set(mine.key, mine.metadata);
    training = { id: 'training', title: meta.title || 'Training', date, when: dayLabel(date), list: coming(keys, 's:') };
    slots.push(training);
  }
  slots.sort((a, b) => a.date.localeCompare(b.date));
  return json({
    on: true, slots, slot, names: meta.names || [], needsCode: !!meta.codeHash,
    ...(training ? { date, label: `${training.title} am ${training.when}`, list: training.list } : {}),
    saved: mine ? { name: mine.metadata.n, coming: !!mine.metadata.c } : null,
  });
}

/** Turnier von zuhause anlegen, ändern, absagen: nur mit dem Schlüssel aus der Verwaltung (Kopfzeile X-DM-Key). */
async function plan(request, env, meta, now) {
  const key = request.headers.get('x-dm-key') || '';
  if (!meta.keyHash || !key || await sha256(key) !== meta.keyHash) return json({ error: 'Dieses Gerät ist nicht freigeschaltet.' }, 403);
  const today = berlinDay(now);
  const keys = await listKeys(env, 'e:');
  let saved = null;
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json() || {}; } catch { /* leer */ }
    const events = upcoming(keys, meta, today);
    const old = body.id ? events.find((e) => e.id === body.id) : null;
    if (body.id && !old) return json({ error: 'Dieses Turnier gibt es nicht mehr oder es hat schon begonnen.' }, 404);
    let m;
    if (body.cancel) {
      if (!old) return json({ error: 'Welches Turnier?' }, 400);
      m = { ...keys.get(`e:${old.id}`), x: 1 };
    } else {
      const name = cleanName(body.name);
      const day = String(body.date || '');
      const time = String(body.time || '');
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) && new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day;
      if (name.length < 2 || name.length > 60) return json({ error: 'Bitte einen Namen für das Turnier eintragen (2 bis 60 Zeichen).' }, 400);
      if (!valid) return json({ error: 'Bitte ein Datum wählen.' }, 400);
      if (day < today) return json({ error: 'Das Datum liegt in der Vergangenheit.' }, 400);
      if (Date.parse(day) > now.getTime() + 400 * 864e5) return json({ error: 'Das Datum liegt zu weit in der Zukunft.' }, 400);
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return json({ error: 'Die Uhrzeit stimmt nicht.' }, 400);
      if (!old && events.length >= 20) return json({ error: 'Es sind schon 20 Turniere geplant. Bitte zuerst eines absagen.' }, 400);
      const template = (meta.templates || []).some((t) => t.id === Number(body.template)) ? Number(body.template) : null;
      m = { n: name, d: day, h: time, p: template };
    }
    m.t = now.toISOString();
    const id = old ? old.id : `e${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    await env.KOPIE.put(`e:${id}`, '1', { metadata: m, ...ttl(m.d, now) });
    keys.set(`e:${id}`, m);
    saved = id;
  } else if (request.method !== 'GET') return json({ error: 'Nicht erlaubt.' }, 405);
  return json({
    saved, today, templates: meta.templates || [],
    events: upcoming(keys, meta, today).map((e) => ({ ...e, when: dayLabel(e.date) + (e.time ? `, ${e.time}\u00a0Uhr` : ''), count: coming(keys, `e:${e.id}:`).length })),
  });
}

// Wie public/icons/logo-klein.svg; hier eingebettet, damit es auch ohne den Pi da ist
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#4088c0"/><g transform="translate(10.5 22) scale(0.92)"><path d="M44 186L98 142V370" fill="none" stroke="#fff" stroke-width="54" stroke-linejoin="round"/><rect x="174" y="142" width="116" height="106" rx="46" fill="none" stroke="#fff" stroke-width="48"/><rect x="168" y="248" width="128" height="122" rx="54" fill="none" stroke="#fff" stroke-width="48"/><rect x="362" y="142" width="112" height="228" rx="56" fill="none" stroke="#fff" stroke-width="48"/></g></svg>';

const PAGE_CSS = `
:root{color-scheme:light dark;--bg:#f6f3ec;--card:#fffdf8;--ink:#1d1d1b;--muted:#5b5a55;--line:#e2ddd2;--blue:#4088c0;--blue-d:#1f5f93;--go:#1f7a4d;--no:#9b3b2e}
@media (prefers-color-scheme:dark){:root{--bg:#0d1110;--card:#151b19;--ink:#eef2ef;--muted:#a3aba6;--line:#26302c;--blue:#5a9fd6;--blue-d:#8cc1ea;--go:#4fc48a;--no:#e38a7c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:34rem;margin:0 auto;padding:1.5rem 1rem 3rem}h1{font-size:1.7rem;margin:.2rem 0 .2rem}.sub{color:var(--muted);margin:0 0 1.2rem}
.brand{display:flex;align-items:center;gap:.5rem;font-weight:700}.brand svg{width:26px;height:26px;flex:none}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:1rem 1.1rem;margin-bottom:1rem;box-shadow:0 6px 18px rgba(0,0,0,.05)}
label{display:block;font-weight:600;font-size:.95rem;margin:.4rem 0 .25rem}input{width:100%;font:inherit;padding:.7rem .8rem;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
.btns{display:grid;gap:.6rem;margin-top:1rem}button{font-family:inherit;font-weight:600;font-size:1rem;line-height:1.2;padding:.9rem .6rem;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
button.yes{background:var(--blue);border-color:var(--blue);color:#fff;font-size:1.15rem;padding:1rem .6rem}button:disabled{opacity:.6}
button.out{background:none;border:0;padding:.4rem;color:var(--muted);font-weight:500;text-decoration:underline;text-underline-offset:3px;justify-self:center}
.msg{margin:.8rem 0 0;font-weight:600}.msg.ok{color:var(--go)}.msg.err{color:var(--no)}
h2{font-size:1.1rem;margin:0 0 .5rem}ul{list-style:none;margin:0;padding:0}li{padding:.35rem 0;border-bottom:1px solid var(--line)}li:last-child{border-bottom:0}
.muted{color:var(--muted)}a{color:var(--blue-d)}footer{display:flex;flex-wrap:wrap;justify-content:center;gap:.2rem 1.2rem;margin-top:1.5rem}footer a{padding:.6rem 0}
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
select{width:100%;font:inherit;padding:.7rem .8rem;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
[hidden]{display:none!important}li{overflow-wrap:anywhere}
fieldset{border:0;margin:0 0 1rem;padding:0;display:grid;gap:.6rem}legend{font-weight:600;padding:0;margin-bottom:.5rem}
.slot{display:flex;align-items:center;gap:.8rem;margin:0;padding:.85rem 1rem;background:var(--card);border:2px solid var(--line);border-radius:14px;cursor:pointer;font-weight:400}
.slot:has(input:checked){border-color:var(--blue)}.slot:has(input:focus-visible){outline:3px solid var(--blue);outline-offset:2px}.slot input{width:1.25rem;height:1.25rem;margin:0;flex:none;accent-color:var(--blue)}
.slot span{flex:1;min-width:0}.slot strong{display:block;font-size:1.1rem;line-height:1.3;overflow-wrap:anywhere}.slot small{color:var(--muted);font-size:.95rem}.slot b{white-space:nowrap;font-weight:600}
.two{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}.two>div{min-width:0}.hint{color:var(--muted);font-size:.95rem;margin:.35rem 0 0}.note{margin-top:1rem;padding-top:.8rem;border-top:1px solid var(--line)}
.ev{padding:.9rem 0}.ev:first-child{padding-top:0}.ev:last-child{padding-bottom:0}.ev strong{display:block;font-size:1.1rem}.ev-btns{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.6rem}.ev-btns button{padding:.75rem .7rem;font-size:.95rem}.ev-btns .del{color:var(--no)}
`;

const pageOf = (title, body, script) => new Response(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${title}</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO)}"><style>${PAGE_CSS}</style></head><body><main>
<div class="brand">${LOGO}Dart Manager</div>
${body}
</main><script>
${script}
</script></body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-dartscorer': 'kopie' } });

/** Links zu Impressum und Datenschutz, sobald sie in der Verwaltung eingeschaltet sind (meta.legal). */
const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const legalLinks = (meta) => (meta.legal ? `<a href="${escapeAttr(meta.legal.imprint)}">Impressum</a><a href="/turnier#/datenschutz">Datenschutz</a>` : '');

function signupPage(meta) {
  return pageOf('Anmeldung', `<h1>Anmeldung</h1><p class="sub" id="label">Wird geladen …</p>
<fieldset id="slots" hidden><legend>Wofür meldest du dich an?</legend></fieldset>
<div class="card" id="form" hidden>
<label for="name">Dein Name</label><input id="name" list="names" autocomplete="name" maxlength="40" placeholder="Vor- und Nachname">
<datalist id="names"></datalist>
<div id="code-box" hidden><label for="code">Vereins-Code</label><input id="code" autocomplete="off" placeholder="steht in der Gruppe"></div>
<div class="btns"><button class="yes" id="yes" type="button">Ich bin dabei</button><button class="out" id="no" type="button">Doch nicht dabei? Hier austragen</button></div>
<p class="msg" id="msg" role="status" hidden></p>
<p class="hint note">Dein Name steht danach hier in der Liste, und deine Ergebnisse und Statistiken sind auf der Turnierseite im Internet für alle zu sehen. Ein Spitzname geht auch. Bist du unter 16, nimm bitte einen Spitznamen, solange deine Eltern uns kein Okay für deinen vollen Namen gegeben haben.${meta.legal ? ' <a href="/turnier#/datenschutz">Mehr zum Datenschutz</a>' : ''}</p></div>
<div class="card" id="lists" hidden><h2 id="h-yes"></h2><ul id="l-yes"></ul></div>
<footer><a href="/turnier">Turniere &amp; Statistiken</a>${legalLinks(meta)}</footer>`, `const $=(id)=>document.getElementById(id);let needsCode=false,data=null,slot=location.hash.slice(1);
const store={get(k){try{return localStorage.getItem(k)||''}catch(e){return ''}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
$('name').value=store.get('dm_anm_name');$('code').value=store.get('dm_anm_code');
function show(d){
  data=d;
  if(!d.on){$('label').textContent=d.error||'Die Online-Anmeldung ist gerade nicht eingeschaltet.';$('label').hidden=false;$('slots').hidden=$('form').hidden=$('lists').hidden=true;return;}
  $('form').hidden=false;$('lists').hidden=false;needsCode=!!d.needsCode;$('code-box').hidden=!needsCode;
  $('names').replaceChildren(...d.names.map((n)=>{const o=el('option');o.value=n;return o;}));
  if(!d.slots.some((s)=>s.id===slot))slot=d.slots[0].id;
  const many=d.slots.length>1;$('slots').hidden=!many;$('label').hidden=many;
  $('slots').replaceChildren($('slots').querySelector('legend'),...(many?d.slots:[]).map((s)=>{
    const l=el('label'),r=el('input'),t=el('span');l.className='slot';r.type='radio';r.name='slot';r.value=s.id;r.checked=s.id===slot;
    r.onchange=()=>{slot=s.id;$('msg').hidden=true;list();};t.append(el('strong',s.title),el('small',s.when));l.append(r,t,el('b',s.list.length+'\u00a0dabei'));return l;}));
  list();
}
function list(){
  const s=data.slots.find((x)=>x.id===slot);
  $('label').textContent=s.title+' am '+s.when;
  $('h-yes').textContent=(data.slots.length>1?s.title+': dabei (':'Dabei (')+s.list.length+')';
  $('l-yes').replaceChildren(...(s.list.length?s.list:[{name:'Noch niemand'}]).map((x)=>el('li',x.name)));
}
function msg(t,ok){const m=$('msg');m.hidden=false;m.textContent=t;m.className='msg '+(ok?'ok':'err');}
async function load(){try{const r=await fetch('/anmeldung/api');show(await r.json());}catch(e){$('label').textContent='Gerade nicht erreichbar. Bitte später noch einmal versuchen.';}}
async function send(coming){
  const name=$('name').value.trim(),code=$('code').value.trim();
  if(name.length<2){msg('Bitte deinen Namen eintragen.');$('name').focus();return;}
  if(needsCode&&!code){msg('Bitte den Vereins-Code eintragen.');$('code').focus();return;}
  $('yes').disabled=$('no').disabled=true;
  try{const r=await fetch('/anmeldung/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,code,coming,slot})});
    const d=await r.json();
    if(!r.ok){msg(d.error||'Das hat nicht geklappt.');return;}
    store.set('dm_anm_name',name);if(code)store.set('dm_anm_code',code);slot=d.slot;show(d);
    const what=d.slots.length>1?' ('+d.slots.find((s)=>s.id===slot).title+')':'';
    msg(coming?'Danke, '+d.saved.name+', du bist dabei'+what+'.':d.saved.name+', du bist ausgetragen'+what+'.',true);
  }catch(e){msg('Keine Verbindung. Bitte noch einmal versuchen.');}
  finally{$('yes').disabled=$('no').disabled=false;}
}
window.onhashchange=()=>{slot=location.hash.slice(1);if(data&&data.on)show(data);};
$('yes').onclick=()=>send(true);$('no').onclick=()=>send(false);load();`);
}

/** Seite „Turnier anlegen“. Der Schlüssel kommt über den Link aus der Verwaltung (#key=…, geht nie an einen Server) und bleibt auf dem Gerät. */
function planPage(meta) {
  return pageOf('Turnier anlegen', `<h1>Turnier anlegen</h1><p class="sub" id="label">Wird geladen …</p>
<form class="card" id="form" hidden novalidate>
<h2 id="f-title">Neues Turnier</h2>
<label for="name">Name</label><input id="name" maxlength="60" autocomplete="off" placeholder="z. B. Neujahrsturnier">
<div class="two"><div><label for="date">Datum</label><input id="date" type="date"></div><div><label for="time">Uhrzeit</label><input id="time" type="time"></div></div>
<div id="t-box"><label for="template">Spielmodus wie bei</label><select id="template"></select><p class="hint" id="t-info"></p></div>
<div class="btns"><button class="yes" id="save">Turnier anlegen</button><button class="out" id="stop" type="button" hidden>Nicht ändern</button></div>
<p class="msg" id="msg" role="status" hidden></p></form>
<div class="card" id="lists" hidden><h2>Geplante Turniere</h2><ul id="l-ev"></ul></div>
<footer><a href="/anmeldung">Zur Anmeldeseite</a></footer>`, `const $=(id)=>document.getElementById(id);let data=null,edit=null;
const store={get(k){try{return localStorage.getItem(k)||''}catch(e){return ''}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
let key=store.get('dm_plan_key');
function takeKey(){if(location.hash.startsWith('#key=')){key=location.hash.slice(5);store.set('dm_plan_key',key);history.replaceState(null,'',location.pathname);return true;}return false;}
takeKey();window.onhashchange=()=>{if(takeKey())load();};
function msg(t,ok){const m=$('msg');m.hidden=!t;m.textContent=t;m.className='msg '+(ok?'ok':'err');}
async function call(body){
  const r=await fetch('/anmeldung/anlegen/api',{method:body?'POST':'GET',headers:{'content-type':'application/json','x-dm-key':key},body:body?JSON.stringify(body):undefined});
  const d=await r.json();if(!r.ok){const e=new Error(d.error||'Das hat nicht geklappt.');e.status=r.status;throw e;}return d;
}
function locked(){
  $('form').hidden=$('lists').hidden=true;
  $('label').textContent=key?'Der Schlüssel auf diesem Gerät gilt nicht. Gerade erst eingerichtet? Dann in einer Minute neu laden. Sonst in der Verwaltung unter Einstellungen, „Turniere von zuhause“, den QR-Code neu scannen.'
    :'Dieses Gerät ist noch nicht freigeschaltet. In der Verwaltung unter Einstellungen, „Turniere von zuhause“, den QR-Code mit diesem Handy scannen.';
}
function info(){const t=data.templates.find((x)=>String(x.id)===$('template').value);$('t-info').textContent=t?t.info:'';}
function fill(e){
  edit=e||null;$('f-title').textContent=e?'Turnier ändern':'Neues Turnier';$('save').textContent=e?'Änderung speichern':'Turnier anlegen';$('stop').hidden=!e;
  $('name').value=e?e.title:'';$('date').value=e?e.date:'';$('time').value=e?e.time:'';
  $('template').value=e&&e.template&&data.templates.some((t)=>t.id===e.template)?e.template:(data.templates[0]||{id:''}).id;info();
}
function show(d){
  const first=!data;data=d;$('label').textContent='Es erscheint bei der Anmeldung, auch wenn der Vereinsrechner aus ist. Am Turniertag legt er es mit allen Angemeldeten an.';
  $('form').hidden=false;$('date').min=d.today;
  if(first){$('template').replaceChildren(...d.templates.map((t)=>{const o=el('option',t.name);o.value=t.id;return o;}));$('t-box').hidden=!d.templates.length;fill();}
  $('lists').hidden=!d.events.length;
  $('l-ev').replaceChildren(...d.events.map((e)=>{
    const li=el('li'),b=el('div');li.className='ev';b.className='ev-btns';
    const btn=(t,f,c)=>{const x=el('button',t);x.type='button';if(c)x.className=c;x.onclick=()=>f(x);b.append(x);};
    btn(navigator.share?'Link teilen':'Link kopieren',(x)=>share(e,x));btn('Ändern',()=>{msg('');fill(e);$('form').scrollIntoView({block:'start'});$('name').focus();});btn('Absagen',(x)=>cancel(e,x),'del');
    li.append(el('strong',e.title),el('span',e.when+', '+e.count+'\u00a0dabei'),b);li.querySelector('span').className='muted';return li;}));
}
async function share(e,x){
  const url=location.origin+'/anmeldung#'+e.id;
  if(navigator.share){try{await navigator.share({title:e.title,text:e.title+' am '+e.when+'. Hier anmelden:',url});}catch(err){}return;}
  try{await navigator.clipboard.writeText(url);x.textContent='Kopiert';setTimeout(()=>{x.textContent='Link kopieren';},2000);}catch(err){prompt('Link zur Anmeldung:',url);}
}
async function cancel(e,x){
  if(!confirm(e.title+' absagen? Es verschwindet von der Anmeldeseite. Hat der Vereinsrechner das Turnier schon angelegt, bitte dort auch löschen.'))return;
  x.disabled=true;
  try{const d=await call({id:e.id,cancel:true});if(edit&&edit.id===e.id)fill();show(d);msg(e.title+' ist abgesagt.',true);}catch(err){msg(err.message);x.disabled=false;}
}
async function load(){if(!key)return locked();try{show(await call());}catch(e){if(e.status===403)locked();else $('label').textContent='Gerade nicht erreichbar. Bitte später noch einmal versuchen.';}}
$('template').onchange=info;$('stop').onclick=()=>{msg('');fill();};
$('form').onsubmit=async(ev)=>{
  ev.preventDefault();const name=$('name').value.trim();
  if(name.length<2){msg('Bitte einen Namen für das Turnier eintragen.');$('name').focus();return;}
  if(!$('date').value){msg('Bitte ein Datum wählen.');$('date').focus();return;}
  if($('save').disabled)return;$('save').disabled=true;const was=edit;
  try{const d=await call({id:was?was.id:undefined,name,date:$('date').value,time:$('time').value,template:$('template').value});
    fill();show(d);msg(was?'Gespeichert.':name+' ist angelegt und steht in spätestens einer Minute bei der Anmeldung.',true);
  }catch(e){if(e.status===403)locked();else msg(e.status?e.message:'Keine Verbindung. Bitte noch einmal versuchen.');}
  finally{$('save').disabled=false;}
};
load();`);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Anmeldung läuft immer hier (Speicher bei Cloudflare), auch wenn der Pi an ist
    if (url.pathname === '/anmeldung' || url.pathname.startsWith('/anmeldung/')) {
      try { return await anmeldung(request, env, url); } catch { return json({ error: 'Gerade nicht erreichbar. Bitte später noch einmal versuchen.' }, 503); }
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), WAIT_MS);
      const res = await fetch(request, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!OFFLINE.has(res.status)) return res;
    } catch { /* Pi nicht erreichbar */ }
    return fallback(request, env);
  },
};
