/* Verwaltung: Übersicht, Spieler, Mannschaften, Boards, Turniere & Ligen, Benutzer. */
'use strict';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
let currentView = null;

const routes = [
  [/^$/, viewDashboard],
  [/^players$/, viewPlayers],
  [/^teams$/, viewTeams],
  [/^boards$/, viewBoards],
  [/^competitions$/, viewCompetitions],
  [/^competitions\/(\d+)$/, viewCompetition],
  [/^users$/, viewUsers],
];
userMenu(document.getElementById('user'));

let lastPath = null;
async function render() {
  const path = location.hash.replace(/^#\/?/, '');
  // Gleiche Seite neu aufbauen (z. B. nach dem Speichern): aufgeklappte Spielelisten und Scrollposition behalten
  const samePage = path === lastPath;
  lastPath = path;
  const y = window.scrollY;
  const openDetails = samePage ? [...app.querySelectorAll('details[open]')].map((d) => d.dataset.key) : [];
  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === path.split('/')[0]);
  });
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      currentView = () => fn(...m.slice(1));
      try {
        app.replaceChildren(await fn(...m.slice(1)));
        if (samePage) {
          openDetails.forEach((k) => { const d = app.querySelector(`details[data-key="${k}"]`); if (d) d.open = true; });
          window.scrollTo(0, y);
        }
      } catch (e) {
        app.replaceChildren(h('div.empty', e.message));
      }
      return;
    }
  }
  app.replaceChildren(h('div.empty', 'Seite nicht gefunden.'));
}
window.addEventListener('hashchange', render);
render();

// Bei Änderungen (z. B. von den Tablets) automatisch aktualisieren
let refreshTimer = null;
function softRefresh() {
  if (dialog.open || document.activeElement?.matches('input, select, textarea')) return;
  // Teilnehmer-Auswahl im Entwurf nicht neu laden – sonst gehen schnelle Klicks verloren
  if (app.querySelector('.seed-list')) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    // erneut prüfen: Die Teilnehmer-Auswahl kann inzwischen geöffnet worden sein
    if (!currentView || dialog.open || app.querySelector('.seed-list')) return;
    const y = window.scrollY;
    const openDetails = [...app.querySelectorAll('details[open]')].map((d) => d.dataset.key);
    try {
      app.replaceChildren(await currentView());
      openDetails.forEach((k) => { const d = app.querySelector(`details[data-key="${k}"]`); if (d) d.open = true; });
      window.scrollTo(0, y);
    } catch { /* ignorieren */ }
  }, 400);
}
liveStream({ game: softRefresh, competition: softRefresh, boards: softRefresh, reconnect: softRefresh });

function openDialog(content, wide = false) {
  dialog.classList.toggle('wide', !!wide);
  dialog.classList.toggle('xl', wide === 'xl');   // Spielbericht: fast bildschirmbreit
  dialog.replaceChildren(closeX(closeDialog), content);
  dialog.showModal();
}
function closeDialog() { dialog.close(); }
dialog.addEventListener('close', () => softRefresh());

function formData(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return data;
}

/** „Best of 5“; Wert = Legs zum Sieg, 0 = Best of 2 (Unentschieden möglich). */
const boLabel = (l) => (l === 0 ? 'Best of 2' : `Best of ${l * 2 - 1}`);
const boShort = (l) => (l === 0 ? 'Bo2' : `Bo${l * 2 - 1}`);
const BO_VALUES = (withBo2) => (withBo2 ? [1, 0, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6, 7]);

/** Auswahl „Best of 1 … Best of 13“ (mit withBo2 auch „Best of 2“); Wert = Legs zum Sieg. */
function bestOfSelect(name, value, disabled, withBo2) {
  return select(name, value, BO_VALUES(withBo2).map((l) => [l, boLabel(l)]), disabled);
}

function select(name, value, options, disabled) {
  return h('select', { name, disabled }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
}

const KIND = { tournament: 'Turnier', league: 'Liga' };
const MODE = { single: 'Einzel', double: 'Doppel', team: 'Mannschaft' };
const FORMAT = { ko: 'K.-o.-System', roundrobin: 'Jeder gegen jeden', groups_ko: 'Gruppenphase + K.-o.' };
const CSTATUS = { draft: 'Entwurf', running: 'läuft', finished: 'abgeschlossen' };
const cBadge = (s) => h('span.badge' + (s === 'running' ? '.pending' : s === 'finished' ? '.finished' : ''), CSTATUS[s]);

// =====================================================================
// Übersicht
// =====================================================================
async function viewDashboard() {
  const [players, comps, boards, live] = await Promise.all([api('GET', '/api/players'), api('GET', '/api/competitions'), api('GET', '/api/boards'), api('GET', '/api/live')]);
  const running = comps.filter((c) => c.status === 'running');
  return h('div.stack',
    h('h1', 'Übersicht'),
    // Kennzahlen wie im Vereinsheft: große Zahlen, durch feine Linien getrennt
    h('div.figures',
      statCard('Spieler', players.length, '#/players'),
      statCard('Laufende Wettbewerbe', running.length, '#/competitions'),
      statCard('Spiele live', live.live.length, '/live'),
      statCard('Boards', boards.length, '#/boards'),
    ),
    h('div.card',
      h('div.row.spread', h('h2', 'Boards'), h('a', { href: '#/boards' }, 'Zum Spielaufruf')),
      boards.length ? boardStatusGrid(boards) : h('p.muted', 'Noch keine Boards angelegt. ', h('a', { href: '#/boards' }, 'Boards anlegen')),
    ),
    h('div.card',
      h('h2', 'Laufende Turniere & Ligen'),
      running.length ? competitionTable(running) : h('p.muted', 'Keine laufenden Wettbewerbe.'),
    ),
    h('div.card',
      h('h2', 'Letzte Ergebnisse'),
      live.recent.length ? h('div.matches', live.recent.slice(0, 8).map((g) => gameRow(g, { boards }))) : h('p.muted', 'Noch keine Ergebnisse.'),
    ),
  );
}

function statCard(label, value, href) {
  return h('a.figure', { href }, h('span.figure-value', value), h('span.figure-label', label));
}

function boardStatusGrid(boards) {
  return h('div.board-grid', boards.map((b) => h('div.board-card' + (b.live ? '.busy' : ''),
    h('div.row.spread', h('strong', b.name), b.live ? statusBadge('live') : h('span.badge.finished', 'frei')),
    b.live
      ? h('div', h('div', `${b.live.names[0]} vs ${b.live.names[1]}`), h('div.muted', { style: 'font-size:.8rem' }, `Legs ${b.live.legs1}:${b.live.legs2}, ${b.live.competition_name || 'Freies Spiel'}`))
      : h('div.muted', { style: 'font-size:.85rem' }, 'kein laufendes Spiel'),
    b.queue.length > 0 && h('div.muted', { style: 'font-size:.8rem;margin-top:.25rem' },
      `Als Nächstes: ${b.queue[0].names.join(' vs ')}${b.queue.length > 1 ? ` (+${b.queue.length - 1})` : ''}`),
  )));
}

// =====================================================================
// Spieler
// =====================================================================
async function viewPlayers() {
  const players = await api('GET', '/api/players');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Spieler'), h('button.primary', { onclick: () => playerDialog() }, '+ Spieler anlegen')),
    h('div.card',
      players.length ? h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Name'), h('th', 'Spitzname'), h('th', 'Mannschaft'), h('th.r', 'Spiele'), h('th.r', 'Siege'), h('th.r', 'Ø Einzel'), h('th'))),
        h('tbody', players.map((p) => h('tr',
          h('td', h('strong', p.name)), h('td', p.nickname || '–'), h('td', p.teams || p.club || '–'),
          h('td.r.num', p.played), h('td.r.num', p.won), h('td.r.num', fmtAvg(p.average)),
          h('td.r', h('div.row', { style: 'justify-content:flex-end;gap:.4rem' },
            h('button.small', { onclick: () => playerDialog(p) }, 'Bearbeiten'),
            h('button.small.danger', { onclick: () => deletePlayer(p) }, 'Löschen'))),
        ))),
      )) : h('div.empty', 'Noch keine Spieler angelegt.'),
    ),
  );
}

function playerDialog(p = {}) {
  const form = h('form',
    h('h2', p.id ? 'Spieler bearbeiten' : 'Neuer Spieler'),
    h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: p.name || '', required: true, autofocus: true })),
    h('div.fields',
      h('div.field', h('label', 'Spitzname'), h('input', { name: 'nickname', value: p.nickname || '' })),
      h('div.field', h('label', 'Verein'), h('input', { name: 'club', value: p.club || '' })),
    ),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(p.id ? 'PUT' : 'POST', p.id ? `/api/players/${p.id}` : '/api/players', formData(form));
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

async function deletePlayer(p) {
  if (!confirm(`${p.name} wirklich löschen?`)) return;
  try { await api('DELETE', `/api/players/${p.id}`); render(); } catch (e) { toast(e.message); }
}

// =====================================================================
// Mannschaften
// =====================================================================
async function viewTeams() {
  const teams = await api('GET', '/api/teams');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Mannschaften'), h('button.primary', { onclick: () => teamDialog() }, '+ Mannschaft anlegen')),
    teams.length ? h('div.grid', teams.map((t) => h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, t.name), h('span.muted', t.short_name || '')),
      h('p.muted', { style: 'margin:.4rem 0' }, `${t.players.length} Spieler`),
      h('div', { style: 'font-size:.9rem;min-height:2.6em' }, t.players.map((p) => p.name).join(', ') || h('span.muted', 'Noch keine Spieler')),
      h('div.row', { style: 'gap:.4rem;margin-top:.8rem' },
        h('button.small', { onclick: () => teamDialog(t) }, 'Bearbeiten'),
        h('button.small.danger', { onclick: () => deleteTeam(t) }, 'Löschen')),
    ))) : h('div.card.empty', 'Noch keine Mannschaften. Mannschaften werden für Mannschafts-Ligen und -Turniere benötigt.'),
  );
}

async function teamDialog(t = {}) {
  const players = await api('GET', '/api/players');
  const chosen = new Set((t.players || []).map((p) => p.id));
  const form = h('form',
    h('h2', t.id ? 'Mannschaft bearbeiten' : 'Neue Mannschaft'),
    h('div.fields',
      h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: t.name || '', required: true, autofocus: true })),
      h('div.field', h('label', 'Kürzel'), h('input', { name: 'short_name', value: t.short_name || '', maxlength: 8 })),
    ),
    h('label', 'Kader'),
    players.length ? h('div.pick', players.map((p) => h('label',
      h('input', { type: 'checkbox', checked: chosen.has(p.id), onchange: (e) => (e.target.checked ? chosen.add(p.id) : chosen.delete(p.id)) }), p.name)))
      : h('p.muted', 'Bitte zuerst Spieler anlegen.'),
    h('div.row', { style: 'justify-content:flex-end;margin-top:1rem' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(t.id ? 'PUT' : 'POST', t.id ? `/api/teams/${t.id}` : '/api/teams', { ...formData(form), playerIds: [...chosen] });
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form, true);
}

