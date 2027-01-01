/*
 * Öffentliche Turnierseite (ohne Login): Spiele mit Averages, Tabellen, K.-o.-Baum,
 * Bestleistungen und Spieldetails (Highlights).
 */
'use strict';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const SITE = 'Turniere & Statistiken';
let current = null; // () => Promise<Node> – aktuelle Ansicht für die Live-Aktualisierung

const pub = (url) => fetch(url).catch(() => { throw new Error(NO_CONNECTION); }).then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Fehler ${r.status}`); return r.json(); });
// Averages mit Punkt (Nutzerwunsch 13.12.2026: „Average überall mit Punkt“)
const fmt1 = (n) => (n || 0).toFixed(1);
const avg1 = (points, darts) => (darts ? ((points / darts) * 3).toFixed(1) : '–');
const STAGE_TAB = { spiele: 'Spiele', tabelle: 'Tabelle', ko: 'K.O.', trost: 'Trostrunde', statistik: 'Statistik', rekorde: 'Highlights' };

// Am Handy zwischen den Reitern wischen (Nutzerwunsch 20.12.2026): links = nächster, rechts = vorheriger Reiter.
// Nicht in Bereichen, die selbst seitlich scrollen (Statistik-Tabelle, K.-o.-Baum, Reiterleiste), und nicht im Spiel-Fenster.
let tabNav = null; // { id, tabs, tab } des gerade angezeigten Turniers
let swipeDir = 0;
let touch = null;
const scrollsSideways = (el) => {
  for (; el && el !== document.body; el = el.parentElement) {
    const ox = getComputedStyle(el).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 2) return true;
  }
  return false;
};
document.addEventListener('touchstart', (e) => {
  touch = e.touches.length === 1 && !dialog.open && tabNav && !scrollsSideways(e.target)
    ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!touch || !tabNav) return;
  const p = e.changedTouches[0];
  const dx = p.clientX - touch.x;
  const dy = p.clientY - touch.y;
  const quick = Date.now() - touch.t < 700;
  touch = null;
  if (!quick || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const i = tabNav.tabs.indexOf(tabNav.tab) + (dx < 0 ? 1 : -1);
  if (i < 0 || i >= tabNav.tabs.length) return;
  swipeDir = dx < 0 ? 1 : -1;
  location.hash = `#/c/${tabNav.id}/${tabNav.tabs[i]}`;
}, { passive: true });

// Bei neuen Würfen/Ergebnissen still aktualisieren
let t = null;
liveStream({ game: soft, competition: soft, reconnect: soft });
function soft() {
  if (dialog.open || !current || (document.activeElement || {}).tagName === 'SELECT') return; // offene Auswahl nicht wegnehmen
  clearTimeout(t);
  t = setTimeout(async () => {
    const y = window.scrollY;
    try { swapContent(app, await current()); window.scrollTo(0, y); } catch { /* egal */ }
  }, 800);
}

// Adresse: #/c/12/statistik/alle?sort=games&spiel=34 – hinter dem ? stehen Sortierung („-“ davor = umgekehrt) und offenes Spiel
const place = () => { const [path, query] = location.hash.split('?'); return { path: path || '#/', query: new URLSearchParams(query) }; };
/** Adresse der jetzigen Seite mit geändertem Zusatz (null = weglassen). */
function withQuery(key, value, { path, query } = place()) {
  if (value == null) query.delete(key); else query.set(key, value);
  return path + (query.size ? `?${query}` : '');
}
let shownPage = null; // Adresse ohne das offene Spiel: Fenster auf und zu zeichnet die Seite nicht neu
window.addEventListener('hashchange', () => { if (withQuery('spiel', null) === shownPage) syncGame(); else route(); });

