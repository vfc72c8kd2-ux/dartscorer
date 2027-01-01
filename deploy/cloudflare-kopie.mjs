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

async function anmeldung(request, env, url) {
  if (url.pathname === '/anmeldung' || url.pathname === '/anmeldung/') return signupPage();
  if (url.pathname !== '/anmeldung/api') return json({ error: 'Nicht gefunden.' }, 404);
  const meta = await env.KOPIE.get('reg:meta', { type: 'json' }).catch(() => null);
  if (!meta || !meta.on) return json({ on: false, error: 'Die Online-Anmeldung ist gerade nicht eingeschaltet.' }, request.method === 'POST' ? 403 : 200);
  const now = env.TEST_NOW ? new Date(env.TEST_NOW) : new Date();
  const date = eventDate(now, Number(meta.weekday), meta.closed || []);
  const prefix = `s:${date}:`;
  let mine = null;
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* leer */ }
    // Vereins-Code nur, wenn in der Verwaltung einer festgelegt ist
    if (meta.codeHash && await sha256(String(body.code || '').trim().toLowerCase()) !== meta.codeHash) return json({ error: 'Der Vereins-Code stimmt nicht.' }, 403);
    const name = cleanName(body.name);
    if (name.length < 2 || name.length > 40 || !/^[\p{L}][\p{L}\p{M}\p{N} .'’-]*$/u.test(name)) return json({ error: 'Bitte deinen Namen eintragen (2 bis 40 Zeichen, nur Buchstaben).' }, 400);
    mine = { key: prefix + nameKey(name), metadata: { n: name, c: body.coming ? 1 : 0, t: now.toISOString() } };
    await env.KOPIE.put(mine.key, '1', { metadata: mine.metadata });
  } else if (request.method !== 'GET') {
    return json({ error: 'Nicht erlaubt.' }, 405);
  }
  const byKey = new Map();
  let cursor;
  do {
    const r = await env.KOPIE.list({ prefix, cursor });
    for (const k of r.keys) if (k.metadata) byKey.set(k.name, k.metadata);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  if (mine) byKey.set(mine.key, mine.metadata);   // Liste ist bei Cloudflare evtl. noch nicht aktuell
  // Nur wer dabei ist (Nutzerwunsch 12.12.2026: wer nicht kommt, ist uninteressant; „austragen“ = Eintrag mit c: 0)
  const list = [...byKey.values()].filter((m) => m.c).map((m) => ({ name: m.n, coming: true }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const [y, m, d] = date.split('-');
  return json({
    on: true, date, label: `${meta.title || 'Training'} am ${WEEKDAYS[Number(meta.weekday)]}, ${d}.${m}.${y}`,
    names: meta.names || [], needsCode: !!meta.codeHash, list, saved: mine ? { name: mine.metadata.n, coming: !!mine.metadata.c } : null,
  });
}

// Wie public/icons/logo-klein.svg; hier eingebettet, damit es auch ohne den Pi da ist
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#4088c0"/><g transform="translate(10.5 22) scale(0.92)"><path d="M44 186L98 142V370" fill="none" stroke="#fff" stroke-width="54" stroke-linejoin="round"/><rect x="174" y="142" width="116" height="106" rx="46" fill="none" stroke="#fff" stroke-width="48"/><rect x="168" y="248" width="128" height="122" rx="54" fill="none" stroke="#fff" stroke-width="48"/><rect x="362" y="142" width="112" height="228" rx="56" fill="none" stroke="#fff" stroke-width="48"/></g></svg>';

function signupPage() {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>Anmeldung Training</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO)}"><style>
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
.muted{color:var(--muted)}a{color:var(--blue-d)}footer{text-align:center;margin-top:1.5rem}
</style></head><body><main>
<div class="brand">${LOGO}Dart Manager</div>
<h1>Anmeldung</h1><p class="sub" id="label">Wird geladen …</p>
<div class="card" id="form" hidden>
<label for="name">Dein Name</label><input id="name" list="names" autocomplete="name" maxlength="40" placeholder="Vor- und Nachname">
<datalist id="names"></datalist>
<div id="code-box" hidden><label for="code">Vereins-Code</label><input id="code" autocomplete="off" placeholder="steht in der Gruppe"></div>
<div class="btns"><button class="yes" id="yes" type="button">Ich bin dabei</button><button class="out" id="no" type="button">Doch nicht dabei? Hier austragen</button></div>
<p class="msg" id="msg" role="status" hidden></p></div>
<div class="card" id="lists" hidden><h2 id="h-yes"></h2><ul id="l-yes"></ul></div>
<footer><a href="/turnier">Turniere &amp; Statistiken</a></footer>
</main><script>
const $=(id)=>document.getElementById(id);let needsCode=false;
const store={get(k){try{return localStorage.getItem(k)||''}catch(e){return ''}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
$('name').value=store.get('dm_anm_name');$('code').value=store.get('dm_anm_code');
function show(d){
  if(!d.on){$('label').textContent=d.error||'Die Online-Anmeldung ist gerade nicht eingeschaltet.';$('form').hidden=true;$('lists').hidden=true;return;}
  $('label').textContent=d.label;$('form').hidden=false;$('lists').hidden=false;needsCode=!!d.needsCode;$('code-box').hidden=!needsCode;
  const dl=$('names');dl.replaceChildren(...d.names.map((n)=>{const o=document.createElement('option');o.value=n;return o;}));
  const yes=d.list.filter((x)=>x.coming);
  $('h-yes').textContent='Dabei ('+yes.length+')';
  $('l-yes').replaceChildren(...(yes.length?yes:[{name:'Noch niemand'}]).map((x)=>{const li=document.createElement('li');li.textContent=x.name;return li;}));
}
function msg(t,ok){const m=$('msg');m.hidden=false;m.textContent=t;m.className='msg '+(ok?'ok':'err');}
async function load(){try{const r=await fetch('/anmeldung/api');show(await r.json());}catch(e){$('label').textContent='Gerade nicht erreichbar. Bitte später noch einmal versuchen.';}}
async function send(coming){
  const name=$('name').value.trim(),code=$('code').value.trim();
  if(name.length<2){msg('Bitte deinen Namen eintragen.');return;}
  if(needsCode&&!code){msg('Bitte den Vereins-Code eintragen.');return;}
  $('yes').disabled=$('no').disabled=true;
  try{const r=await fetch('/anmeldung/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,code,coming})});
    const d=await r.json();
    if(!r.ok){msg(d.error||'Das hat nicht geklappt.');return;}
    store.set('dm_anm_name',name);if(code)store.set('dm_anm_code',code);show(d);
    msg(coming?'Danke, '+d.saved.name+', du bist dabei.':d.saved.name+', du bist ausgetragen.',true);
  }catch(e){msg('Keine Verbindung. Bitte noch einmal versuchen.');}
  finally{$('yes').disabled=$('no').disabled=false;}
}
$('yes').onclick=()=>send(true);$('no').onclick=()=>send(false);load();
</script></body></html>`;
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-dartscorer': 'kopie' } });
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