async function deleteTeam(t) {
  if (!confirm(`Mannschaft ${t.name} löschen?`)) return;
  try { await api('DELETE', `/api/teams/${t.id}`); render(); } catch (e) { toast(e.message); }
}

// =====================================================================
// Boards & Spielaufruf
// =====================================================================
/** Fernseher: Link für Ligaspiele (3K Live), erscheint auf der Fernseher-Startseite /tv. */
function tvCard(tv) {
  const url = h('input', { type: 'url', placeholder: 'https://live.3k-darts.com/…', value: tv.extern_url || '' });
  const label = h('input', { type: 'text', maxlength: 40, placeholder: 'Ligaspiel (3K Live)', value: tv.extern_url ? tv.extern_label : '' });
  // Häkchen aus (Nutzerwunsch 15.12.2026): keine Auswahl am Fernseher, /tv zeigt sofort die Turnier-Live-Ansicht
  const on = h('input', { type: 'checkbox', checked: !!tv.extern_on });
  const fields = h('div.grid', { style: 'grid-template-columns:2fr 1fr;gap:.6rem;align-items:end' },
    h('label', 'Link für Ligaspiele', url),
    h('label', 'Name auf dem Knopf', label));
  const sync = () => { url.disabled = label.disabled = !on.checked; fields.style.opacity = on.checked ? '' : '.5'; };
  on.addEventListener('change', sync);
  sync();
  const save = async () => {
    try {
      await api('PUT', '/api/settings/tv', { extern_on: on.checked, extern_url: url.value, extern_label: label.value });
      toast('Gespeichert – der Fernseher übernimmt den Link sofort', true);
    } catch (e) { toast(e.message); }
  };
  return h('div.card',
    h('div.row.spread', h('h2', { style: 'margin:0' }, 'Fernseher'), h('a', { href: '/tv', target: '_blank' }, 'Fernseher-Startseite öffnen')),
    h('p.muted', 'Am Fernseher ', h('strong', '/tv'), ' öffnen: Dort wählt man mit der Maus zwischen unserer Turnier-Live-Ansicht und den ',
      'Ligaspielen. Für Ligaspiele hier den Link der externen Live-Seite eintragen, z. B. die Vereinsseite bei 3K Live ',
      '(auf live.3k-darts.com euren Verein oder eure Liga öffnen und die Adresse aus der Adresszeile kopieren).'),
    h('label.check', { style: 'margin:.2rem 0 .8rem' }, on, ' Ligaspiel-Live am Fernseher anbieten (z. B. 3K). Ohne Häkchen zeigt der Fernseher sofort die Turnier-Live-Ansicht.'),
    fields,
    h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, h('button.primary', { onclick: save }, 'Speichern')));
}

/** Internetadresse für Live und Statistiken (QR-Code auf den Tablets zeigt dann dorthin). */
function publicUrlCard(tv) {
  const url = h('input', { type: 'url', placeholder: 'https://dart.meinverein.de', value: tv.public_url || '' });
  const save = async () => {
    try {
      const r = await api('PUT', '/api/settings/public', { public_url: url.value });
      url.value = r.public_url || '';
      toast(r.public_url ? 'Gespeichert – die QR-Codes zeigen jetzt auf die Internetadresse' : 'Gespeichert – die QR-Codes zeigen wieder auf die Adresse im Vereinsheim', true);
    } catch (e) { toast(e.message); }
  };
  return h('div.card',
    h('h2', { style: 'margin:0' }, 'Von außen erreichbar'),
    h('p.muted', 'Sind Live und Statistiken auch über das Internet erreichbar (z. B. per Cloudflare-Tunnel), hier die Adresse ',
      'eintragen. Die QR-Codes auf den Tablets zeigen dann dorthin und funktionieren auch im Gastnetz und mit mobilen Daten. ',
      'Leer lassen = QR-Code zeigt auf die Adresse im Vereinsheim.'),
    h('label', 'Internetadresse', url),
    h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, h('button.primary', { onclick: save }, 'Speichern')));
}

/**
 * Kopie der Statistiken bei Cloudflare: Ist der Vereinsrechner aus, zeigt die Internetadresse die letzte Kopie.
 * Einmal einrichten mit einem API-Schlüssel, danach lädt der Rechner die Kopie automatisch hoch.
 */
function kopieCard(tv) {
  const box = h('div.card', h('h2', { style: 'margin:0' }, 'Kopie bei Cloudflare'));
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const busy = (btn, text) => { btn.disabled = true; btn.textContent = text; };
  const show = (...kids) => box.replaceChildren(box.firstChild, ...kids.filter(Boolean)); // replaceChildren nie false/null geben
  const draw = (st) => {
    const intro = h('p.muted', 'Ist der Vereinsrechner aus, sind Tabellen und Statistiken unter der Internetadresse trotzdem erreichbar: ',
      'Cloudflare zeigt dann die letzte Kopie. Live gibt es nur, solange der Rechner läuft. Die Kopie wird automatisch ',
      'etwa eine Minute nach jeder Änderung hochgeladen.');
    if (!st.configured) {
      const token = h('input', { type: 'password', autocomplete: 'off', placeholder: 'API-Schlüssel von Cloudflare einfügen' });
      const go = h('button.primary', {
        onclick: async () => {
          busy(go, 'Wird eingerichtet …');
          try { draw(await api('POST', '/api/settings/kopie', { token: token.value })); toast('Eingerichtet – die Kopie ist bei Cloudflare', true); } catch (e) { toast(e.message); draw(await api('GET', '/api/settings/kopie')); }
        },
      }, 'Einrichten');
      show(intro,
        !tv.public_url && h('p', { style: 'color:var(--color-next)' }, 'Zuerst oben die Internetadresse eintragen und speichern.'),
        h('ol.muted', { style: 'margin:.2rem 0 .8rem;padding-left:1.2rem;line-height:1.6' },
          h('li', 'Bei Cloudflare anmelden, oben rechts auf das Profil tippen, dann „My Profile“, „API Tokens“ und „Create Token“.'),
          h('li', 'Bei der Vorlage „Edit Cloudflare Workers“ auf „Use template“ tippen.'),
          h('li', 'Unter „Permissions“ mit „Add more“ eine Zeile ergänzen: „Zone“, „Zone“, „Read“.'),
          h('li', 'Unter „Account Resources“ euer Konto und unter „Zone Resources“ eure Domain wählen, dann „Continue to summary“ und „Create Token“.'),
          h('li', 'Den angezeigten Schlüssel kopieren, hier einfügen und „Einrichten“ antippen.')),
        h('label', 'API-Schlüssel', token),
        st.error && h('p', { style: 'color:var(--color-live)' }, st.error),
        h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, go));
      return;
    }
    const now = h('button', {
      onclick: async () => {
        busy(now, 'Wird hochgeladen …');
        try { draw(await api('POST', '/api/settings/kopie/upload')); toast('Kopie hochgeladen', true); } catch (e) { toast(e.message); draw(await api('GET', '/api/settings/kopie')); }
      },
    }, 'Jetzt hochladen');
    const off = h('button.danger', {
      onclick: async () => {
        if (!confirm('Kopie bei Cloudflare ausschalten? Ist der Vereinsrechner aus, ist die Internetadresse dann nicht mehr erreichbar.')) return;
        try { const r = await api('DELETE', '/api/settings/kopie'); if (r.warning) toast(r.warning); else toast('Ausgeschaltet', true); draw(r); } catch (e) { toast(e.message); }
      },
    }, 'Ausschalten');
    show(intro,
      h('p', 'Eingerichtet für ', h('strong', st.host), '. ',
        st.last_upload ? `Zuletzt hochgeladen: ${when(st.last_upload)} (${Math.max(1, Math.round(st.size / 1024))} KB).` : 'Noch nichts hochgeladen.'),
      st.error && h('p', { style: 'color:var(--color-live)' }, `Letzter Fehler: ${st.error}`),
      h('div.row', { style: 'justify-content:flex-end;gap:.5rem;margin-top:.6rem' }, off, now));
  };
  api('GET', '/api/settings/kopie').then(draw).catch((e) => box.append(h('p', e.message)));
  return box;
}

/** Online-Anmeldung zum Training: Seite bei Cloudflare, der Pi legt am Trainingstag das Turnier an. */
const WEEKDAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
function signupCard() {
  const box = h('div.card', h('h2', { style: 'margin:0' }, 'Online-Anmeldung zum Training'));
  const show = (...kids) => box.replaceChildren(box.firstChild, ...kids.filter(Boolean)); // replaceChildren nie false/null geben
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const draw = (st, comps) => {
    const on = h('input', { type: 'checkbox', checked: st.on });
    const weekday = h('select', WEEKDAY_NAMES.map((n, i) => h('option', { value: i, selected: i === st.weekday }, n)));
    const code = h('input', { type: 'text', value: st.code || '', placeholder: 'leer = ohne Code', autocomplete: 'off' });
    const template = h('select', h('option', { value: '' }, 'zuletzt angelegtes Turnier'),
      comps.filter((c) => c.mode === 'single' && c.kind === 'tournament').map((c) => h('option', { value: c.id, selected: c.id === st.template }, c.name)));
    const save = async () => {
      try {
        const r = await api('PUT', '/api/settings/anmeldung', { on: on.checked, weekday: weekday.value, code: code.value, template: template.value || null });
        toast(r.on ? 'Gespeichert – die Anmeldeseite ist in etwa einer Minute aktuell' : 'Gespeichert', true);
        draw(r, comps);
      } catch (e) { toast(e.message); }
    };
    const fetchNow = async () => {
      try {
        const r = await api('POST', '/api/settings/anmeldung/import');
        toast(r.skipped ? `Nichts abgeholt (${r.skipped})` : `Abgeholt: ${r.count} Zusagen`, true);
        draw(r, comps);
      } catch (e) { toast(e.message); }
    };
    show(
      h('p.muted', 'Spieler melden sich unter der Internetadresse für das nächste Training an, auch wenn der Vereinsrechner aus ist. ',
        'Am Trainingstag legt der Rechner beim Hochfahren das Turnier „Training TT.MM.JJJJ“ mit den Einstellungen der Vorlage an, ',
        'legt neue Namen als Spieler an und trägt alle Zusagen als Teilnehmer ein. Danach nur noch prüfen und „Auslosen & Spielplan erstellen“.'),
      !st.kopie && h('p', { style: 'color:var(--color-next)' }, 'Zuerst oben die Kopie bei Cloudflare einrichten – die Anmeldung läuft dort.'),
      h('label.check', { style: 'margin:.4rem 0 .6rem' }, on, 'Online-Anmeldung eingeschaltet'),
      h('div.fields',
        h('div.field', h('label', 'Trainingstag'), weekday),
        h('div.field', h('label', 'Vereins-Code (freiwillig)'), code)),
      h('div.field', h('label', 'Einstellungen übernehmen von'), template),
      st.url && h('p', 'Link für die Gruppe: ', h('a', { href: st.url, target: '_blank', rel: 'noopener' }, st.url)),
      st.last_import && h('p.muted', `Zuletzt abgeholt: ${when(st.last_import)}, ${st.count} Zusagen.`),
      st.error && h('p', { style: 'color:var(--color-live)' }, `Letzter Fehler: ${st.error}`),
      h('div.row', { style: 'justify-content:flex-end;gap:.5rem;margin-top:.6rem' },
        st.on && h('button', { onclick: fetchNow }, 'Anmeldungen jetzt holen'),
        h('button.primary', { onclick: save }, 'Speichern')),
      st.on && st.kopie && signupList());
  };
  Promise.all([api('GET', '/api/settings/anmeldung'), api('GET', '/api/competitions')])
    .then(([st, comps]) => draw(st, comps)).catch((e) => box.append(h('p', e.message)));
  return box;
}