async function route() {
  shownPage = withQuery('spiel', null);
  const { path, query } = place();
  statSort = readSort(query.get('sort'));
  const m = path.match(/^#\/c\/(\d+)(?:\/(\w+))?(?:\/(\w+))?/);
  if (!m) tabNav = null;
  const p = path.match(/^#\/p\/(\d+)/);
  const y = path.match(/^#\/jahr(?:\/(\d{4}))?$/);
  current = y ? () => viewYear(Number(y[1])) : p ? () => viewPlayer(Number(p[1])) : path === '#/spieler' ? viewPlayers : path === '#/impressum' ? viewImprint : path === '#/datenschutz' ? viewPrivacy : m ? () => viewCompetition(Number(m[1]), m[2] || 'spiele', m[3]) : viewList;
  try {
    swapContent(app, await current());
    const name = app.querySelector('h1').textContent;
    document.title = name === SITE ? SITE : `${name} – ${SITE}`;
  } catch (e) {
    app.replaceChildren(h('div.card.empty', h('p', e.message), h('button', { type: 'button', style: 'margin-top:1rem', onclick: () => route() }, 'Neu laden')));
  }
  syncGame();
  // Nach dem Wischen: aktiven Reiter sichtbar machen, neuer Inhalt gleitet kurz von der Seite herein
  const on = app.querySelector('.tn-tabs a.on');
  if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  const body = app.querySelector('.tn-body');
  if (swipeDir && body && body.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    body.animate([{ transform: `translateX(${swipeDir * 40}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }
  swipeDir = 0;
}

/** Kopfband in Vereinsblau, auf jeder Seite gleich: Rückweg, Titel, Angaben, rechts eine Zahl, darunter Reiter o. Ä. */
function mast({ back, title, meta, side, extra }) {
  return h('div.tn-mast', back && h('a.tn-back', { href: back[0] }, back[1]),
    h('div.tn-head', h('div', h('h1', title), meta && h('div.tn-meta', meta)), side && h('div.tn-avg', h('span', side[0]), h('b', side[1]))), extra);
}

// ---------------- Übersicht ----------------
async function viewList() {
  const comps = await pub('/api/public/competitions');
  const running = comps.filter((c) => c.status === 'running');
  const done = comps.filter((c) => c.status === 'finished');
  const meta = (c) => [c.kind === 'league' ? 'Liga' : 'Turnier', fmtDate(c.date), c.location].filter(Boolean).join(', ');
  const now = (c) => h('a.tn-item.tn-now', { href: `#/c/${c.id}` }, h('span.badge.live', 'läuft'), h('strong', c.name), h('span.tn-meta', meta(c)),
    c.fixture_count > 0 && h('span.tn-prog', h('span.tn-bar', h('i', { style: `width:${Math.round((c.finished_count / c.fixture_count) * 100)}%` })),
      `${c.finished_count} von ${c.fixture_count} ${c.mode === 'team' ? 'Begegnungen' : 'Spielen'} beendet`));
  const item = (c) => h('a.tn-item', { href: `#/c/${c.id}` },
    h('div', h('strong', c.name), h('div.muted.small-note', meta(c))),
    c.winner && h('div.tn-winner', 'Sieger: ', h('b', c.winner)));
  return h('div.stack',
    mast({ title: SITE, extra: running.length > 0 && h('div.tn-nows', running.map(now)) }),
    done.length > 0 && h('section.card', h('h2', 'Abgeschlossen'), doneComps(done, (list) => list.map(item))),
    comps.length > 0 && h('div.pl-links',
      h('a.card.pl-link', { href: '#/spieler' }, h('h2', 'Spieler'), h('span', 'Average, Bestwerte und Bilanz')),
      h('a.card.pl-link', { href: '#/jahr' }, h('h2', 'Jahresstatistik'), h('span', 'Alle Spieler im Vergleich'))),
    !comps.length && h('div.card.empty', 'Noch keine Turniere.'));
}

// ---------------- Impressum und Datenschutz (Angaben aus Einstellungen → „Impressum und Datenschutz“) ----------------
legalFooter();
/** Gemeinsamer Rahmen: body(l, v) liefert den Text, v(Feld, Name) den Wert oder in der Vorschau „fehlt noch“. */
async function legalPage(title, body) {
  const l = await pub('/api/public/legal');
  const back = ['#/', 'Alle Turniere'];
  if (l.on === false && l.name === undefined) return h('div.stack', mast({ back, title }), h('div.card.empty', 'Hier ist noch nichts eingetragen.'));
  const v = (key, label) => l[key] || h('mark', `${label} fehlt noch`);
  return h('div.stack', mast({ back, title }),
    !l.on && h('div.notice', 'Vorschau: Diese Seite sehen nur Admins. Öffentlich wird sie in der Verwaltung unter Einstellungen.'),
    h('section.card.legal-text', body(l, v)));
}
const lines = (...rows) => h('p', rows.filter(Boolean).flatMap((r, i) => (i ? [h('br'), r] : [r])));
const mailTo = (l, v) => (l.email ? h('a', { href: `mailto:${l.email}` }, l.email) : v('email', 'E-Mail'));
const clubLines = (l, v) => lines(v('name', 'Vereinsname'), v('street', 'Straße und Hausnummer'), v('city', 'PLZ und Ort'));
const contactLines = (l, v) => lines(h('span', 'E-Mail: ', mailTo(l, v)), l.phone && `Telefon: ${l.phone}`);

const viewImprint = () => legalPage('Impressum', (l, v) => [
  l.imprint_url && h('p', 'Es gilt das Impressum unserer Vereinsseite: ', h('a', { href: l.imprint_url }, l.imprint_url)),
  h('h2', 'Anbieter dieser Seite'), clubLines(l, v),
  h('h2', 'Vertreten durch'), h('p', v('board', 'Vertretungsberechtigter Vorstand')),
  h('h2', 'Kontakt'), contactLines(l, v),
  (l.court || l.register) && [h('h2', 'Vereinsregister'), lines(l.court && `Registergericht: ${l.court}`, l.register && `Registernummer: ${l.register}`)],
  l.vat && [h('h2', 'Umsatzsteuer-Identifikationsnummer'), h('p', l.vat)],
  l.editor && [h('h2', 'Verantwortlich für den Inhalt'), h('p', l.editor)],
]);

const viewPrivacy = () => legalPage('Datenschutz', (l, v) => [
  h('p', 'Hier steht, welche Daten wir bei unseren Dartturnieren und auf dieser Seite verarbeiten, wer sie sehen kann und welche Rechte du hast.'),
  h('h2', 'Wer ist verantwortlich?'), clubLines(l, v), h('p', 'Vertreten durch: ', v('board', 'Vertretungsberechtigter Vorstand')), contactLines(l, v),
  l.dpo && h('p', `Datenschutzbeauftragte Person: ${l.dpo}`),
  h('h2', 'Namen, Ergebnisse und Statistiken'),
  h('p', 'Wenn du bei uns mitspielst, speichern wir deinen Namen, deine Spiele mit allen Aufnahmen und die daraus berechneten Werte, zum Beispiel Average, ',
    'Highlights, Platzierungen und Bilanz. Wir brauchen sie, um Turniere und Ligaspiele durchzuführen und über den Spielbetrieb zu berichten.'),
  h('p', l.internet ? 'Diese Angaben sind auf dieser Seite und in der Live-Ansicht im Internet für alle sichtbar, auch ohne Anmeldung.'
    : 'Diese Angaben sind auf dieser Seite und in der Live-Ansicht für alle im Netz des Vereinsheims sichtbar.'),
  h('p', 'Rechtsgrundlage ist unser berechtigtes Interesse an der Durchführung und Darstellung des Spielbetriebs (Art. 6 Abs. 1 Buchst. f DSGVO).'),
  h('p', 'Wir speichern die Ergebnisse, solange wir sie für die Vereinsstatistik brauchen. Möchtest du nicht mehr genannt werden, sag uns Bescheid: ',
    'Wir entfernen dann deinen Namen und deine Statistiken von dieser Seite. Die Spiele selbst bleiben ohne deinen Namen stehen, damit die Tabellen stimmen. ',
    'Du kannst auch von Anfang an unter einem Spitznamen mitspielen.'),
  h('h2', 'Jugendliche unter 16'),
  h('p', 'Bist du unter 16, veröffentlichen wir deinen vollen Namen mit Ergebnissen und Statistiken nur, wenn deine Eltern oder andere Sorgeberechtigte eingewilligt haben ',
    '(Art. 6 Abs. 1 Buchst. a DSGVO). Ohne Einwilligung erscheinst du nur unter einem Spitznamen. Die Einwilligung ist freiwillig und kann jederzeit für die Zukunft ',
    'widerrufen werden, eine kurze Nachricht an ', mailTo(l, v), ' genügt. Was bis dahin veröffentlicht wurde, bleibt rechtmäßig.'),
  l.signup && [h('h2', 'Online-Anmeldung'),
    h('p', 'Meldest du dich online für ein Training oder Turnier an, speichern wir deinen Namen, den Termin und den Zeitpunkt deiner Anmeldung. ',
      'Wer dabei ist, steht für alle sichtbar auf der Anmeldeseite. Die Namen unserer Spieler erscheinen dort außerdem als Vorschläge beim Eintippen.'),
    h('p', 'Rechtsgrundlage ist die Durchführung des Trainings oder Turniers, für das du dich anmeldest (Art. 6 Abs. 1 Buchst. b DSGVO). ',
      'Die Anmeldungen löschen wir etwa ein halbes Jahr nach dem Termin.')],
  h('h2', 'Aufruf dieser Seite'),
  h('p', 'Beim Aufruf überträgt dein Gerät technisch notwendige Daten wie die IP-Adresse, die aufgerufene Adresse und die Art des Browsers. ',
    'Ohne sie kann die Seite nicht angezeigt werden. Wir werten sie nicht aus. Rechtsgrundlage ist unser berechtigtes Interesse an einer funktionierenden und sicheren Seite (Art. 6 Abs. 1 Buchst. f DSGVO).'),
  (l.internet || l.copy) && h('p', 'Die Seite wird über den Dienstleister Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, USA, ausgeliefert. ',
    'Er verarbeitet diese Daten in unserem Auftrag, ', l.copy && 'speichert eine Kopie der Ergebnisse, damit sie auch bei ausgeschaltetem Vereinsrechner erreichbar sind, ',
    'und kann Daten dabei auch in den USA verarbeiten. Grundlage dafür sind das EU-U.S. Data Privacy Framework und die Standardvertragsklauseln der EU (',
    h('a', { href: 'https://www.cloudflare.com/de-de/dpa/', rel: 'noopener' }, 'Vertrag zur Auftragsverarbeitung von Cloudflare'), ').'),
  h('h2', 'Was auf deinem Gerät gespeichert wird'),
  h('p', 'Wir verwenden keine Werbung, keine Besucherzählung und keine Cookies zur Nachverfolgung. Dein Browser merkt sich nur, was du selbst einstellst: ',
    'die helle oder dunkle Ansicht, deinen Namen bei „Wann bin ich dran?“', l.signup && ' und was du zuletzt bei der Anmeldung eingetragen hast', '. ',
    'Du kannst das jederzeit in deinem Browser löschen.'),
  h('h2', 'Deine Rechte'),
  h('p', 'Du kannst Auskunft über deine Daten verlangen, sie berichtigen oder löschen lassen, ihre Verarbeitung einschränken lassen und sie in einem gängigen Format erhalten.'),
  h('p', h('strong', 'Widerspruch: '), 'Soweit wir Daten wegen eines berechtigten Interesses verarbeiten, kannst du dem aus Gründen, die sich aus deiner besonderen Situation ergeben, jederzeit widersprechen. ',
    'Eine kurze Nachricht an ', mailTo(l, v), ' genügt.'),
  h('p', 'Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der des Bundeslands, in dem du wohnst.'),
]);

// ---------------- „Wann bin ich dran?“ (Nutzerwunsch 24.12.2026) ----------------
// Der gewählte Name bleibt auf diesem Handy gespeichert (Spieler-ID).
const ME_KEY = 'dm_me';
// 'aus' = „Nicht anzeigen“ gewählt: dann nur ein kleiner Link unten auf der Turnierseite
let meStore = null; // falls der Browser nichts speichern darf (privater Modus)
const meRaw = () => { try { return localStorage.getItem(ME_KEY); } catch { return meStore; } };
const getMe = () => Number(meRaw()) || null;
function setMe(id) {
  meStore = id ? String(id) : null;
  try { if (id) localStorage.setItem(ME_KEY, id); else localStorage.removeItem(ME_KEY); } catch { /* gilt dann nur, bis die Seite geschlossen wird */ }
  route();
}

/** Was ist für Spieler `me` gerade zu tun? tone: 'now' (jetzt), 'next' (als Nächstes), 'wait' (Pause) */
function myTurn(c, next, me) {
  const games = c.fixtures.filter((f) => f.status !== 'bye').flatMap((f) => f.games);
  const mine = (g) => (g.sides || []).findIndex((s) => s.some((p) => p.id === me));
  const other = (g) => g.names[1 - mine(g)];
  const duel = (g) => `${g.names[0]} gegen ${g.names[1]}`;
  const ready = (g) => g.sides.every((s) => s.length);
  const open = games.filter((g) => ['pending', 'waiting'].includes(g.status) && mine(g) >= 0);
  const at = (board) => (board ? ` an ${board}` : '');
  const plan = (skip) => {
    const list = open.filter((g) => g.id !== skip && ready(g)).map(other);
    return list.length ? `${skip ? 'Danach' : 'Noch'} ${list.length === 1 ? 'ein Spiel' : `${list.length} Spiele`}: gegen ${list.join(', ')}` : null;
  };
  const live = games.find((g) => g.status === 'live' && mine(g) >= 0);
  if (live) return { tone: 'now', title: `Du spielst gerade${at(live.board_name)}`, text: `gegen ${other(live)}`, more: plan() };
  const writing = games.find((g) => g.status === 'live' && g.marker_id === me);
  if (writing) return { tone: 'now', title: `Du schreibst gerade${at(writing.board_name)}`, text: duel(writing), more: plan() };
  // An einem freien Board dran bzw. fest auf ein (noch belegtes) Board gelegt
  const soon = next.map((n) => ({ board: n.board_name, g: games.find((g) => g.id === n.game_id) })).filter((x) => x.g);
  const play = soon.find((x) => mine(x.g) >= 0);
  if (play) return { tone: 'next', title: `Du bist dran: ${play.board}`, text: `gegen ${other(play.g)}`, more: plan(play.g.id) };
  const write = soon.find((x) => x.g.marker_id === me);
  if (write) return { tone: 'next', title: `Du schreibst als Nächstes: ${write.board}`, text: duel(write.g), more: plan() };
  const queued = open.find((g) => g.board_id && ready(g));
  if (queued) return { tone: 'wait', title: `Gleich an ${queued.board_name}`, text: `gegen ${other(queued)}, sobald das Board frei ist`, more: plan(queued.id) };
  if (open.some(ready)) return { tone: 'wait', title: 'Du hast gerade Pause', text: plan() };
  if (open.length) return { tone: 'wait', title: 'Du bist in der nächsten Runde', text: 'Dein Gegner steht noch nicht fest.' };
  if (c.format === 'groups_ko' && c.fixtures.some((f) => f.stage === 'group' && f.status !== 'finished')) {
    return { tone: 'wait', title: 'Deine Gruppenspiele sind fertig', text: 'Wer weiterkommt, steht nach der Gruppenphase fest.' };
  }
  return { tone: 'wait', title: 'Für dich ist gerade kein Spiel offen' };
}

async function meCard(c) {
  if (c.status !== 'running' || meRaw() === 'aus') return null;
  const people = new Map();
  for (const e of c.entrants) for (const [id, name] of [[e.player1_id, e.p1_name], [e.player2_id, e.p2_name]]) if (id) people.set(id, name);
  for (const f of c.fixtures) for (const g of f.games) for (const p of g.sides.flat()) people.set(p.id, p.name);
  for (const [id, name] of people) if (name === 'Gelöschter Spieler') people.delete(id);
  if (!people.size) return null;
  const me = getMe();
  if (!people.has(me)) {
    return h('div.card.me', h('div.me-top', h('span', 'Wann bin ich dran?'), h('button.me-change', { onclick: () => setMe('aus') }, 'Nicht anzeigen')), h('label',
      h('select', { 'aria-label': 'Deinen Namen wählen', onchange: (e) => { e.target.blur(); setMe(Number(e.target.value)); } }, h('option', { value: '' }, 'Deinen Namen wählen'),
        [...people].sort((a, b) => a[1].localeCompare(b[1], 'de')).map(([id, name]) => h('option', { value: id }, name)))));
  }
  const next = await pub('/api/live/next').catch(() => []); // nur Kopie erreichbar (Rechner aus): ohne „als Nächstes“
  const s = myTurn(c, next, me);
  return h(`div.card.me.me-${s.tone}`, { role: 'status' },
    h('div.me-top', h('span', people.get(me)), h('a', { href: `#/p/${me}` }, 'Meine Statistik'), h('button.me-change', { onclick: () => setMe(null) }, 'Anderer Name')),
    h('strong.me-title', s.title), s.text && h('div', s.text), s.more && h('div.me-more', s.more));
}

// ---------------- Spielerseite (Nutzerwunsch 24.12.2026) ----------------
async function viewPlayers() {
  const rows = await pub('/api/public/players');
  return h('div.stack', mast({ back: ['#/', 'Alle Turniere'], title: 'Spieler' }),
    rows.length ? h('div.card', rows.map((p) => h('a.tn-item.pl-item', { href: `#/p/${p.player_id}` }, h('strong', p.name),
      h('span.muted', `${p.games} ${p.games === 1 ? 'Spiel' : 'Spiele'}`), h('span.pl-avg', `Ø ${p.average ? fmt1(p.average) : '–'}`)))) : h('div.card.empty', 'Noch keine gespielten Spiele.'));
}

async function viewPlayer(id) {
  const p = await pub(`/api/public/players/${id}`);
  const s = p.stats;
  const best = p.days.reduce((b, d) => (!b || d.average > b.average ? d : b), null);
  const tile = (label, value, note) => h('div', h('span.muted', label), h('b', value), note && h('span.muted', note));
  return h('div.stack', mast({ back: ['#/spieler', 'Alle Spieler'], title: p.name, meta: s ? `${s.games} Spiele, ${s.won} gewonnen` : 'Noch keine gespielten Spiele',
    side: s && ['Average gesamt', `Ø ${s.darts ? fmt1(s.average) : '–'}`] }),
    s && h('div.card', h('h2', 'Bestwerte'), h('div.pl-best',
      tile('Bester Abend', best ? `Ø ${fmt1(best.average)}` : '–', best && fmtDate(best.day)),
      tile('Höchstes Finish', s.highFinish || '–'), tile('Kürzestes Leg', s.bestLeg ? `${s.bestLeg} Darts` : '–'),
      tile('180er', s.count180), tile('171 bis 179', s.count171), tile('First 9', s.darts ? `Ø ${fmt1(s.first9)}` : '–'))),
    p.days.length > 1 && h('div.card', h('h2', 'Average je Abend'), avgChart(p.days.slice(-20))),
    p.opponents.length > 0 && h('div.card', h('h2', 'Bilanz gegen andere'), h('table.pl-table',
      h('thead', h('tr', h('th', 'Gegner'), h('th.r', 'Bilanz'), h('th.r', 'Legs'))),
      h('tbody', p.opponents.map((o) => h('tr', h('td', h('a', { href: `#/p/${o.player_id}` }, o.name)),
        h('td.r.num', h('strong', p.opponents.some((x) => x.draw) ? `${o.won} : ${o.draw} : ${o.lost}` : `${o.won} : ${o.lost}`)), h('td.r.num', `${o.legsWon} : ${o.legsLost}`))))),
      h('p.muted.small-note', p.opponents.some((x) => x.draw) ? 'Nur Einzel. Gewonnen : unentschieden : verloren.' : 'Nur Einzel. Gewonnen : verloren.')),
    p.competitions.length > 0 && h('div.card', h('h2', 'Turniere und Ligen'), p.competitions.map((c) => h('a.tn-item.pl-item', { href: `#/c/${c.id}` },
      h('strong', c.name), h('span.muted', `${c.won} von ${c.games} gewonnen`), h('span.pl-avg', `Ø ${c.average == null ? '–' : fmt1(c.average)}`)))),
    s && h('p.muted.small-note', 'Gezählt werden Turnier- und Ligaspiele, keine freien Spiele.'));
}

// ---------------- Jahresstatistik (Nutzerwunsch 28.12.2026) ----------------
async function viewYear(wanted) {
  const years = await pub('/api/public/years');
  const year = years.includes(wanted) ? wanted : years[0];
  const rows = year ? await pub(`/api/public/years/${year}`) : [];
  return h('div.stack', mast({ back: ['#/', 'Alle Turniere'], title: year ? `Jahresstatistik ${year}` : 'Jahresstatistik' }),
    years.length > 1 && h('nav.tn-sub', { 'aria-label': 'Jahr wählen' }, years.map((y) => h('a' + (y === year ? '.on' : ''), { href: `#/jahr/${y}${sortQuery()}`, 'aria-current': y === year ? 'page' : null }, y))),
    statsTable(rows, YEAR_COLS, 'Tippe auf eine Spaltenüberschrift zum Sortieren. Gezählt werden alle Turnier- und Ligaspiele des Jahres, keine freien Spiele.'));
}

/** Verlauf des Averages: Linie mit antippbaren Punkten, der gewählte Abend steht darüber. */
function avgChart(days) {
  const vals = days.map((d) => d.average);
  const lo = Math.floor((Math.min(...vals) - 2) / 10) * 10;
  const hi = Math.ceil((Math.max(...vals) + 2) / 10) * 10;
  const x = (i) => ((i + 0.5) / days.length) * 100;
  const y = (v) => 100 - ((v - lo) / (hi - lo)) * 100;
  const step = hi - lo > 40 ? 20 : 10;
  const ticks = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', days.map((d, i) => `${x(i)},${y(d.average)}`).join(' '));
  svg.append(line);
  const read = h('div.ch-read', { 'aria-live': 'polite' });
  const dots = days.map((d, i) => h('button.ch-hit', { style: `left:${x(i)}%;width:${100 / days.length}%`, 'aria-label': `${fmtDate(d.day)}: Average ${fmt1(d.average)}`,
    onclick: () => pick(i), onpointerenter: () => pick(i), onfocus: () => pick(i) }, h('i', { style: `top:${y(d.average)}%` })));
  function pick(i) {
    dots.forEach((b, k) => b.classList.toggle('on', k === i));
    read.replaceChildren(h('b', `Ø ${fmt1(days[i].average)}`), h('span', ` am ${fmtDate(days[i].day)}, ${days[i].games} ${days[i].games === 1 ? 'Spiel' : 'Spiele'}`));
  }
  pick(days.length - 1);
  return h('div.ch', read, h('div.ch-plot', ticks.map((v) => h('div.ch-grid', { style: `top:${y(v)}%` }, h('span', v))), h('div.ch-area', svg, dots)),
    h('div.ch-x', h('span', fmtDate(days[0].day)), h('span', fmtDate(days[days.length - 1].day))));
}

// ---------------- Wettbewerb ----------------
async function viewCompetition(id, tab, sub) {
  const c = await pub(`/api/public/competitions/${id}`);
  const fx = c.fixtures.filter((f) => f.status !== 'bye');
  const games = fx.flatMap((f) => f.games);
  const pts = games.reduce((n, g) => n + g.points1 + g.points2, 0);
  const darts = games.reduce((n, g) => n + g.darts1 + g.darts2, 0);
  const tabs = ['spiele', c.format !== 'ko' && 'tabelle', c.format !== 'roundrobin' && 'ko', c.consolation && 'trost', 'statistik', 'rekorde'].filter(Boolean);
  if (!tabs.includes(tab)) tab = 'spiele';
  tabNav = { id, tabs, tab };
  let body;
  if (tab === 'spiele') body = gamesTab(c, sub);
  else if (tab === 'tabelle') body = tablesTab(c);
  else if (tab === 'ko') body = bracketTab(c, 'ko');
  else if (tab === 'trost') body = bracketTab(c, 'consolation');
  else if (tab === 'statistik') body = await statsTab(c, sub);
  else body = await recordsTab(c, sub);
  return h('div.stack',
    mast({ back: ['#/', 'Alle Turniere'], title: c.name, meta: [c.kind === 'league' ? 'Liga' : 'Turnier', fmtDate(c.date), c.location].filter(Boolean).join(', '),
      side: ['Event-Average', `Ø ${avg1(pts, darts)}`],
      extra: h('nav.tn-tabs', { 'aria-label': 'Ansicht wählen' }, tabs.map((k) => h('a' + (k === tab ? '.on' : ''), { href: `#/c/${c.id}/${k}`, 'aria-current': k === tab ? 'page' : null }, STAGE_TAB[k]))) }),
    tab === 'spiele' && podiumCard(c),
    await meCard(c),
    h('div.tn-body', body),
    c.status === 'running' && meRaw() === 'aus' && h('button.me-change.me-back', { onclick: () => { setMe(null); window.scrollTo(0, 0); } }, 'Wann bin ich dran?'));
}

/** Plätze 1 bis 3, sobald der Wettbewerb beendet ist. */
function podiumCard(c) {
  if (!(c.podium || []).length) return null;
  return h('ol.card.pod', { 'aria-label': 'Endstand' }, c.podium.map((p) => h(`li.pod-${p.place}`,
    h('span.pod-no', p.place), h('span.pod-name', p.place === 1 && h('span.pod-label', 'Sieger'), h('b', p.names.join(' und '))))));
}

/** Spielzeile: Name, Average und Legs in festen Spalten, Sieger fett. Laufende Spiele als kleine Anzeigetafel mit Board. */
function gameRow(g, no) {
  const live = g.status === 'live';
  const played = live || g.status === 'finished';
  const side = (i) => h('div.tg-side' + (g.winner_side === i ? '.win' : g.winner_side === 1 - i ? '.lose' : ''),
    h('span.tg-name', h('span.tg-n', g.names[i]), hlMark(g, i)),
    played && h('span.tg-avg', avg1(g[`points${i + 1}`], g[`darts${i + 1}`])),
    h('span.tg-legs', played ? g[`legs${i + 1}`] : ''));
  return h('button.tg' + (live ? '.live' : ''), { onclick: () => played && openGame(g.id), disabled: !played, 'data-fkey': `g${g.id}` },
    live ? h('span.tg-top', h('b', g.board_name || 'Ohne Board'), h('span', g.label), h('span.badge.live', 'live')) : h('span.tg-no', no),
    h('div.tg-main', side(0), side(1)),
    !live && h('div.tg-info', played ? statsIcon() : h('span.tg-open', 'offen')));
}

/** Text eines Highlights: „180“, „Highfinish 121“, „Shortleg 15 Darts“ … */
function hlText(e) {
  if (e.kind === 'highscore') return String(e.value);
  if (e.kind === 'highfinish') return `Highfinish ${e.value}`;
  if (e.kind === 'bullfinish') return `Bullfinish ${e.value}`;
  return `Shortleg ${e.value} Darts`;
}

/** Kleiner Stern hinter dem Namen, wenn diese Seite im Spiel ein Highlight hatte (Anzahl ab 2). */
function hlMark(g, side) {
  const list = (g && g.highlights || []).filter((e) => e.side === side);
  if (!list.length) return null;
  const text = list.map(hlText).join(', ');
  return h('span.hl', { title: text, 'aria-label': `Highlight: ${text}` }, starSvg(), list.length > 1 && h('span.hl-n', list.length));
}

function starSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const star = document.createElementNS(ns, 'path');
  star.setAttribute('d', 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z');
  svg.append(star);
  return svg;
}

/** Statistik-Symbol (Balkendiagramm) als kleine runde Schaltfläche. */
function statsIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [x, y, hgt] of [[4, 13, 7], [10, 8, 12], [16, 4, 16]]) {
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', 4); r.setAttribute('height', hgt); r.setAttribute('rx', 1.2);
    svg.append(r);
  }
  return h('span.tg-stats', { title: 'Statistik anzeigen' }, svg);
}

/**
 * Alle Spiele in Abschnitten: laufende zuerst, dann die K.-o.-Runden (neueste oben), dann Gruppen bzw. Liga.
 * K.-o.-Spiele erscheinen, sobald beide Gegner feststehen. sub: Gruppennummer, 'ko', 'trost' oder 'alle'.
 */
function gamesTab(c, sub) {
  const groupFx = c.fixtures.filter((f) => f.stage === 'group' || f.stage === 'league')
    .sort((a, b) => a.round - b.round || (a.group_no || 0) - (b.group_no || 0) || a.position - b.position);
  const groups = [...new Set(groupFx.map((f) => f.group_no).filter(Boolean))].sort((a, b) => a - b);
  const koFx = (stage) => c.fixtures.filter((f) => f.stage === stage && f.status !== 'bye' && f.entrant1_id && f.entrant2_id);
  const filter = groups.includes(Number(sub)) ? Number(sub) : ['ko', 'trost'].includes(sub) ? sub : null;
  const sections = [];
  const add = (title, fixtures) => {
    const rows = fixtures.flatMap((f) => f.games).map((g, i) => ({ g, no: i + 1, title }));
    if (rows.length) sections.push({ title, rows });
  };
  for (const [key, stage] of [['ko', 'ko'], ['trost', 'consolation']]) {
    if (filter && filter !== key) continue;
    const list = koFx(stage).sort((a, b) => a.position - b.position);
    const rounds = c.rounds[stage] || 0;
    for (let r = rounds; r >= 1; r--) {
      add([stage === 'consolation' && 'Trostrunde', roundName(r, rounds)].filter(Boolean).join(', '), list.filter((f) => f.round === r && !f.is_third));
      if (r === rounds) add('Spiel um Platz 3', list.filter((f) => f.is_third));
    }
  }
  if (!filter || typeof filter === 'number') {
    add(filter ? `Gruppe ${groupLetter(filter)}` : groups.length ? 'Gruppenphase' : 'Alle Spiele', groupFx.filter((f) => !filter || f.group_no === filter));
  }
  // Laufende Spiele nach oben holen, damit man am Handy nicht danach suchen muss
  const live = sections.flatMap((s) => s.rows.filter((x) => x.g.status === 'live'));
  for (const s of sections) s.rows = s.rows.filter((x) => x.g.status !== 'live');
  const shown = [live.length && { title: 'Läuft gerade', rows: live.map((x) => ({ ...x, no: '' })) }, ...sections].filter((s) => s && s.rows.length);
  const chip = (key, label) => h('a' + ((filter || 'alle') === key ? '.on' : ''), { href: `#/c/${c.id}/spiele/${key}`, 'aria-current': (filter || 'alle') === key ? 'page' : null }, label);
  return h('div.stack',
    groups.length > 1 && h('nav.tn-sub', chip('alle', 'Alle'), groups.map((n) => chip(n, `Gruppe ${groupLetter(n)}`)),
      koFx('ko').length > 0 && chip('ko', 'K.O.'), koFx('consolation').length > 0 && chip('trost', 'Trostrunde')),
    shown.length ? h('div.tg-secs', shown.map((s) => h('section.tg-sec' + (s.rows.length === 1 ? '.one' : '') + (s.rows[0].g.status === 'live' ? '.now' : ''), shown.length > 1 && h('h2', s.title), h('div.card.tg-list', s.rows.map((x) => gameRow(x.g, x.no))))))
      : h('div.card.empty', 'Noch keine Spiele.'),
    typeof filter === 'number' && c.groups && h('div.card', h('h2', 'Tabelle'), standings(c.groups.find((x) => x.group_no === filter)?.standings || [], c, c.qualifiers)));
}

function tablesTab(c) {
  if (c.groups) {
    return h('div.stack', c.groups.map((g) => h('div.card', h('h2', g.name), standings(g.standings, c, c.qualifiers))));
  }
  return h('div.card', h('h2', 'Tabelle'), standings(c.standings || [], c, 0));
}

function standings(rows, c, qualifiers) {
  const team = c.mode === 'team';
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', 'Pl.'), h('th', team ? 'Mannschaft' : 'Spieler'), h('th.r', 'Sp'),
      h('th.r', 'Pkt'), h('th.r', 'Legs'), h('th.r', 'Ø'))),
    h('tbody', rows.map((r, i) => h('tr' + (r.withdrawn ? '.out' : qualifiers && i < qualifiers ? '.qual' : ''),
      h('td.num', `${i + 1}.`), h('td.st-name', h('strong', r.name), r.withdrawn && h('span.out-tag', 'zurückgezogen'), r.byH2h && h('span.muted', ' (dV)')), h('td.r.num', r.played),
      h('td.r.num', h('strong', `${r.points}:${r.played * 2 - r.points}`)), h('td.r.num', `${r.legsFor}:${r.legsAgainst}`),
      h('td.r.num', avg1(r.average * 1, 3))))),
  ), rows.some((r) => r.byH2h) && h('p.muted.small-note', 'dV: Bei Punkt- und Leg-Gleichstand entscheidet der direkte Vergleich, danach der Average.'));
}

