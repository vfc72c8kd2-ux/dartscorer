/*
 * Cloudflare Worker „dartscorer-kopie“: springt ein, wenn der Vereinsrechner (Pi) aus ist.
 *
 * Wird vom Vereinsrechner automatisch bei Cloudflare hochgeladen (Verwaltung → Boards → „Kopie bei Cloudflare“),
 * nicht von Hand ändern. Jede Anfrage an die Internetadresse geht zuerst wie bisher über den Tunnel zum Pi.
 * Antwortet der Pi nicht, liefert der Worker die letzte Kopie aus dem Speicher (KV). Jede Seite liegt einzeln dort,
 * damit eine Anfrage nur wenig liest und rechnet: „a:<Pfad mit ?…>“ = Daten (JSON-Text), „f:<Pfad>“ = Datei
 * (Inhalt, Dateityp in den Metadaten { t }), „meta“ = { at } (Zeitpunkt der Kopie).
 * Live gibt es nur bei laufendem Pi – dann zeigt /live einen Hinweis.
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
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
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

export default {
  async fetch(request, env) {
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