/** Wer fürs nächste Training dabei ist, mit „Entfernen“ (z. B. Spaß-Einträge, doppelte Namen). */
function signupList() {
  const box = h('div.signup-list', h('p.muted', 'Anmeldungen werden geladen …'));
  const dayLabel = (d) => { const [y, m, t] = d.split('-'); return `${WEEKDAY_NAMES[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${t}.${m}.${y}`; };
  const draw = (r) => {
    const n = r.list.length;
    box.replaceChildren(
      h('h3', `Dabei am ${dayLabel(r.date)}`),
      h('p.muted', n ? `${n} ${n === 1 ? 'Anmeldung' : 'Anmeldungen'}.` : 'Noch keine Anmeldungen.'),
      n > 0 && h('ul.signup-rows', r.list.map((x) => h('li',
        h('span.signup-name', x.name),
        h('button.small', { onclick: () => remove(x) }, 'Entfernen')))));
  };
  const remove = async (x) => {
    if (!confirm(`${x.name} aus der Anmeldung entfernen? Der Eintrag verschwindet auch auf der Anmeldeseite und aus dem Training.`)) return;
    try { draw(await api('POST', '/api/settings/anmeldung/remove', { key: x.key })); toast(`${x.name} entfernt`, true); } catch (e) { toast(e.message); }
  };
  api('GET', '/api/settings/anmeldung/list').then(draw).catch((e) => box.replaceChildren(h('p', { style: 'color:var(--color-live)' }, e.message)));
  return box;
}

/** Automatisches Update beim Hochfahren (deploy/auto-update.sh): Version, letzter Lauf, ein-/ausschalten. */
function updateCard() {
  const box = h('div.card', h('h2', { style: 'margin:0' }, 'Updates'));
  const day = (iso) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const show = (...kids) => box.replaceChildren(box.firstChild, ...kids.filter(Boolean)); // replaceChildren nie false/null geben
  const draw = (st) => {
    const version = h('p', 'Läuft gerade: Version ', h('strong', st.version || 'unbekannt'), st.date ? ` vom ${day(st.date)}` : '', '.');
    if (!st.installed) {
      show(version, h('p.muted', 'Das automatische Update ist auf diesem Rechner noch nicht eingerichtet. Einmalig am Vereinsrechner im ',
        'Programmordner ausführen: ', h('code', 'sudo ./deploy/autoupdate-setup.sh')));
      return;
    }
    const toggle = h(st.enabled ? 'button.danger' : 'button.primary', {
      onclick: async () => {
        if (st.enabled && !confirm('Automatisches Update ausschalten? Neue Versionen kommen dann nur noch mit ./deploy/update.sh auf den Rechner.')) return;
        try { draw(await api('PUT', '/api/settings/update', { enabled: !st.enabled })); toast(st.enabled ? 'Automatisches Update ist aus' : 'Automatisches Update ist an', true); } catch (e) { toast(e.message); }
      },
    }, st.enabled ? 'Ausschalten' : 'Einschalten');
    const last = st.last;
    show(version,
      h('p.muted', st.enabled
        ? 'Bei jedem Hochfahren schaut der Rechner, ob es eine neue Version gibt, und spielt sie ein. Startet sie nicht, läuft die bisherige weiter. Während des Spielbetriebs wird nichts verändert.'
        : 'Das automatische Update ist ausgeschaltet. Neue Versionen kommen nur mit ./deploy/update.sh auf den Rechner.'),
      last && h('p', { style: last.result === 'fehler' ? 'color:var(--color-live)' : '' }, `Letztes Hochfahren (${when(last.at)}): ${last.message}`),
      h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, toggle));
  };
  api('GET', '/api/settings/update').then(draw).catch((e) => box.append(h('p', e.message)));
  return box;
}

async function viewBoards() {
  const [boards, games, players, tv] = await Promise.all([api('GET', '/api/boards'), api('GET', '/api/games?status=pending,waiting,live'), api('GET', '/api/players'), api('GET', '/api/public/tv')]);
  const open = games.filter((g) => g.status !== 'live');
  const busy = new Set(games.filter((g) => g.status === 'live').flatMap((g) => g.sides.flat().map((p) => p.id)));
  return h('div.stack',
    h('div.row.spread', h('h1', 'Boards'), h('button.primary', { onclick: () => boardDialog() }, '+ Board anlegen')),
    h('p.muted', { style: 'margin-top:-.5rem' }, 'Jedes Tablet wird beim ersten Öffnen des Scorers einem Board zugeordnet. ',
      'Hier kannst du Spiele gezielt auf Boards legen – oder die Tablets holen sich das nächste freie Spiel selbst.'),
    boards.length ? h('div.card', boardStatusGrid(boards),
      h('div.row', { style: 'gap:.4rem;margin-top:.8rem;flex-wrap:wrap' }, boards.map((b) => h('span.row', { style: 'gap:.2rem' },
        h('button.small', { onclick: () => boardDialog(b) }, `${b.name} bearbeiten`),
        h('button.small.danger', { onclick: () => deleteBoard(b) }, '×')))))
      : h('div.card.empty', 'Noch keine Boards angelegt.'),
    tvCard(tv),
    publicUrlCard(tv),
    kopieCard(tv),
    signupCard(),
    h('div.card',
      h('h2', 'Spielaufruf'),
      open.length ? h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Spiel'), h('th', 'Wettbewerb'), h('th', 'Schreiber'), h('th', 'Board'))),
        h('tbody', open.map((g) => {
          const b = g.sides.flat().some((p) => busy.has(p.id));
          return h('tr',
            h('td', h('strong', `${g.names[0]} vs ${g.names[1]}`), b && h('span.badge', { style: 'margin-left:.4rem' }, 'Spieler im Spiel'),
              g.needs_lineup && h('span.badge.pending', { style: 'margin-left:.4rem' }, 'Aufstellung fehlt')),
            h('td.muted', [g.competition_name || 'Freies Spiel', g.is_team && `${g.team1_name} – ${g.team2_name}`, g.label !== 'Freies Spiel' && g.label].filter(Boolean).join(', ')),
            h('td', g.is_team ? g.marker_name : g.fixture_id ? markerSelect(g, players) : h('span.muted', '–')),
            h('td', boardSelect(g, boards)));
        })),
      )) : h('p.muted', 'Keine offenen Spiele.'),
      idleFriendlies(open),
    ),
    updateCard(),
  );
}

/** Knopf „Offene freie Spiele löschen“: freie Spiele, in denen noch nicht geworfen wurde. */
function idleFriendlies(open) {
  const idle = open.filter((g) => !g.fixture_id).length;
  if (!idle) return null;
  const run = async () => {
    if (!confirm(`${idle} offene${idle === 1 ? 's' : ''} freie${idle === 1 ? 's' : ''} Spiel${idle === 1 ? '' : 'e'} ohne Wurf löschen? Angefangene und beendete Spiele bleiben.`)) return;
    try { const r = await api('POST', '/api/games/cleanup-friendly'); toast(`${r.deleted} freie Spiele gelöscht`, true); render(); } catch (e) { toast(e.message); }
  };
  return h('div.row', { style: 'justify-content:space-between;align-items:center;gap:.6rem;margin-top:.8rem;flex-wrap:wrap' },
    h('span.muted', `${idle} freie${idle === 1 ? 's' : ''} Spiel${idle === 1 ? '' : 'e'} ohne Wurf`),
    h('button.small.danger', { type: 'button', onclick: run }, 'Offene freie Spiele löschen'));
}

function boardSelect(g, boards) {
  return h('select.board-sel', {
    onchange: async (e) => {
      try { await api('PUT', `/api/games/${g.id}/board`, { board_id: e.target.value || null, force: true }); toast('Board zugewiesen', true); } catch (err) { toast(err.message); e.target.value = g.board_id || ''; }
    },
  }, h('option', { value: '' }, '– kein Board –'), boards.map((b) => h('option', { value: b.id, selected: b.id === g.board_id }, b.name)));
}

/** Schreiber ändern (Admin). „automatisch“ = wieder nach den Regeln einteilen. */
function markerSelect(g, players) {
  const own = new Set(g.sides.flat().map((p) => p.id));
  return h('select.board-sel', {
    title: g.marker_locked ? 'von Hand gesetzt' : 'automatisch eingeteilt',
    onchange: async (e) => {
      try { await api('PUT', `/api/games/${g.id}/marker`, { player_id: e.target.value || null }); toast('Schreiber gespeichert', true); } catch (err) { toast(err.message); }
    },
  },
  h('option', { value: '' }, g.marker_locked ? 'automatisch' : `auto: ${g.marker_name || '–'}`),
  players.filter((p) => !own.has(p.id)).map((p) => h('option', { value: p.id, selected: g.marker_locked && p.id === g.marker_id }, p.name)));
}

function boardDialog(b = {}) {
  const form = h('form',
    h('h2', b.id ? 'Board bearbeiten' : 'Neues Board'),
    h('div.fields',
      h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: b.name || '', placeholder: 'z. B. Board 1', required: true, autofocus: true })),
      h('div.field', h('label', 'Sortierung'), h('input', { type: 'number', name: 'sort', value: b.sort ?? 0 })),
    ),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(b.id ? 'PUT' : 'POST', b.id ? `/api/boards/${b.id}` : '/api/boards', formData(form));
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

async function deleteBoard(b) {
  if (!confirm(`${b.name} löschen? Zugewiesene Spiele verlieren ihr Board.`)) return;
  try { await api('DELETE', `/api/boards/${b.id}`); render(); } catch (e) { toast(e.message); }
}

// =====================================================================
// Wettbewerbe
// =====================================================================
async function viewCompetitions() {
  const comps = await api('GET', '/api/competitions');
  return h('div.stack',
    h('div.row.spread', h('h1', 'Turniere & Ligen'),
      h('div.row', { style: 'gap:.5rem' },
        h('button.primary', { onclick: () => competitionDialog({ kind: 'tournament' }) }, '+ Turnier'),
        h('button.primary', { onclick: () => competitionDialog({ kind: 'league' }) }, '+ Liga'))),
    h('div.card', comps.length ? competitionTable(comps) : h('div.empty', 'Noch keine Turniere oder Ligen angelegt.')),
  );
}

function competitionTable(comps) {
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', 'Name'), h('th', 'Art'), h('th', 'Modus'), h('th', 'Datum'), h('th.r', 'Teilnehmer'), h('th.r', 'Fortschritt'), h('th', 'Status'))),
    h('tbody', comps.map((c) => h('tr',
      h('td', h('a', { href: `#/competitions/${c.id}` }, h('strong', c.name))),
      h('td', `${KIND[c.kind]}, ${MODE[c.mode]}`), h('td', FORMAT[c.format]),
      h('td', fmtDate(c.date) || '–'), h('td.r.num', c.entrant_count),
      h('td.r.num', c.fixture_count ? `${c.finished_count}/${c.fixture_count}` : '–'),
      h('td', cBadge(c.status)),
    ))),
  ));
}