function bracketTab(c, stage) {
  const fx = c.fixtures.filter((f) => f.stage === stage);
  const rounds = c.rounds[stage] || 0;
  if (!fx.length) return h('div.card.empty', 'Noch kein K.O.-Baum.');
  const cell = (f, n) => {
    const g = f.games[0];
    const played = g && (g.status === 'live' || g.status === 'finished');
    const name = f[`name${n}`] || (f[`src${n}`] === 'BYE' ? '(Freilos)' : f[`placeholder${n}`] || 'offen');
    const won = f.winner_entrant_id && f.winner_entrant_id === f[`entrant${n}_id`];
    // Freilos: kein Ergebnis anzeigen
    const score = played && f.status !== 'bye' ? f[`score${n}`] : '';
    return h('div.kb-row' + (won ? '.win' : f.status === 'finished' ? '.lose' : ''),
      h('span.kb-who', h('span.kb-name', name), hlMark(g, n - 1)),
      // Spalte immer anlegen, damit das Ergebnis rechts in seinem Kästchen bleibt
      h('span.kb-avg', played && f.status !== 'bye' && c.mode !== 'team' ? `Ø ${avg1(g[`points${n}`], g[`darts${n}`])}` : ''),
      h('span.kb-score', score));
  };
  const match = (f) => {
    const g = f.games[0];
    const played = g && (g.status === 'live' || g.status === 'finished');
    if (f.status === 'bye') return h('div.kb-match.kb-bye', h('span.kb-name', f[`name${f.src1 === 'BYE' ? 2 : 1}`] || f[`placeholder${f.src1 === 'BYE' ? 2 : 1}`] || 'offen'), h('span', 'Freilos'));
    return h('button.kb-match' + (g && g.status === 'live' ? '.live' : ''), { onclick: () => played && openGame(g.id), disabled: !played, 'data-fkey': `g${g?.id}` },
      cell(f, 1), cell(f, 2));
  };
  // Raster: Überschriften, darunter je Runde gleich hohe Fächer (so steht jede Paarung mittig zwischen ihren beiden Vorspielen,
  // die Linien zeichnet turnier.css), Spiel um Platz 3 unter dem Finale
  const third = fx.filter((f) => f.is_third);
  const numbers = Array.from({ length: rounds }, (_, r) => r + 1);
  return h('div.card', h('div.kb', { style: `--rounds: ${rounds}` },
    numbers.map((r) => h('h2', roundName(r, rounds))),
    numbers.map((r) => h('div.kb-round', fx.filter((f) => f.round === r && !f.is_third).sort((a, b) => a.position - b.position).map((f) => h('div.kb-cell', match(f))))),
    third.length > 0 && h('div.kb-third', h('h2', 'Spiel um Platz 3'), third.map(match))));
}