async function competitionDialog(c) {
  const boards = await api('GET', '/api/boards').catch(() => []);
  const locked = c.status && c.status !== 'draft';
  const isLeague = c.kind === 'league';
  const v = (k, d) => (c[k] ?? d);
  const fields = {};
  const fld = (key, label, el) => (fields[key] = h('div.field', h('label', label), el));
  const form = h('form',
    h('h2', c.id ? 'Bearbeiten' : isLeague ? 'Neue Liga' : 'Neues Turnier'),
    h('input', { type: 'hidden', name: 'kind', value: c.kind }),
    h('div.field', h('label', 'Name *'), h('input', { name: 'name', value: v('name', ''), required: true, autofocus: true })),
    h('div.fields',
      h('div.field', h('label', isLeague ? 'Saisonstart' : 'Datum'), h('input', { type: 'date', name: 'date', value: v('date', '') })),
      h('div.field', h('label', 'Ort'), h('input', { name: 'location', value: v('location', '') })),
    ),
    // Boards: auf welchen Boards dieser Wettbewerb gespielt wird (auch nach dem Start änderbar)
    boards.length > 1 && h('div.field',
      h('label', 'Gespielt wird auf'),
      h('div.row.board-pick', { style: 'gap:1rem;flex-wrap:wrap' }, boards.map((b) => h('label.check',
        h('input', { type: 'checkbox', 'data-board': b.id, checked: !c.boards || c.boards.includes(b.id) }), b.name))),
      h('p.muted', { style: 'font-size:.82rem;margin:.2rem 0 0' }, isLeague
        ? 'Mannschaften spielen auf den ersten beiden gewählten Boards im Wechsel. Andere Boards bekommen keine Spiele dieser Liga.'
        : 'Nur auf diesen Boards werden die Spiele als nächstes Spiel angezeigt, z. B. wenn ihr nur wenige seid.')),
    locked && h('p.muted', 'Nach dem Start können nur Name, Datum, Ort und Boards geändert werden.'),
    h('div.fields',
      fld('mode', 'Spielart', select('mode', v('mode', 'single'), [['single', 'Einzel'], ['double', 'Doppel'], ['team', 'Mannschaft']], locked)),
      !isLeague && fld('format', 'Modus', select('format', v('format', 'ko'), [['ko', FORMAT.ko], ['groups_ko', FORMAT.groups_ko], ['roundrobin', FORMAT.roundrobin]], locked)),
    ),
    h('div.fields',
      fld('groups_count', 'Anzahl Gruppen', h('input', { type: 'number', name: 'groups_count', min: 1, max: 32, value: v('groups_count', 2), disabled: locked })),
      fld('qualifiers', 'Weiter pro Gruppe', h('input', { type: 'number', name: 'qualifiers', min: 1, max: 16, value: v('qualifiers', 2), disabled: locked })),
    ),
    fld('game_schema', 'Spiele pro Begegnung (E = Einzel, D = Doppel, in Reihenfolge)',
      h('input', { name: 'game_schema', value: v('game_schema', 'EEEEDDEEEE'), disabled: locked, placeholder: 'z. B. EEEEDDEEEE' })),
    h('div.fields',
      h('div.field', h('label', 'Spiel'), select('start_score', v('start_score', 501), [[301, '301'], [501, '501'], [701, '701']], locked)),
      fld('legs_to_win', isLeague ? 'Modus' : 'Gruppenphase / Jeder gegen jeden', bestOfSelect('legs_to_win', v('legs_to_win', 2), locked, !isLeague)),
      !isLeague && fld('ko_legs_to_win', 'K.-o.-Runde', bestOfSelect('ko_legs_to_win', v('ko_legs_to_win', 3), locked)),
    ),
    !isLeague && (fields.ko_late = h('div.fields',
      h('div.field', h('label', 'Mehr Legs ab …'), select('ko_late_from', v('ko_late_from', ''), [['', '– nein –'], [3, 'Achtelfinale'], [2, 'Viertelfinale'], [1, 'Halbfinale'], [0, 'Finale']], locked)),
      h('div.field.late-legs', h('label', 'dann'), bestOfSelect('ko_late_legs', v('ko_late_legs', 3), locked)))),
    h('div.fields',
      h('div.field', h('label', 'Ausbullen ab (Darts je Spieler und Leg)'),
        select('bull_after', v('bull_after', ''), [['', 'nie'], [30, '30 Darts'], [45, '45 Darts'], [60, '60 Darts'], [75, '75 Darts'], [90, '90 Darts']], locked))),
    h('div.row', { style: 'gap:1.5rem;margin-bottom:.8rem' },
      h('label.check', h('input', { type: 'checkbox', name: 'double_out', checked: v('double_out', 1) !== 0, disabled: locked }), 'Double Out'),
      isLeague && h('label.check', h('input', { type: 'checkbox', name: 'double_round', checked: !!v('double_round', 0), disabled: locked }), 'Hin- und Rückrunde'),
      !isLeague && (fields.third_place = h('label.check', h('input', { type: 'checkbox', name: 'third_place', checked: !!v('third_place', 0), disabled: locked }), 'Spiel um Platz 3')),
      !isLeague && (fields.consolation = h('label.check', h('input', { type: 'checkbox', name: 'consolation', checked: !!v('consolation', 0), disabled: locked }), 'Trostrunde'))),
    h('p.muted.hint-consolation', { style: 'font-size:.82rem;margin-top:-.4rem' }),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  // Felder je nach Auswahl ein-/ausblenden
  const sync = () => {
    const mode = form.elements.mode.value;
    const format = isLeague ? 'roundrobin' : form.elements.format.value;
    fields.groups_count.hidden = fields.qualifiers.hidden = format !== 'groups_ko';
    fields.game_schema.hidden = mode !== 'team';
    if (fields.ko_legs_to_win) fields.ko_legs_to_win.hidden = format === 'roundrobin';
    if (fields.ko_late) {
      fields.ko_late.hidden = format === 'roundrobin';
      fields.ko_late.querySelector('.late-legs').hidden = form.elements.ko_late_from.value === '';
    }
    if (fields.legs_to_win) fields.legs_to_win.querySelector('label').textContent = isLeague ? 'Modus' : format === 'groups_ko' ? 'Gruppenphase' : 'Modus';
    if (fields.consolation) fields.consolation.hidden = format === 'roundrobin';
    if (fields.third_place) fields.third_place.hidden = format === 'roundrobin';
    // Best of 2 (Unentschieden) nur in Gruppenphase / Jeder gegen jeden mit Einzel oder Doppel
    const bo2 = form.elements.legs_to_win.querySelector('option[value="0"]');
    if (bo2) {
      bo2.hidden = bo2.disabled = format === 'ko' || mode === 'team';
      if (bo2.disabled && form.elements.legs_to_win.value === '0') form.elements.legs_to_win.value = '2';
    }
    form.querySelector('.hint-consolation').textContent = format === 'roundrobin' || !form.elements.consolation?.checked ? ''
      : format === 'ko' ? 'Trostrunde: Die Verlierer der ersten K.-o.-Runde spielen ein eigenes K.-o.-Turnier.'
        : 'Trostrunde: Wer in der Gruppenphase ausscheidet, spielt ein eigenes K.-o.-Turnier.';
  };
  form.addEventListener('change', sync);
  sync();
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const data = formData(form);
      const picks = [...form.querySelectorAll('input[data-board]')];
      if (picks.length) {
        const on = picks.filter((x) => x.checked).map((x) => Number(x.dataset.board));
        if (!on.length) { toast('Bitte mindestens ein Board auswählen.'); return; }
        data.boards = on;
      }
      const saved = await api(c.id ? 'PUT' : 'POST', c.id ? `/api/competitions/${c.id}` : '/api/competitions', data);
      closeDialog();
      const target = `#/competitions/${saved.id}`;
      // Bei neuer Adresse zeichnet hashchange die Seite – nicht doppelt rendern
      if (location.hash !== target) location.hash = target; else render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form, true);
}

async function deleteCompetition(c) {
  if (!confirm(`„${c.name}“ inklusive aller Spiele löschen?`)) return;
  try { await api('DELETE', `/api/competitions/${c.id}`); location.hash = '#/competitions'; } catch (e) { toast(e.message); }
}

function groupBestOf(c, groupNo) {
  const g = c.fixtures.find((f) => f.stage === 'group' && f.group_no === groupNo && f.games.length);
  return g ? (g.games[0].draw_ok ? 'Best of 2' : boLabel(g.games[0].legs_to_win)) : '';
}

const LATE_ROUND = { 0: 'Finale', 1: 'Halbfinale', 2: 'Viertelfinale', 3: 'Achtelfinale' };
/** „K.-o. Bo3, ab Halbfinale Bo5“ */
function koLegsLabel(c) {
  const base = `K.-o. Bo${c.ko_legs_to_win * 2 - 1}`;
  return c.ko_late_from != null && c.ko_late_legs ? `${base}, ab ${LATE_ROUND[c.ko_late_from]} Bo${c.ko_late_legs * 2 - 1}` : base;
}

/** „3er-Gruppe Bo5, 4er-Gruppe Bo3“ bzw. „Gruppe Bo5“ */
function groupLegsLabel(c) {
  const sizes = [...new Set(c.entrants.map((e) => e.group_no).filter(Boolean))]
    .map((g) => c.entrants.filter((e) => e.group_no === g).length);
  const uniq = [...new Set(sizes)].sort((a, b) => a - b);
  const legsFor = (size) => c.group_legs?.[size] ?? c.legs_to_win;
  if (uniq.length < 2 && !(uniq[0] && c.group_legs?.[uniq[0]] != null)) return `Gruppe ${boShort(c.legs_to_win)}`;
  return uniq.map((s) => `${s}er-Gruppe ${boShort(legsFor(s))}`).join(', ');
}

async function viewCompetition(id) {
  const [c, boards] = await Promise.all([api('GET', `/api/competitions/${id}`), api('GET', '/api/boards')]);
  const settings = [MODE[c.mode], FORMAT[c.format], c.start_score, c.double_out ? 'Double Out' : 'Single Out',
    c.format === 'roundrobin' ? boLabel(c.legs_to_win) : c.format === 'ko' ? koLegsLabel(c)
      : `${groupLegsLabel(c)} / ${koLegsLabel(c)}`,
    c.mode === 'team' && `${c.game_schema.length} Spiele (${c.game_schema})`,
    c.bull_after && `Ausbullen ab ${c.bull_after} Darts`,
    c.boards && `nur ${boards.filter((b) => c.boards.includes(b.id)).map((b) => b.name).join(', ')}`,
    c.third_place && 'mit Spiel um Platz 3', c.consolation && 'mit Trostrunde', c.double_round && 'Hin- & Rückrunde'].filter(Boolean);
  const header = h('div.card',
    h('div.row.spread',
      h('div',
        h('div.muted', [KIND[c.kind], fmtDate(c.date), c.location].filter(Boolean).join(', ')),
        h('h1', { style: 'margin:.2rem 0' }, c.name),
        h('div.muted', settings.join(', ')),
      ),
      h('div.row', { style: 'gap:.5rem' },
        cBadge(c.status),
        c.status === 'running' && h('button.small', { onclick: () => withdrawDialog(c) }, 'Rückzug'),
        h('button.small', { onclick: () => competitionDialog(c) }, 'Bearbeiten'),
        h('button.small.danger', { onclick: () => deleteCompetition(c) }, 'Löschen')),
    ),
  );
  if (c.status === 'draft') return h('div.stack', h('a', { href: '#/competitions' }, 'Zurück zur Liste'), header, await entrantsEditor(c));

  const ctx = { c, boards };
  const body = [];
  const champion = (stage) => {
    const f = c.fixtures.find((x) => x.stage === stage && x.round === c.rounds[stage] && !x.is_third);
    return f && f.winner_entrant_id ? (f.winner_entrant_id === f.entrant1_id ? f.name1 : f.name2) : null;
  };
  if (c.status === 'finished') {
    const champ = c.format === 'roundrobin' ? c.standings[0]?.name : champion('ko');
    const third = c.fixtures.find((x) => x.is_third && x.winner_entrant_id);
    if (champ) body.push(h('div.card.champ', h('h2', { style: 'margin:0' }, `Sieger: ${champ}`),
      third && h('p', { style: 'margin:.3rem 0 0' }, `Platz 3: ${third.winner_entrant_id === third.entrant1_id ? third.name1 : third.name2}`)));
  }
  if (c.format === 'roundrobin') {
    body.push(h('div.card', h('h2', 'Tabelle'), standingsTable(c.standings, c)));
    body.push(h('div.card', h('h2', c.kind === 'league' ? 'Spieltage' : 'Spielplan'), rounds(c.fixtures.filter((f) => f.stage === 'league'), c.kind === 'league' ? 'Spieltag' : 'Runde', ctx)));
  }
  if (c.format === 'groups_ko') {
    body.push(h('h2', { style: 'margin:1rem 0 0' }, 'Gruppenphase'));
    body.push(h('div.group-grid', c.groups.map((g) => h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, g.name,
        h('span.muted', { style: 'font-size:.85rem;font-weight:600;margin-left:.5rem' }, groupBestOf(c, g.group_no))),
        g.complete && h('span.badge.finished', 'abgeschlossen')),
      standingsTable(g.standings, c, c.qualifiers),
      h('details', { 'data-key': `g${g.group_no}` }, h('summary', 'Spiele'),
        h('div.matches', { style: 'margin-top:.5rem' }, c.fixtures.filter((f) => f.stage === 'group' && f.group_no === g.group_no).map((f) => fixtureRow(f, ctx))))))));
  }
  if (c.format !== 'roundrobin') {
    body.push(h('div.card', h('h2', c.format === 'groups_ko' ? 'K.-o.-Runde' : 'Turnierbaum'), bracket(c.fixtures.filter((f) => f.stage === 'ko'), c.rounds.ko, ctx)));
    const cons = c.fixtures.filter((f) => f.stage === 'consolation');
    if (cons.length) body.push(h('div.card', h('h2', 'Trostrunde'), bracket(cons, c.rounds.consolation, ctx)));
  }
  return h('div.stack', h('a', { href: '#/competitions' }, 'Zurück zur Liste'), header, ...body);
}

/** Teilnehmer-Auswahl im Entwurf: Spieler, Doppelpaare oder Mannschaften. */
async function entrantsEditor(c) {
  const [players, teams] = await Promise.all([api('GET', '/api/players'), api('GET', '/api/teams')]);
  let list = c.entrants.map((e) => ({ player1_id: e.player1_id, player2_id: e.player2_id, team_id: e.team_id }));
  const nameOf = (e) => (c.mode === 'team' ? teams.find((t) => t.id === e.team_id)?.name
    : [e.player1_id, e.player2_id].filter(Boolean).map((pid) => players.find((p) => p.id === pid)?.name).join(' / '));
  const listEl = h('ol.seed-list');
  const counter = h('span.muted');
  // Speichern strikt nacheinander, damit ein älterer Stand nie einen neueren überschreibt
  let saving = Promise.resolve();
  const save = () => {
    const snapshot = list.map((e) => ({ ...e }));
    saving = saving.then(() => api('PUT', `/api/competitions/${c.id}/entrants`, { entrants: snapshot })).catch((e) => toast(e.message));
    return saving;
  };
  // Legs je Gruppengröße (nur Gruppen + K.-o.)
  const groupLegs = { ...(c.group_legs || {}) };
  const groupLegsBox = h('div.group-legs');
  const renderGroupLegs = () => {
    if (c.format !== 'groups_ko') return;
    const n = list.length;
    const G = c.groups_count;
    if (n < G * 2) { groupLegsBox.replaceChildren(h('p.muted', { style: 'font-size:.85rem' }, `Für ${G} Gruppen werden mindestens ${G * 2} Teilnehmer benötigt.`)); return; }
    const base = Math.floor(n / G);
    const extra = n % G;
    const sizes = [[base + 1, extra], [base, G - extra]].filter(([, k]) => k > 0);
    groupLegsBox.replaceChildren(
      h('div.muted', { style: 'font-size:.85rem;margin-bottom:.4rem' }, `Gruppen: ${sizes.map(([s, k]) => `${k} × ${s}er`).join(', ')}`),
      ...sizes.map(([size]) => {
        const cur = groupLegs[size] ?? c.legs_to_win;
        return h('label.row', { style: 'gap:.6rem;margin:.25rem 0;color:var(--text);font-size:.95rem' },
          h('span', { style: 'min-width:5.5rem' }, `${size}er-Gruppe`),
          h('select', { style: 'width:auto', onchange: (e) => { groupLegs[size] = Number(e.target.value); } },
            BO_VALUES(c.mode !== 'team').map((l) => h('option', { value: l, selected: l === cur }, boLabel(l)))));
      }),
    );
  };
  const refresh = () => {
    // Reihenfolge spielt keine Rolle (es wird ausgelost) – alphabetisch anzeigen
    list.sort((x, y) => (nameOf(x) || '').localeCompare(nameOf(y) || '', 'de', { sensitivity: 'base' }));
    renderGroupLegs();
    listEl.replaceChildren(...list.map((e, i) => h('li', h('div.seed-row',
      h('span', nameOf(e)),
      h('span.row', { style: 'gap:.2rem;flex-wrap:nowrap' },
        h('button.small.danger', { type: 'button', title: 'entfernen', onclick: () => { list.splice(i, 1); refresh(); renderPicker(); save(); } }, '×'))))));
    counter.textContent = `${list.length} Teilnehmer`;
  };

  const picker = h('div');
  const usedPlayers = () => new Set(list.flatMap((e) => [e.player1_id, e.player2_id]).filter(Boolean));
  function renderPicker() {
    if (c.mode === 'team') {
      const used = new Set(list.map((e) => e.team_id));
      picker.replaceChildren(teams.length ? h('div.pick', teams.map((t) => h('label',
        h('input', { type: 'checkbox', checked: used.has(t.id), onchange: (e) => { if (e.target.checked) list.push({ team_id: t.id }); else list = list.filter((x) => x.team_id !== t.id); refresh(); save(); } }),
        `${t.name} (${t.players.length})`)))
        : h('p.muted', 'Bitte zuerst ', h('a', { href: '#/teams' }, 'Mannschaften anlegen'), '.'));
    } else if (c.mode === 'double') {
      const used = usedPlayers();
      const free = players.filter((p) => !used.has(p.id));
      const s1 = h('select', h('option', { value: '' }, 'Spieler 1…'), free.map((p) => h('option', { value: p.id }, p.name)));
      const s2 = h('select', h('option', { value: '' }, 'Spieler 2…'), free.map((p) => h('option', { value: p.id }, p.name)));
      picker.replaceChildren(h('div.row', { style: 'gap:.5rem;flex-wrap:nowrap' }, s1, s2,
        h('button.primary', {
          type: 'button',
          onclick: () => {
            if (!s1.value || !s2.value || s1.value === s2.value) return toast('Bitte zwei verschiedene Spieler wählen.');
            list.push({ player1_id: Number(s1.value), player2_id: Number(s2.value) }); refresh(); renderPicker(); save();
          },
        }, '+ Paar')),
      h('p.muted', { style: 'font-size:.85rem' }, `${free.length} Spieler noch ohne Partner.`));
    } else {
      const used = usedPlayers();
      picker.replaceChildren(players.length ? h('div.pick', players.map((p) => h('label',
        h('input', { type: 'checkbox', checked: used.has(p.id), onchange: (e) => { if (e.target.checked) list.push({ player1_id: p.id }); else list = list.filter((x) => x.player1_id !== p.id); refresh(); save(); } }),
        p.name)))
        : h('p.muted', 'Bitte zuerst ', h('a', { href: '#/players' }, 'Spieler anlegen'), '.'));
    }
  }
  refresh();
  renderPicker();

  const hint = c.format === 'groups_ko'
    ? `${c.groups_count} Gruppen, die besten ${c.qualifiers} je Gruppe kommen weiter. Die Gruppen werden beim Start ausgelost.`
    : c.format === 'ko' ? 'Die Paarungen (und ggf. Freilose) werden beim Start ausgelost.' : 'Jeder spielt gegen jeden; die Reihenfolge der Spiele wird beim Start ausgelost.';
  return h('div.grid', { style: 'grid-template-columns:minmax(0,3fr) minmax(0,2fr)' },
    h('div.card',
      h('div.row.spread', h('h2', { style: 'margin:0' }, c.mode === 'team' ? 'Mannschaften wählen' : c.mode === 'double' ? 'Doppelpaare bilden' : 'Spieler wählen'), counter),
      h('div', { style: 'margin-top:.8rem' }, picker),
    ),
    h('div.card',
      h('h2', 'Teilnehmer'),
      h('p.muted', { style: 'font-size:.85rem' }, hint),
      listEl,
      c.format === 'groups_ko' && h('div', h('hr', { style: 'border:0;border-top:1px solid var(--line);margin:1rem 0' }),
        h('h3', { style: 'margin-bottom:.4rem' }, 'Legs in der Gruppenphase'), groupLegsBox),
      h('button.primary', {
        style: 'width:100%;margin-top:.8rem',
        onclick: async () => {
          try {
            await saving;
            await api('POST', `/api/competitions/${c.id}/start`, { shuffle: true, group_legs: c.format === 'groups_ko' ? groupLegs : undefined });
            toast('Spielplan erstellt', true);
            render();
          } catch (e) { toast(e.message); }
        },
      }, 'Auslosen & Spielplan erstellen'),
    ),
  );
}