// ---------------- Statistik (Rangliste) ----------------
const STAT_COLS = [
  { key: 'average', label: 'Ø', fmt: (v) => v.toFixed(1), desc: true },
  { key: 'games', label: 'Spiele', desc: true },
  { key: 'won', label: 'Gew.', desc: true },
  { key: 'count180', label: '180', desc: true },
  { key: 'count171', label: '171+', desc: true },
  { key: 'highFinish', label: 'High-Finish', fmt: (v) => v || '–', desc: true },
  { key: 'bestLeg', label: 'Bestes Leg', fmt: (v) => v || '–', desc: false },
  { key: 'first9', label: 'First 9', fmt: (v) => v.toFixed(1), desc: true },
  { key: 'checkoutRate', label: 'Checkout', fmt: (v, r) => (r.attempts ? `${v.toFixed(1).replace('.', ',')} %` : '–'), desc: true },
];
// Jahresstatistik: dazu die Abende, an denen jemand geworfen hat
const YEAR_COLS = [STAT_COLS[0], { key: 'days', label: 'Abende', desc: true }, ...STAT_COLS.slice(1)];
let statSort = { key: 'average', desc: true };
/** Sortierung steht in der Adresse, damit sie Neuladen und Verschicken übersteht: „games“, „-games“ = umgekehrt. */
function readSort(text) {
  const key = (text || '').replace(/^-/, '');
  const col = YEAR_COLS.find((x) => x.key === key) || YEAR_COLS[0];
  return { key: col.key, desc: (text || '').startsWith('-') ? !col.desc : col.desc };
}
function sortText() {
  const normal = YEAR_COLS.find((x) => x.key === statSort.key).desc === statSort.desc;
  return statSort.key === 'average' && normal ? null : (normal ? '' : '-') + statSort.key;
}
const sortQuery = () => (sortText() ? `?sort=${sortText()}` : '');