// ---------- Darstellung von Begegnungen ----------
function fixtureRow(f, { c, boards }) {
  const isTeam = c.mode === 'team';
  const w1 = f.winner_entrant_id && f.winner_entrant_id === f.entrant1_id;
  const w2 = f.winner_entrant_id && f.winner_entrant_id === f.entrant2_id;
  const show = f.status === 'live' || f.status === 'finished';
  const g = !isTeam ? f.games[0] : null;
  const canPlay = g && (g.status === 'pending' || g.status === 'live');
  const label = (n) => f[`name${n}`] || (f.status === 'bye' && f[`src${n}`] === 'BYE' ? 'Freilos' : f[`placeholder${n}`] || 'offen');
  // Einheitliche Karte (Nutzerwunsch „unübersichtlich“): Kopfzeile Status, Board, Schreiber; Mitte die Paarung;
  // Fußzeile Hinweis + Knöpfe. Jede Zeile hat eine feste Höhe, damit alle Karten gleich aussehen.
  const note = (g && g.manual_legs1 != null && (g.walkover ? 'Kampflos (Rückzug)' : 'Von Hand eingetragen'))
    || (isTeam && f.games.some((x) => x.walkover) && 'Kampflos (Rückzug)')
    || (isTeam && show && `Legs ${f.legs1}:${f.legs2}`) || '';
  return h('div.fx',
    h('div.fx-head', statusBadge(f.status),
      isTeam && f.games.length > 0 && h('span', `${f.games.filter((x) => x.status === 'finished').length}/${f.games.length} Spiele`),
      g && g.status !== 'finished' && boardSelect(g, boards),
      g && g.status === 'finished' && g.board_name && h('span', g.board_name)),
    g && g.marker_name && g.status !== 'finished' && h('div.fx-marker', { title: `Schreiber: ${g.marker_name}` }, 'Schreiber: ', h('b', g.marker_name)),
    // Anzeigetafel: je Spieler eine Zeile (Name, Average, Legs) – lange Namen haben die ganze Breite
    h('div.fx-board', [1, 2].flatMap((n) => {
      const won = n === 1 ? w1 : w2;
      const cls = won ? '.win' : f[`name${n}`] ? '' : '.tbd';
      return [
        h('span.fx-name' + cls, { title: label(n) }, label(n)),
        h('span.fx-avg', show ? `Ø ${avgOf(f[`points${n}`], f[`darts${n}`])}` : ''),
        h('span.fx-score' + (won ? '.win' : ''), show ? f[`score${n}`] : ''),
      ];
    })),
    (() => {
      // Fußzeile nur, wenn es etwas zu zeigen gibt (beendete Spiele ohne Hinweis brauchen keine)
      const items = [
        canPlay && h('a.fx-link', { href: `/scorer#game=${g.id}`, target: '_blank' }, g.status === 'live' ? 'Im Scorer öffnen' : 'Im Scorer starten'),
        g && resultButton(g),
        isTeam && f.games.length > 0 && h('button.small', { onclick: () => fixtureDialog(f.id, c.id) }, 'Spielbericht / Aufstellung'),
      ].filter(Boolean);
      return note || items.length ? h('div.fx-foot', h('span.fx-note', note), items) : '';
    })(),
  );
}

/** Knopf „Ergebnis eintragen“ (Admin), z. B. wenn ein Spieler weg muss. */
function resultButton(g, { style = '', after } = {}) {
  if (!g.fixture_id || !g.a1 || !g.b1) return '';
  const manual = g.manual_legs1 != null;
  if (g.status === 'finished' && !manual) return '';
  return h('button.small', { style, onclick: () => resultDialog(g, after) }, manual ? 'Ergebnis ändern' : 'Ergebnis eintragen');
}

function resultDialog(g, after) {
  const manual = g.manual_legs1 != null;
  const need = g.legs_to_win;
  const live = g.status === 'live';
  const legs = [manual ? g.manual_legs1 : live ? g.legs1 : '', manual ? g.manual_legs2 : live ? g.legs2 : ''];
  const inputs = [0, 1].map((i) => h('input', { type: 'number', min: 0, max: need, inputmode: 'numeric', value: legs[i], style: 'width:5rem;text-align:center;font-size:1.4rem;font-weight:800' }));
  const done = () => { closeDialog(); if (after) after(); else render(); };
  const save = async () => {
    try {
      await api('PUT', `/api/games/${g.id}/result`, { legs1: inputs[0].value, legs2: inputs[1].value });
      toast('Ergebnis eingetragen', true);
      done();
    } catch (e) { toast(e.message); }
  };
  const remove = async () => {
    if (!confirm('Eingetragenes Ergebnis wirklich löschen? Das Spiel gilt dann wieder als offen bzw. läuft mit den geworfenen Aufnahmen weiter.')) return;
    try { await api('DELETE', `/api/games/${g.id}/result`); toast('Ergebnis gelöscht', true); done(); } catch (e) { toast(e.message); }
  };
  openDialog(h('div.stack',
    h('h2', { style: 'margin:0' }, manual ? 'Ergebnis ändern' : 'Ergebnis eintragen'),
    h('p.muted', { style: 'margin:0' }, `Für Spiele, die nicht zu Ende gespielt werden (z. B. ein Spieler muss weg). `
      + (g.draw_ok ? `Best of 2: ${need}:0, 0:${need} oder ${need - 1}:${need - 1} (Unentschieden).` : `Best of ${2 * need - 1}: der Sieger hat ${need} Leg${need > 1 ? 's' : ''}.`)
      + (live ? ` Aktueller Stand: ${g.legs1}:${g.legs2}.` : '') + ' Bereits geworfene Aufnahmen bleiben für die Statistik erhalten.'),
    h('div.row', { style: 'justify-content:center;align-items:center;gap:1rem;flex-wrap:nowrap' },
      h('div', { style: 'text-align:right;font-weight:700;flex:1' }, g.names[0]), inputs[0], h('b', ':'), inputs[1],
      h('div', { style: 'font-weight:700;flex:1' }, g.names[1])),
    h('div.row', { style: 'justify-content:center;gap:.5rem;flex-wrap:wrap' },
      [0, 1].map((side) => h('button.small', { type: 'button', onclick: () => {
        // Sieger bekommt die nötigen Legs, der andere behält seine bisher gewonnenen
        inputs[side].value = need;
        inputs[1 - side].value = live && !g.draw_ok ? (side ? g.legs1 : g.legs2) : 0; // Best of 2: Sieg nur 2:0
      } }, `${g.names[side]} gewinnt`)),
      g.draw_ok && h('button.small', { type: 'button', onclick: () => { inputs[0].value = inputs[1].value = need - 1; } }, 'Unentschieden')),
    h('div.row.spread', { style: 'margin-top:.5rem' },
      manual ? h('button.danger', { type: 'button', onclick: remove }, 'Ergebnis löschen') : h('span'),
      h('div.row', { style: 'gap:.5rem' },
        h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
        h('button.primary', { type: 'button', onclick: save }, 'Speichern'))),
  ));
}

const avgOf = (points, darts) => (darts ? ((points / darts) * 3).toFixed(1) : '–'); // Average mit Punkt

function bracket(fixtures, rounds, ctx) {
  const cols = [];
  for (let r = 1; r <= rounds; r++) {
    cols.push(h('div.round',
      h('h3', roundName(r, rounds)),
      fixtures.filter((f) => f.round === r && !f.is_third).map((f) => fixtureRow(f, ctx)),
      // Spiel um Platz 3 unter dem Finale
      r === rounds && fixtures.filter((f) => f.is_third).map((f) => [h('h3', { style: 'margin-top:1rem' }, 'Spiel um Platz 3'), fixtureRow(f, ctx)])));
  }
  return h('div.bracket', cols);
}

function rounds(fixtures, word, ctx) {
  const byRound = new Map();
  for (const f of fixtures) {
    if (!byRound.has(f.round)) byRound.set(f.round, []);
    byRound.get(f.round).push(f);
  }
  return h('div.grid', [...byRound].map(([r, fs]) => h('div',
    h('h3', `${word} ${r}`),
    h('div.matches', fs.map((f) => fixtureRow(f, ctx))))));
}

function standingsTable(rows, c, qualifiers = 0) {
  const team = c.mode === 'team';
  const draws = team || rows.some((r) => r.drawn); // Spalte U auch bei Best of 2
  return h('div.table-wrap', h('table',
    h('thead', h('tr', h('th', '#'), h('th', team ? 'Mannschaft' : c.mode === 'double' ? 'Paar' : 'Spieler'), h('th.r', 'Sp'), h('th.r', 'S'),
      draws && h('th.r', 'U'), h('th.r', 'N'), team && h('th.r', 'Spiele'), h('th.r', 'Legs'), h('th.r', '+/-'), h('th.r', 'Ø'), h('th.r', 'Pkt'))),
    h('tbody', rows.map((r, i) => h('tr' + (r.withdrawn ? '.out' : qualifiers && i < qualifiers ? '.qual' : ''),
      h('td.num', i + 1), h('td', h('strong', r.name), r.withdrawn && h('span.out-tag', 'zurückgezogen'), r.byH2h && h('span.muted', ' (dV)')), h('td.r.num', r.played), h('td.r.num', r.won),
      draws && h('td.r.num', r.drawn), h('td.r.num', r.lost), team && h('td.r.num', `${r.scoreFor}:${r.scoreAgainst}`),
      h('td.r.num', `${r.legsFor}:${r.legsAgainst}`), h('td.r.num', (r.legDiff > 0 ? '+' : '') + r.legDiff),
      h('td.r.num', fmtAvg(r.average)), h('td.r.num', h('strong', r.points)),
    ))),
  ), rows.some((r) => r.byH2h) && h('p.muted.small-note', 'dV: Bei Punkt- und Leg-Gleichstand entscheidet der direkte Vergleich, danach der Average.'));
}

/** Rückzug: Spieler (Paar, Mannschaft) verlässt das Turnier – offene Spiele gewinnt der Gegner kampflos. */
function withdrawDialog(c) {
  const what = c.mode === 'team' ? 'Mannschaft' : c.mode === 'double' ? 'Paar' : 'Spieler';
  const act = async (e, out) => {
    if (out && !confirm(`${e.name} zieht zurück?\n\nAlle offenen Spiele gewinnt der Gegner kampflos, auch spätere K.-o.-Spiele. `
      + 'Bereits gespielte Ergebnisse bleiben. Als Schreiber wird jemand anderes eingeteilt.')) return;
    try {
      await api(out ? 'POST' : 'DELETE', `/api/competitions/${c.id}/entrants/${e.id}/withdraw`);
      toast(out ? `${e.name} hat zurückgezogen` : `Rückzug von ${e.name} aufgehoben`, true);
      closeDialog();
      render();
    } catch (err) { toast(err.message); }
  };
  const list = [...c.entrants].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  openDialog(h('div.stack',
    h('h2', { style: 'margin:0' }, `${what} zieht zurück`),
    h('p.muted', { style: 'margin:0' }, `Zum Beispiel, wenn jemand früher nach Hause muss. Alle noch offenen Spiele gewinnt der Gegner kampflos, `
      + 'ein laufendes Spiel mit dem bisherigen Stand. In der Tabelle steht der Zurückgezogene hinten. Versehentlich gedrückt? Rückzug aufheben geht, '
      + 'solange die Folgespiele noch nicht begonnen haben.'),
    h('div.withdraw-list', list.map((e) => h('div.row.spread',
      h('span', h('strong', e.name), e.withdrawn ? h('span.muted', ' zurückgezogen') : ''),
      e.withdrawn
        ? h('button.small', { type: 'button', onclick: () => act(e, false) }, 'Rückzug aufheben')
        : h('button.small.danger', { type: 'button', onclick: () => act(e, true) }, 'Zieht zurück')))),
  ));
}