async function statsTab(c, phase) {
  phase = ['gruppe', 'ko'].includes(phase) ? phase : 'alle';
  const rows = await pub(`/api/public/competitions/${c.id}/stats?phase=${phase}`);
  const phases = [['alle', 'Alle Spiele'], c.format !== 'ko' && ['gruppe', c.format === 'roundrobin' ? 'Liga' : 'Gruppenphase'], c.format !== 'roundrobin' && ['ko', 'K.O.']].filter(Boolean);
  return h('div.stack',
    phases.length > 1 && h('nav.tn-sub', phases.map(([k, l]) => h('a' + (k === phase ? '.on' : ''), { href: `#/c/${c.id}/statistik/${k}${sortQuery()}`, 'aria-current': k === phase ? 'page' : null }, l))),
    statsTable(rows, STAT_COLS, 'Tippe auf eine Spaltenüberschrift zum Sortieren. Im Doppel zählen Aufnahmen für den Spieler, der geworfen hat.'));
}

/** Sortierbare Rangliste je Spieler (Statistik eines Turniers und Jahresstatistik). */
function statsTable(rows, cols, note) {
  if (!cols.some((x) => x.key === statSort.key)) statSort = { key: 'average', desc: true };
  const col = cols.find((x) => x.key === statSort.key);
  const val = (r) => (r[col.key] == null ? (statSort.desc ? -Infinity : Infinity) : r[col.key]);
  const sorted = [...rows].sort((a, b) => (statSort.desc ? val(b) - val(a) : val(a) - val(b)) || b.average - a.average || a.name.localeCompare(b.name, 'de'));
  const sortBy = (x) => {
    statSort = { key: x.key, desc: statSort.key === x.key ? !statSort.desc : x.desc };
    history.replaceState(history.state, '', withQuery('sort', sortText()));
    route();
  };
  return rows.length ? h('div.card.st-card', h('div.st-wrap', h('table.st-table',
    h('thead', h('tr', h('th.st-fix', 'Pl.'), h('th.st-fix.st-fix2', 'Spieler'),
      cols.map((x) => h('th.r.st-sort' + (statSort.key === x.key ? '.on' : ''), { onclick: () => sortBy(x), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(x); } }, tabindex: 0, 'data-fkey': x.key, title: 'Sortieren', 'aria-sort': statSort.key === x.key ? (statSort.desc ? 'descending' : 'ascending') : null },
        x.label, statSort.key === x.key ? (statSort.desc ? ' ▼' : ' ▲') : '')))),
    h('tbody', sorted.map((r, i) => h('tr',
      h('td.num.st-fix', `${i + 1}.`), h('td.st-fix.st-fix2', h('a.pl-name', { href: `#/p/${r.player_id}` }, r.name)),
      cols.map((x) => h('td.r.num' + (statSort.key === x.key ? '.on' : ''), x.fmt ? x.fmt(r[x.key], r) : r[x.key]))))))),
  h('p.muted', { style: 'font-size:.8rem;margin:.6rem 0 0' }, note))
    : h('div.card.empty', 'Noch keine gespielten Spiele.');
}

// ---------------- Highlights (früher „Bestleistungen“) ----------------
/** Name als Knopf, damit die Zeile auch mit der Tastatur aufgeht (den Klick wertet die ganze Zeile aus). */
const rowBtn = (text) => h('button.row-btn', { type: 'button', title: 'Spiel anzeigen' }, text);

async function recordsTab(c, sub) {
  const r = await pub(`/api/public/competitions/${c.id}/records`);
  // 180 und 171–177 sind getrennte Kategorien (wie bei 3K, Nutzerwunsch)
  r.max180 = (r.highscore || []).filter((e) => e.value === 180);
  r.hs171 = (r.highscore || []).filter((e) => e.value < 180);
  const byPlayer = sub === 'spieler';
  const sections = [
    { key: 'shortgame', title: 'Shortgame „9 – 18“', unit: 'Darts' },
    { key: 'max180', title: '180', unit: '' },
    { key: 'hs171', title: 'Highscore „171 – 177“', unit: '' },
    { key: 'highfinish', title: 'Highfinish ab 100', unit: '' },
    { key: 'bullfinish', title: 'Bullfinish', unit: '' },
  ];
  const nav = h('nav.tn-sub',
    h('a' + (!byPlayer ? '.on' : ''), { href: `#/c/${c.id}/rekorde`, 'aria-current': !byPlayer ? 'page' : null }, 'Nach Highlight-Art'),
    h('a' + (byPlayer ? '.on' : ''), { href: `#/c/${c.id}/rekorde/spieler`, 'aria-current': byPlayer ? 'page' : null }, 'Nach Spieler'));
  if (!byPlayer) {
    return h('div.stack', nav, h('div.rec-grid', sections.map((s) => {
      // gleiche Werte eines Spielers zusammenfassen (Anzahl)
      const rows = [];
      for (const e of r[s.key]) {
        const same = rows.find((x) => x.name === e.name && x.value === e.value);
        if (same) same.count++; else rows.push({ ...e, count: 1 });
      }
      rows.sort((a, b) => (s.key === 'shortgame' ? a.value - b.value : b.value - a.value) || b.count - a.count || a.name.localeCompare(b.name, 'de'));
      return h('div.card.rec',
        h('h2', s.title),
        rows.length ? h('table', h('thead', h('tr', h('th', 'Name'), h('th.r', `Anzahl (${r[s.key].length})`), s.key !== 'max180' && h('th.r', 'Wert'))),
          h('tbody', rows.map((e) => h('tr', { class: 'clickable', onclick: () => openGame(e.game_id) },
            h('td', rowBtn(e.name)), h('td.r.num', e.count), s.key !== 'max180' && h('td.r.num', h('strong', `${e.value}${s.unit ? ' ' + s.unit : ''}`))))))
          : h('p.muted', 'Noch keine.'));
    })));
  }
  const players = new Map();
  for (const s of sections) for (const e of r[s.key]) {
    if (!players.has(e.name)) players.set(e.name, []);
    players.get(e.name).push({ ...e, title: s.title, unit: s.unit });
  }
  const list = [...players].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'de'));
  return h('div.stack', nav, list.length ? list.map(([name, items]) => h('div.card.rec',
    h('h2', name, h('span.muted', { style: 'font-size:.85rem;margin-left:.5rem' }, `${items.length} Highlight${items.length > 1 ? 's' : ''}`)),
    h('table', h('tbody', items.map((e) => h('tr', { class: 'clickable', onclick: () => openGame(e.game_id) },
      h('td', rowBtn(e.title)), h('td.r.num', h('strong', `${e.value}${e.unit ? ' ' + e.unit : ''}`)))))))) : h('div.card.empty', 'Noch keine Highlights.'));
}