/** Spielbericht einer Mannschaftsbegegnung: Spiele, Aufstellung, Boards. */
async function fixtureDialog(fxId, compId) {
  const [c, teams, boards, hl] = await Promise.all([api('GET', `/api/competitions/${compId}`), api('GET', '/api/teams'), api('GET', '/api/boards'),
    api('GET', `/api/fixtures/${fxId}/highlights`).catch(() => null)]);
  const f = c.fixtures.find((x) => x.id === fxId);
  // Offene Spiele: Spieler direkt in der Zeile auswählen (nur aus dem Spieltagskader), gespeichert wird sofort.
  // Begonnene Spiele: nur die Namen.
  const squadPlayers = (g, i) => {
    const tid = i === 0 ? g.team1_id : g.team2_id;
    const all = (teams.find((t) => t.id === tid) || { players: [] }).players;
    const sq = f.squads?.[i];
    return (sq ? all.filter((p) => sq.includes(p.id)) : all).slice().sort((x, y) => x.name.localeCompare(y.name, 'de'));
  };
  const sideName = (g, i) => {
    if (g.status === 'live' || g.status === 'finished') return g.sides[i].length ? g.names[i] : h('span.muted', 'offen');
    const n = g.kind === 'double' ? 2 : 1;
    const sels = Array.from({ length: n }, (_, k) => h('select.pick', { 'aria-label': `Spiel ${g.game_no}, ${i === 0 ? f.name1 : f.name2}${n === 2 ? `, Spieler ${k + 1}` : ''}` },
      h('option', { value: '' }, 'wählen'),
      squadPlayers(g, i).map((p) => h('option', { value: p.id, selected: g.sides[i][k]?.id === p.id }, p.name))));
    const save = async () => {
      const ids = sels.map((x) => x.value).filter(Boolean);
      if (ids.length && ids.length < n) return;   // Doppel: erst speichern, wenn beide gewählt sind
      try {
        await api('PUT', `/api/games/${g.id}/lineup`, { [i === 0 ? 'a' : 'b']: ids });
        toast(`Spiel ${g.game_no} gespeichert`, true);
      } catch (e) { toast(e.message); fixtureDialog(fxId, compId); }
    };
    sels.forEach((x) => x.addEventListener('change', save));
    return h('div.pick-wrap', sels);
  };
  // data-label: am Handy wird jede Zeile zur Karte, die Beschriftung steht dann vor dem Wert
  const rows = f.games.map((g) => h('tr',
    h('td.num.gm-no', g.game_no), h('td.gm-kind', g.kind === 'double' ? 'Doppel' : 'Einzel'),
    h('td', { class: g.winner_side === 0 ? 'win' : '', 'data-label': f.name1 }, sideName(g, 0)),
    h('td.num.gm-legs', { style: 'text-align:center;font-weight:800', 'data-label': 'Legs' }, g.status === 'live' || g.status === 'finished' ? `${g.legs1}:${g.legs2}` : '–'),
    h('td', { class: g.winner_side === 1 ? 'win' : '', 'data-label': f.name2 }, sideName(g, 1)),
    h('td', { 'data-label': 'Status' }, statusBadge(g.status)),
    h('td', { 'data-label': 'Schreiber' }, g.marker_name ? g.marker_name : h('span.muted', 'offen')),
    h('td', { 'data-label': 'Board' }, g.status === 'finished' ? (g.board_name || '') : boardSelect(g, boards)),
    h('td.r.gm-actions', resultButton(g, { after: () => fixtureDialog(fxId, compId) })),
  ));
  openDialog(h('div',
    h('div.row.spread', h('h2', { style: 'margin:0' }, `${f.name1} – ${f.name2}`)),
    h('div.row', { style: 'gap:.6rem;align-items:center;flex-wrap:wrap' },
      h('span.muted', `Heim: ${f.name1}, Gast: ${f.name2}`),
      !f.games.some((g) => g.status === 'live' || g.status === 'finished') && h('button.small', { type: 'button', onclick: async () => {
        if (!confirm(`Heim und Gast tauschen? Danach ist ${f.name2} Heim und ${f.name1} Gast. Kader und Aufstellungen bleiben bei ihrer Mannschaft.`)) return;
        try { await api('POST', `/api/fixtures/${f.id}/swap`); toast('Heim und Gast getauscht', true); fixtureDialog(fxId, compId); } catch (e) { toast(e.message); }
      } }, 'Heim/Gast tauschen')),
    h('p', h('strong', { style: 'font-size:1.4rem' }, `${f.score1} : ${f.score2}`), h('span.muted', `  Legs ${f.legs1}:${f.legs2}`)),
    c.half_plan && f.games.length ? halfLineups(c, f, teams, () => fixtureDialog(fxId, compId)) : '',
    h('div.row.spread', { style: 'margin-top:1rem' }, h('h3', { style: 'margin:0' }, 'Spiele'),
      h('button.small', { type: 'button', onclick: () => reportPdf(c, f, teams, hl) }, 'Als PDF speichern')),
    h('div.table-wrap', h('table.report.games-table',
      h('thead', h('tr', h('th', '#'), h('th', 'Art'), h('th', f.name1), h('th', { style: 'text-align:center' }, 'Legs'), h('th', f.name2), h('th', 'Status'), h('th', 'Schreiber'), h('th', 'Board'), h('th'))),
      h('tbody', rows))),
    hl ? highlightsBlock(f, hl) : '',
  ), 'xl');
}