// ---------------- Spieldetails (Highlights) ----------------
// Das offene Spiel steht in der Adresse: Man kann es verschicken, und „Zurück“ schließt nur das Fenster.
let openedHere = false; // aus der Seite geöffnet (sonst über einen Link gekommen, dann gibt es kein „Zurück“ zur Seite)
let shownGame = null;
function openGame(id) { openedHere = true; location.hash = withQuery('spiel', id); }

async function syncGame() {
  const id = Number(place().query.get('spiel')) || null;
  if (!id) { shownGame = null; if (dialog.open) dialog.close(); return; }
  if (dialog.open && shownGame === id) return;
  try { await showGame(id); } catch (e) { toast(e.message); gameClosed(); }
}
function gameClosed() {
  shownGame = null;
  if (!place().query.has('spiel')) { openedHere = false; return; }
  if (openedHere) { openedHere = false; history.back(); } else history.replaceState(null, '', withQuery('spiel', null));
}
dialog.addEventListener('close', gameClosed);

async function showGame(id) {
  const g = await pub(`/api/public/games/${id}`);
  if (Number(place().query.get('spiel')) !== id) return; // inzwischen zurückgegangen
  shownGame = id;
  const st = g.state;
  const [p0, p1] = st.players;
  const row = (label, f, hi) => h('tr', h('td.num', { class: hi && hi(0) ? 'best' : '' }, f(p0)), h('td.muted', label), h('td.num', { class: hi && hi(1) ? 'best' : '' }, f(p1)));
  const better = (key, low) => (i) => { const a = st.players[i][key]; const b = st.players[1 - i][key]; return a != null && a !== 0 && (b == null || (low ? a < b : a > b)); };
  const legs = g.legs.filter((l) => l.winner != null || l.visits.length);
  // Average eines Spielers in einem Leg (Bust zählt 0 Punkte, Ausbullen 0 Darts)
  const legAvg = (l, i) => {
    const vs = l.visits.filter((v) => v.slot === i);
    const d = vs.reduce((n, v) => n + v.darts, 0);
    return d ? fmt1((vs.reduce((n, v) => n + (v.bust || v.bull ? 0 : v.score), 0) / d) * 3) : '–';
  };
  dialog.replaceChildren(closeX(() => dialog.close()), h('div.gd',
    h('div.row.spread', h('div.muted', [g.competition_name || 'Freies Spiel', g.label !== 'Freies Spiel' && g.label, g.board_name].filter(Boolean).join(', '))),
    h('div.gd-score',
      h('div' + (st.winner === 0 ? '.win' : ''), g.names[0]),
      h('div.gd-legs', `${p0.legsWon} : ${p1.legsWon}`),
      h('div' + (st.winner === 1 ? '.win' : ''), g.names[1])),
    g.marker_name && h('div.muted', { style: 'text-align:center;margin-top:-.4rem' }, `Schreiber: ${g.marker_name}`),
    // Highlights des Spiels je Spieler (gleiche Zeichen wie in der Spieleliste)
    (g.highlights || []).length > 0 && h('div.gd-hl', [...new Set(g.highlights.map((e) => e.name))].map((name) =>
      h('div', h('span.hl', starSvg()), h('b', name), ': ', g.highlights.filter((e) => e.name === name).map(hlText).join(', ')))),
    h('table.gd-stats', h('tbody',
      row('Ø 3-Dart', (p) => fmt1(p.average), better('average')),
      row('Ø First 9', (p) => fmt1(p.first9Average), better('first9Average')),
      row('180', (p) => p.count180, better('count180')),
      row('171+', (p) => p.count171, better('count171')),
      row('140+', (p) => p.count140),
      row('100+', (p) => p.count100),
      row('Höchstes Finish', (p) => p.highestFinish || '–', better('highestFinish')),
      row('Checkout', (p) => `${p.checkouts}/${p.checkoutAttempts}`),
      row('Bestes Leg', (p) => (p.bestLeg ? `${p.bestLeg} Darts` : '–'), better('bestLeg', true)),
      row('Darts gesamt', (p) => p.dartsThrown))),
    h('h3', { style: 'margin-top:1rem' }, 'Legs'),
    legs.map((l) => h('details.gd-leg',
      h('summary',
        h('span', `Leg ${l.number}`),
        l.winner != null
          ? h('span', h('b', g.names[l.winner]), l.bull ? ', per Ausbullen' : `, ${l.darts[l.winner]} Darts, Finish ${l.finish}${l.bullFinish ? ' (Bull)' : ''}`)
          : h('span.muted', 'läuft'),
        h('span.gd-leg-avg', { title: 'Average in diesem Leg' }, `Ø ${legAvg(l, 0)} : ${legAvg(l, 1)}`)),
      h('div.gd-visits', [0, 1].map((i) => h('div',
        h('div.muted', { style: 'font-size:.8rem;margin-bottom:.2rem' }, g.names[i] + (l.starter === i ? ', Anwurf' : '') + `, Ø ${legAvg(l, i)}`),
        l.visits.filter((v) => v.slot === i).map((v) => h('div.gd-visit' + (v.bust ? '.bust' : '') + (v.score >= 171 ? '.max' : '') + (v.remaining === 0 ? '.fin' : ''),
          h('span', v.bull ? 'Ausbullen' : v.score), h('span.muted', v.remaining))))))))));
  if (!dialog.open) dialog.showModal();
}

// Erst ganz am Ende starten: vorher sind die mit let/const angelegten Werte oben noch nicht da (Seite blieb sonst leer)
route();