/** Highlights der Begegnung: je Kategorie eine Zeile pro Wert mit Spieler, Mannschaft und Spiel-Nr. */
// Kategorien wie bei 3K: 180 und 171er (171–177) getrennt; je Spieler eine Zeile mit Anzahl
const HL_NOTE = '171er = Aufnahmen von 171 bis 177, Highfinish ab 100, Shortleg bis 18 Darts.';
function highlightLines(f, hl) {
  const team = (side) => (side === 0 ? f.name1 : f.name2);
  const hs = hl.highscore || [];
  const kinds = [
    ['180', hs.filter((e) => e.value === 180), false],
    ['171er', hs.filter((e) => e.value < 180), true],
    ['Highfinish', hl.highfinish || [], true],
    ['Shortleg', hl.shortgame || [], true],
    ['Bullfinish', hl.bullfinish || [], true],
  ];
  return kinds.map(([label, list, showValues]) => {
    const byPlayer = new Map();
    for (const e of list) {
      const key = `${e.name}|${e.side}`;
      if (!byPlayer.has(key)) byPlayer.set(key, { name: e.name, team: team(e.side), values: [] });
      byPlayer.get(key).values.push(e.value);
    }
    const rows = [...byPlayer.values()].map((r) => {
      // gleiche Werte zusammenfassen: „141, 100 (2×)“; Shortleg aufsteigend, sonst absteigend
      const counts = new Map();
      for (const v of r.values) counts.set(v, (counts.get(v) || 0) + 1);
      const vals = [...counts.keys()].sort((a, b) => (label === 'Shortleg' ? a - b : b - a))
        .map((v) => `${v}${label === 'Shortleg' ? ' Darts' : ''}${counts.get(v) > 1 ? ` (${counts.get(v)}×)` : ''}`).join(', ');
      return { name: r.name, team: r.team, count: r.values.length, detail: showValues ? vals : '' };
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
    return [label, rows];
  });
}
function highlightsBlock(f, hl) {
  const groups = highlightLines(f, hl);
  const any = groups.some(([, rows]) => rows.length);
  return h('div', { style: 'margin-top:1rem' },
    h('h3', { style: 'margin:0 0 .4rem' }, 'Highlights'),
    any ? h('div.table-wrap', h('table.report',
      h('thead', h('tr', h('th', 'Art'), h('th', 'Spieler'), h('th.hl-team', 'Mannschaft'), h('th.r', 'Anzahl'), h('th', 'Werte'))),
      h('tbody', groups.flatMap(([label, rows]) => rows.map((r) => h('tr',
        h('td', label), h('td', h('strong', r.name), h('span.hl-team-sub', r.team)), h('td.hl-team', r.team),
        h('td.r.num', h('strong', `${r.count}×`)), h('td.num', r.detail)))))))
      : h('p.muted', { style: 'margin:0' }, 'Noch keine Highlights.'),
    h('p.muted.small-note', HL_NOTE));
}

/**
 * Spieltagskader (Spieler 1–8 je Mannschaft). „In den Spielbericht übernehmen“ setzt Spieler 1–4 als Einzel 1–4 der
 * 1. Halbzeit (Server: setHalfLineup); alle weiteren Spieler wählt man direkt in der Spieleliste.
 */
function halfLineups(c, f, teams, reload) {
  const plan = c.half_plan;
  const g0 = f.games[0];
  const teamIds = [g0.team1_id, g0.team2_id];
  const names = [f.name1, f.name2];
  const fullRoster = (tid) => [...(teams.find((t) => t.id === tid) || { players: [] }).players].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  // Mit Spieltagskader nur dessen Spieler, sonst der ganze Kader der Mannschaft
  const roster = (tid) => { const side = teamIds.indexOf(tid); const sq = f.squads?.[side]; return sq ? fullRoster(tid).filter((p) => sq.includes(p.id)) : fullRoster(tid); };
  const select = (tid, cur, label) => h('select', { 'aria-label': label },
    h('option', { value: '' }, 'Spieler wählen'),
    roster(tid).map((p) => h('option', { value: p.id, selected: p.id === cur }, p.name)));
  // Spieltagskader: Spieler 1–8 als Auswahlfelder aus dem ganzen Kader
  // Spieltagskader: Spieler 1–8 als Auswahlfelder aus dem ganzen Kader. Ein gemeinsamer Knopf speichert
  // beide Mannschaften (sonst gingen beim Neuladen die Eingaben der anderen Mannschaft verloren).
  const squadBlock = () => {
    const sides = [0, 1].map((side) => {
      const saved = f.squads?.[side];
      const slots = Array.from({ length: 8 }, (_, i) => h('select', { 'aria-label': `${names[side]}, Spieler ${i + 1}` },
        h('option', { value: '' }, i < 4 ? 'Spieler wählen' : 'frei lassen'),
        fullRoster(teamIds[side]).map((p) => h('option', { value: p.id, selected: saved?.[i] === p.id }, p.name))));
      // Schon gewählte Spieler in den anderen Feldern ausgrauen
      const sync = () => {
        const chosen = slots.map((x) => x.value);
        slots.forEach((x, i) => [...x.options].forEach((o) => { o.disabled = !!o.value && chosen.some((v, k) => k !== i && v === o.value); }));
      };
      slots.forEach((x) => x.addEventListener('change', sync));
      sync();
      const players = () => slots.map((x) => x.value).filter(Boolean);
      const first = () => slots.slice(0, plan.singles).map((x) => x.value);
      const el = h('div.lineup-side',
        h('div.row.spread', h('strong', names[side]), saved ? h('span.badge.finished', `${saved.length} gemeldet`) : h('span.badge.pending', 'offen')),
        slots.map((sel, i) => h('label.lineup-row', h('span', `Spieler ${i + 1}`), sel)));
      return { side, players, first, el };
    });
    // Nur Mannschaften mit mindestens einem gewählten Spieler werden gespeichert
    const filled = () => sides.filter((x) => x.players().length);
    const saveSquads = async (list) => {
      for (const x of list) await api('PUT', `/api/fixtures/${f.id}/squad`, { side: x.side, players: x.players() });
    };
    const save = async () => {
      const list = filled();
      if (!list.length) { toast('Bitte zuerst Spieler auswählen.'); return; }
      try {
        await saveSquads(list);
        toast(`Spieltagskader gespeichert: ${list.map((x) => names[x.side]).join(' und ')}`, true);
        reload();
      } catch (e) { toast(e.message); reload(); }
    };
    const takeOver = async () => {
      const list = filled();
      if (!list.length) { toast('Bitte zuerst Spieler auswählen.'); return; }
      const missing = list.find((x) => x.first().some((v) => !v));
      if (missing) { toast(`${names[missing.side]}: Bitte Spieler 1 bis ${plan.singles} auswählen.`); return; }
      try {
        await saveSquads(list);
        for (const x of list) {
          // vorhandene Doppel der 1. Halbzeit behalten, wenn die Spieler noch im Kader sind, sonst leer lassen
          const ps = x.players();
          const keep = (f.lineups?.[1]?.[x.side]?.doubles || []).map((d) => (d.every((p) => ps.includes(String(p))) ? d : []));
          await api('PUT', `/api/fixtures/${f.id}/lineup`, { half: 1, side: x.side, singles: x.first(), doubles: keep });
        }
        toast(`Spieler 1 bis ${plan.singles} als Einzel der 1. Halbzeit übernommen: ${list.map((x) => names[x.side]).join(' und ')}`, true);
        reload();
      } catch (e) { toast(e.message); reload(); }
    };
    return h('div.lineup-half',
      h('h3', { style: 'margin:0' }, 'Spieltagskader'),
      h('p.muted', { style: 'margin:0;font-size:.85rem' }, 'Wer spielt heute? Höchstens 8 Spieler je Mannschaft. Danach stehen in allen Auswahlfeldern nur noch diese Spieler. „In den Spielbericht übernehmen“ setzt bei beiden Mannschaften Spieler 1 bis 4 als Einzel 1 bis 4 der 1. Halbzeit.'),
      h('div.lineup-grid', sides.map((x) => x.el)),
      h('div.row', { style: 'gap:.5rem;flex-wrap:wrap' },
        h('button', { type: 'button', onclick: save }, 'Kader speichern'),
        h('button.primary', { type: 'button', onclick: takeOver }, 'In den Spielbericht übernehmen')));
  };
  // Halbzeit-Blöcke gibt es nicht mehr (Nutzerwunsch): Spieler werden direkt in der Spieleliste gewählt
  return h('div.lineup-wrap', squadBlock());
}

/**
 * Spielbericht als PDF: eigene Druckansicht in einem neuen Fenster, danach öffnet sich der Druckdialog.
 * Dort „Als PDF speichern“ wählen (Windows, Mac, Android, iPhone können das ohne Zusatzprogramm).
 */
function reportPdf(c, f, teams, hl) {
  const w = window.open('', '_blank');
  if (!w) { toast('Das neue Fenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.'); return; }
  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const roster = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p.name])));
  const date = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const round = c.kind === 'league' ? `Spieltag ${f.round}` : `Runde ${f.round}`;
  const games = f.games.map((g) => {
    const played = g.status === 'live' || g.status === 'finished';
    const n = (i) => (g.sides[i].length ? esc(g.names[i]) : '<span class="muted">offen</span>');
    const win = (i) => (g.winner_side === i ? ' class="win"' : '');
    return `<tr><td class="num">${g.game_no}</td><td>${g.kind === 'double' ? 'Doppel' : 'Einzel'}</td><td${win(0)}>${n(0)}</td>`
      + `<td class="legs">${played ? `${g.legs1}:${g.legs2}` : '–'}</td><td${win(1)}>${n(1)}</td></tr>`;
  }).join('');
  const squad = (i) => (f.squads?.[i] || []).map((id, k) => `${k + 1}. ${esc(roster.get(id) || '')}`).join('<br>') || '<span class="muted">nicht gemeldet</span>';
  const groups = hl ? highlightLines(f, hl).filter(([, rows]) => rows.length) : [];
  const hlRows = groups.flatMap(([label, rows]) => rows.map((r) => `<tr><td>${esc(label)}</td><td>${esc(r.name)}</td><td>${esc(r.team)}</td>`
    + `<td class="num">${r.count}×</td><td>${esc(r.detail)}</td></tr>`)).join('');
  const open = f.games.some((g) => g.status !== 'finished');
  w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spielbericht ${esc(f.name1)} – ${esc(f.name2)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Instrument Sans", Arial, sans-serif; color: #1a1f1d; font-size: 11pt; margin: 0; padding: 16px; }
  h1 { font-size: 18pt; margin: 0 0 2px; } h2 { font-size: 12.5pt; margin: 18px 0 6px; }
  .meta, .muted { color: #5b6662; } .meta { margin: 0 0 10px; }
  .score { font-size: 15pt; font-weight: 700; margin: 6px 0 4px; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #d5dad7; vertical-align: top; }
  th { font-size: 9.5pt; color: #5b6662; font-weight: 600; } .num { text-align: right; width: 2.5em; } .legs { text-align: center; font-weight: 700; width: 4em; }
  .win { font-weight: 700; } .squads { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .squads h3 { font-size: 11pt; margin: 0 0 4px; }
  .note { font-size: 9pt; color: #5b6662; margin-top: 6px; } .warn { color: #a0521a; font-weight: 600; }
  @media print { body { padding: 0; } }
</style></head><body>
<h1>${esc(f.name1)} – ${esc(f.name2)}</h1>
<p class="meta">${esc(c.name)}, ${esc(round)}. Heim: ${esc(f.name1)}, Gast: ${esc(f.name2)}. Erstellt am ${date}.</p>
<p class="score">${open ? 'Zwischenstand' : 'Endstand'} ${f.score1} : ${f.score2} <span class="muted" style="font-size:11pt;font-weight:400">(Legs ${f.legs1}:${f.legs2})</span></p>
${open ? '<p class="warn">Noch nicht alle Spiele beendet.</p>' : ''}
<h2>Spiele</h2>
<table><thead><tr><th class="num">#</th><th>Art</th><th>${esc(f.name1)}</th><th class="legs">Legs</th><th>${esc(f.name2)}</th></tr></thead><tbody>${games}</tbody></table>
<h2>Spieltagskader</h2>
<div class="squads"><div><h3>${esc(f.name1)}</h3>${squad(0)}</div><div><h3>${esc(f.name2)}</h3>${squad(1)}</div></div>
<h2>Highlights</h2>
${hlRows ? `<table><thead><tr><th>Art</th><th>Spieler</th><th>Mannschaft</th><th class="num">Anzahl</th><th>Werte</th></tr></thead><tbody>${hlRows}</tbody></table>` : '<p class="muted">Keine Highlights.</p>'}
<p class="note">${esc(HL_NOTE)}</p>
</body></html>`);
  w.document.close();
  // kurz warten, bis die Seite aufgebaut ist, dann Druckdialog („Als PDF speichern“)
  setTimeout(() => { w.focus(); w.print(); }, 300);
}

/** Einzelnes Spiel (Übersicht/Ergebnisse). */
function gameRow(g, { boards }) {
  const fin = g.status === 'finished';
  return h('div',
    h('div.match-meta', statusBadge(g.status), h('span', [g.competition_name || 'Freies Spiel', g.is_team && `${g.team1_name} – ${g.team2_name}`, g.label !== 'Freies Spiel' && g.label].filter(Boolean).join(', ')),
      g.board_name && h('span', g.board_name)),
    h('div.match',
      h('div', { class: fin && g.winner_side === 0 ? 'win' : '' }, g.names[0]),
      h('div.score', fin || g.status === 'live' ? `${g.legs1} : ${g.legs2}` : 'vs'),
      h('div.p2', { class: fin && g.winner_side === 1 ? 'win' : '' }, g.names[1])));
}

// ---------------- Benutzer ----------------
async function viewUsers() {
  const [users, me] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/auth/me')]);
  return h('div.stack',
    h('div.row.spread', h('h1', 'Benutzer'), h('button.primary', { onclick: () => userDialog() }, '+ Benutzer anlegen')),
    h('div.card',
      h('p.muted', { style: 'margin-top:0' },
        h('strong', 'Admin'), ': Verwaltung, Turniere, Ligen, Spieler, Benutzer und Scorer. ',
        h('strong', 'Schreiber'), ': nur Scorer (Spiele eintragen, freie Spiele starten). ',
        'Die Live-Ansicht ist ohne Anmeldung sichtbar.'),
      h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Benutzername'), h('th', 'Rolle'), h('th', 'Angelegt'), h('th'))),
        h('tbody', users.map((u) => h('tr',
          h('td', h('strong', u.username), u.id === me.user.id && h('span.muted', ' (du)')),
          h('td', h('span.badge' + (u.role === 'admin' ? '.finished' : ''), ROLE_LABEL[u.role])),
          h('td', fmtDate(u.created_at)),
          h('td.r', h('div.row', { style: 'justify-content:flex-end;gap:.4rem' },
            h('button.small', { onclick: () => userDialog(u) }, 'Bearbeiten'),
            u.id !== me.user.id && h('button.small.danger', { onclick: () => deleteUser(u) }, 'Löschen'))),
        ))),
      )),
    ),
  );
}

function userDialog(u = {}) {
  const form = h('form',
    h('h2', u.id ? 'Benutzer bearbeiten' : 'Neuer Benutzer'),
    h('div.field', h('label', 'Benutzername *'), h('input', { name: 'username', value: u.username || '', required: true, autocomplete: 'off', autocapitalize: 'none' })),
    h('div.field', h('label', 'Rolle'), select('role', u.role || 'scorer', [['scorer', 'Schreiber (nur Scorer)'], ['admin', 'Admin (alles)']])),
    h('div.field', h('label', u.id ? 'Neues Passwort (leer lassen = unverändert)' : 'Passwort * (mind. 6 Zeichen)'),
      h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: !u.id, minlength: 6 })),
    h('div.row', { style: 'justify-content:flex-end' },
      h('button', { type: 'button', onclick: closeDialog }, 'Abbrechen'),
      h('button.primary', { type: 'submit' }, 'Speichern')),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(u.id ? 'PUT' : 'POST', u.id ? `/api/users/${u.id}` : '/api/users', formData(form));
      closeDialog();
      toast('Gespeichert', true);
      render();
    } catch (err) { toast(err.message); }
  };
  openDialog(form);
}

async function deleteUser(u) {
  if (!confirm(`Benutzer ${u.username} löschen?`)) return;
  try { await api('DELETE', `/api/users/${u.id}`); render(); } catch (e) { toast(e.message); }
}
