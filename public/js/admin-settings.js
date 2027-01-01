/* Verwaltung, Seite „Einstellungen“: Fernseher, Internetadresse, Kopie bei Cloudflare, Online-Anmeldung, Impressum, Updates. */
'use strict';

// =====================================================================
// Einstellungen (früher unter „Boards“, Nutzerwunsch 21.12.2026)
// =====================================================================
async function viewSettings() {
  const tv = await api('GET', '/api/public/tv');
  return h('div.stack', h('h1', 'Einstellungen'), tvCard(tv), publicUrlCard(tv), kopieCard(tv), signupCard(), planCard(), legalCard(), updateCard());
}

/**
 * Eine Einstellung zum Aufklappen (Nutzerwunsch 24.12.2026): Zugeklappt stehen da nur Name, kurzer Stand und an/aus.
 * state(note, 'an' | 'aus' | 'Fehler'), show(...Inhalt), Erklärungen mit info(...) ans Ende.
 */
function settingCard(key, title) {
  const note = h('span.set-note');
  const badge = h('span.badge');
  const body = h('div.set-body');
  const el = h('details.card.set-card', { 'data-key': `set-${key}` }, h('summary', h('h2', title), badge, note), body);
  return {
    el,
    state(text, word) {
      note.textContent = text;
      badge.textContent = word;
      badge.className = 'badge' + (word === 'an' ? ' finished' : word === 'Fehler' ? ' set-error' : '');
    },
    show: (...kids) => body.replaceChildren(...kids.filter(Boolean)), // replaceChildren nie false/null geben
    fail(e) { this.state('nicht erreichbar', 'Fehler'); body.replaceChildren(h('p', e.message)); },
  };
}
const info = (...text) => h('details.set-info', h('summary', 'Erklärung'), h('p.muted', ...text));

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
  const card = settingCard('tv', 'Fernseher');
  const state = () => card.state(on.checked ? 'Auswahl zwischen Turnier und Ligaspiel' : 'zeigt nur Turnier-Live', on.checked ? 'an' : 'aus');
  const save = async () => {
    try {
      await api('PUT', '/api/settings/tv', { extern_on: on.checked, extern_url: url.value, extern_label: label.value });
      state();
      toast('Gespeichert – der Fernseher übernimmt den Link sofort', true);
    } catch (e) { toast(e.message); }
  };
  state();
  card.show(
    h('label.check', { style: 'margin:.2rem 0 .8rem' }, on, ' Ligaspiel-Live am Fernseher anbieten (z. B. 3K)'),
    fields,
    h('div.row.spread', { style: 'margin-top:.6rem' }, h('a', { href: '/tv', target: '_blank' }, 'Fernseher-Startseite öffnen'), h('button.primary', { onclick: (e) => whileBusy(e.currentTarget, save) }, 'Speichern')),
    info('Ohne Häkchen zeigt der Fernseher sofort die Turnier-Live-Ansicht. Mit Häkchen wählt man am Fernseher (Adresse ', h('strong', '/tv'), ') mit der Maus ',
      'zwischen Turnier-Live und den Ligaspielen. Dafür den Link der externen Live-Seite eintragen, z. B. die Vereinsseite bei 3K Live ',
      '(auf live.3k-darts.com euren Verein oder eure Liga öffnen und die Adresse aus der Adresszeile kopieren).'));
  return card.el;
}

/** Internetadresse für Live und Statistiken (QR-Code auf den Tablets zeigt dann dorthin). */
function publicUrlCard(tv) {
  const url = h('input', { type: 'url', placeholder: 'https://dart.meinverein.de', value: tv.public_url || '' });
  const card = settingCard('public', 'Von außen erreichbar');
  const state = (u) => card.state(u ? u.replace(/^https?:\/\//, '') : 'nur im Vereinsheim', u ? 'an' : 'aus');
  const save = async () => {
    try {
      const r = await api('PUT', '/api/settings/public', { public_url: url.value });
      url.value = r.public_url || '';
      state(r.public_url);
      toast(r.public_url ? 'Gespeichert – die QR-Codes zeigen jetzt auf die Internetadresse' : 'Gespeichert – die QR-Codes zeigen wieder auf die Adresse im Vereinsheim', true);
    } catch (e) { toast(e.message); }
  };
  state(tv.public_url);
  card.show(
    h('label', 'Internetadresse', url),
    h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, h('button.primary', { onclick: (e) => whileBusy(e.currentTarget, save) }, 'Speichern')),
    info('Sind Live und Statistiken auch über das Internet erreichbar (z. B. per Cloudflare-Tunnel), hier die Adresse ',
      'eintragen. Die QR-Codes auf den Tablets zeigen dann dorthin und funktionieren auch im Gastnetz und mit mobilen Daten. ',
      'Leer lassen = QR-Code zeigt auf die Adresse im Vereinsheim.'));
  return card.el;
}

/**
 * Kopie der Statistiken bei Cloudflare: Ist der Vereinsrechner aus, zeigt die Internetadresse die letzte Kopie.
 * Einmal einrichten mit einem API-Schlüssel, danach lädt der Rechner die Kopie automatisch hoch.
 */
function kopieCard(tv) {
  const card = settingCard('kopie', 'Kopie bei Cloudflare');
  const { show } = card;
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const busy = (btn, text) => { btn.disabled = true; btn.textContent = text; };
  const draw = (st) => {
    card.state(st.error ? st.error : !st.configured ? 'nicht eingerichtet' : st.last_upload ? `zuletzt ${when(st.last_upload)}` : 'noch nichts hochgeladen', st.error ? 'Fehler' : st.configured ? 'an' : 'aus');
    const intro = info('Ist der Vereinsrechner aus, sind Tabellen und Statistiken unter der Internetadresse trotzdem erreichbar: ',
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
      show(
        !tv.public_url && h('p', { style: 'color:var(--color-next-ink)' }, 'Zuerst oben die Internetadresse eintragen und speichern.'),
        h('ol.muted', { style: 'margin:.2rem 0 .8rem;padding-left:1.2rem;line-height:1.6' },
          h('li', 'Bei Cloudflare anmelden, oben rechts auf das Profil tippen, dann „My Profile“, „API Tokens“ und „Create Token“.'),
          h('li', 'Bei der Vorlage „Edit Cloudflare Workers“ auf „Use template“ tippen.'),
          h('li', 'Unter „Permissions“ mit „Add more“ eine Zeile ergänzen: „Zone“, „Zone“, „Read“.'),
          h('li', 'Unter „Account Resources“ euer Konto und unter „Zone Resources“ eure Domain wählen, dann „Continue to summary“ und „Create Token“.'),
          h('li', 'Den angezeigten Schlüssel kopieren, hier einfügen und „Einrichten“ antippen.')),
        h('label', 'API-Schlüssel', token),
        st.error && h('p', { style: 'color:var(--color-live)' }, st.error),
        h('div.row', { style: 'justify-content:flex-end;margin-top:.6rem' }, go),
        intro);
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
    show(
      h('p', 'Eingerichtet für ', h('strong', st.host), '. ',
        st.last_upload ? `Zuletzt hochgeladen: ${when(st.last_upload)} (${Math.max(1, Math.round(st.size / 1024))} KB).` : 'Noch nichts hochgeladen.'),
      st.error && h('p', { style: 'color:var(--color-live)' }, `Letzter Fehler: ${st.error}`),
      h('div.row', { style: 'justify-content:flex-end;gap:.5rem;margin-top:.6rem' }, off, now),
      intro);
  };
  api('GET', '/api/settings/kopie').then(draw).catch((e) => card.fail(e));
  return card.el;
}

/** Online-Anmeldung zum Training: Seite bei Cloudflare, der Pi legt am Trainingstag das Turnier an. */
const WEEKDAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
function signupCard() {
  const card = settingCard('anmeldung', 'Online-Anmeldung zum Training');
  const { show } = card;
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const draw = (st, comps) => {
    card.state(st.error ? st.error : st.on ? `Trainingstag ${WEEKDAY_NAMES[st.weekday]}` : 'ausgeschaltet', st.error ? 'Fehler' : st.on ? 'an' : 'aus');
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
        const events = r.events && r.events.length ? `${r.events.join(', ')} abgeholt` : '';
        toast([r.skipped ? (events ? '' : `Nichts abgeholt (${r.skipped})`) : `Abgeholt: ${r.count} Zusagen`, events].filter(Boolean).join('. '), true);
        draw(r, comps);
      } catch (e) { toast(e.message); }
    };
    show(
      !st.kopie && h('p', { style: 'color:var(--color-next-ink)' }, 'Zuerst oben die Kopie bei Cloudflare einrichten – die Anmeldung läuft dort.'),
      h('label.check', { style: 'margin:.4rem 0 .6rem' }, on, 'Online-Anmeldung eingeschaltet'),
      h('div.fields',
        h('div.field', h('label', 'Trainingstag'), weekday),
        h('div.field', h('label', 'Vereins-Code (freiwillig)'), code)),
      h('div.field', h('label', 'Einstellungen übernehmen von'), template),
      st.url && h('p', 'Link für die Gruppe: ', h('a', { href: st.url, target: '_blank', rel: 'noopener' }, st.url)),
      st.last_import && h('p.muted', `Zuletzt abgeholt: ${when(st.last_import)}, ${st.count} Zusagen.`),
      st.error && h('p', { style: 'color:var(--color-live)' }, `Letzter Fehler: ${st.error}`),
      h('div.row', { style: 'justify-content:flex-end;gap:.5rem;margin-top:.6rem' },
        (st.on || st.plan) && h('button', { onclick: fetchNow }, 'Anmeldungen jetzt holen'),
        h('button.primary', { onclick: (e) => whileBusy(e.currentTarget, save) }, 'Speichern')),
      (st.on || st.plan) && st.kopie && signupList(),
      info('Spieler melden sich unter der Internetadresse für das nächste Training an, auch wenn der Vereinsrechner aus ist. ',
        'Am Trainingstag legt der Rechner beim Hochfahren das Turnier „Training TT.MM.JJJJ“ mit den Einstellungen der Vorlage an, ',
        'legt neue Namen als Spieler an und trägt alle Zusagen als Teilnehmer ein. Danach nur noch prüfen und „Auslosen & Spielplan erstellen“.'));
  };
  Promise.all([api('GET', '/api/settings/anmeldung'), api('GET', '/api/competitions')])
    .then(([st, comps]) => draw(st, comps)).catch((e) => card.fail(e));
  return card.el;
}

/** Turniere von zuhause anlegen (Nutzerwunsch 01.01.2027): Handy per QR-Code mit dem geheimen Schlüssel freischalten. */
function planCard() {
  const card = settingCard('planen', 'Turniere von zuhause');
  const draw = (st) => {
    card.state(st.on ? 'Anlegen am Handy möglich' : 'ausgeschaltet', st.on ? 'an' : 'aus');
    const put = async (on, text) => {
      try { draw(await api('PUT', '/api/settings/planen', { on })); toast(text, true); } catch (e) { toast(e.message); }
    };
    const create = (e) => whileBusy(e.currentTarget, () => put(true, 'Eingerichtet, jetzt den QR-Code scannen'));
    const renew = (e) => {
      if (confirm('Neuen Schlüssel erzeugen? Alle bisher freigeschalteten Handys müssen den QR-Code dann neu scannen.')) whileBusy(e.currentTarget, () => put(true, 'Neuer Schlüssel, der alte gilt nicht mehr'));
    };
    const stop = (e) => {
      if (confirm('Ausschalten? Von zuhause kann dann niemand mehr Turniere anlegen, und schon geplante verschwinden von der Anmeldeseite.')) whileBusy(e.currentTarget, () => put(false, 'Ausgeschaltet'));
    };
    const text = info('Auf der Seite „Turnier anlegen“ trägst du Name, Datum und Uhrzeit ein. Das Turnier steht dann bei der Online-Anmeldung, auch wenn der ',
      'Vereinsrechner aus ist. Am Turniertag legt er es beim Hochfahren mit allen Angemeldeten als Entwurf an. Der Schlüssel erlaubt nur das Planen: ',
      'Ergebnisse, Spieler und Einstellungen sind damit nicht erreichbar. Handy verloren? Dann einen neuen Schlüssel erzeugen.');
    if (!st.on) {
      card.show(
        !st.kopie && h('p', { style: 'color:var(--color-next-ink)' }, 'Zuerst oben die Kopie bei Cloudflare einrichten – die Seite läuft dort.'),
        h('p', 'Turniere am Handy anlegen, ohne im Vereinsheim zu sein.'),
        h('div.row', { style: 'justify-content:flex-end' }, h('button.primary', { disabled: !st.kopie, onclick: create }, 'Einrichten')), text);
      return;
    }
    const code = h('div.plan-qr', { role: 'img', 'aria-label': 'QR-Code zum Freischalten des Handys' });
    if (st.link) {
      const qr = qrcode(0, 'M');
      qr.addData(st.link);
      qr.make();
      code.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    }
    card.show(
      st.link && h('div.plan-box', code, h('div',
        h('p', h('strong', 'Handy freischalten: '), 'einmal diesen QR-Code scannen. Danach auf dem Handy die Seite als Lesezeichen speichern.'),
        h('p', h('a', { href: st.link, target: '_blank', rel: 'noopener' }, 'Auf diesem Gerät öffnen')),
        h('p.muted', 'Den Code nicht weitergeben: Wer ihn hat, kann Turniere anlegen und absagen.'))),
      h('div.row', { style: 'justify-content:flex-end;gap:.5rem;margin-top:.6rem' },
        h('button.danger', { onclick: stop }, 'Ausschalten'), h('button', { onclick: renew }, 'Neuer Schlüssel')), text);
  };
  api('GET', '/api/settings/planen').then(draw).catch((e) => card.fail(e));
  return card.el;
}

/** Wer fürs nächste Training dabei ist, mit „Entfernen“ (z. B. Spaß-Einträge, doppelte Namen). */
function signupList() {
  const box = h('div.signup-list', h('p.muted', 'Anmeldungen werden geladen …'));
  const dayLabel = (d) => { const [y, m, t] = d.split('-'); return `${WEEKDAY_NAMES[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${t}.${m}.${y}`; };
  const part = (title, list) => [
    h('h3', title),
    h('p.muted', list.length ? `${list.length} ${list.length === 1 ? 'Anmeldung' : 'Anmeldungen'}.` : 'Noch keine Anmeldungen.'),
    ...(list.length ? [h('ul.signup-rows', list.map((x) => h('li',
      h('span.signup-name', x.name),
      h('button.small', { onclick: () => remove(x) }, 'Entfernen'))))] : []),
  ];
  const draw = (r) => box.replaceChildren(
    ...(r.training ? part(`Dabei am ${dayLabel(r.date)}`, r.list) : []),
    ...r.events.flatMap((e) => part(`${e.name}, ${dayLabel(e.date)}`, e.list)));
  const remove = async (x) => {
    if (!confirm(`${x.name} aus der Anmeldung entfernen? Der Eintrag verschwindet auch auf der Anmeldeseite und aus dem Turnier.`)) return;
    try { draw(await api('POST', '/api/settings/anmeldung/remove', { key: x.key })); toast(`${x.name} entfernt`, true); } catch (e) { toast(e.message); }
  };
  api('GET', '/api/settings/anmeldung/list').then(draw).catch((e) => box.replaceChildren(h('p', { style: 'color:var(--color-live)' }, e.message)));
  return box;
}

/** Impressum und Datenschutz (Nutzerwunsch 02.01.2027): Angaben des Vereins, öffentlich erst mit Häkchen. */
function legalCard() {
  const card = settingCard('legal', 'Impressum und Datenschutz');
  const draw = (st) => {
    card.state(st.on ? 'auf den öffentlichen Seiten verlinkt' : st.name ? 'Entwurf, noch nicht öffentlich' : 'noch nichts eingetragen', st.on ? 'an' : 'aus');
    const inputs = {};
    const field = (key, label, attrs = {}) => h('div.field', h('label', label),
      inputs[key] = h('input', { type: 'text', maxlength: 200, autocomplete: 'off', value: st[key], ...attrs }));
    const on = h('input', { type: 'checkbox', checked: st.on });
    const form = h('form', { novalidate: true },
      field('name', 'Vereinsname'),
      h('div.fields', field('street', 'Straße und Hausnummer (kein Postfach)'), field('city', 'PLZ und Ort')),
      field('board', 'Vertreten durch (Vorstand laut Satzung, Vor- und Nachnamen)'),
      h('div.fields', field('email', 'E-Mail', { type: 'email' }), field('phone', 'Telefon (empfohlen)', { type: 'tel' })),
      h('h3', 'Nur ausfüllen, was es bei euch gibt'),
      h('div.fields', field('court', 'Registergericht'), field('register', 'Registernummer')),
      h('div.fields', field('vat', 'Umsatzsteuer-ID'), field('dpo', 'Datenschutzbeauftragte Person mit Kontakt')),
      field('editor', 'Verantwortlich für den Inhalt (Name und Anschrift)'),
      field('imprint_url', 'Link zum Impressum der Vereinsseite (ersetzt das eigene)', { type: 'url', placeholder: 'https://…' }),
      h('label.check', { style: 'margin:.4rem 0 .8rem' }, on, 'Auf den öffentlichen Seiten anzeigen'),
      h('div.row.spread', h('div.row', { style: 'gap:1rem' },
        h('a', { href: '/turnier#/impressum', target: '_blank' }, 'Impressum ansehen'), h('a', { href: '/turnier#/datenschutz', target: '_blank' }, 'Datenschutz ansehen')),
        h('button.primary', { type: 'submit' }, 'Speichern')));
    onSubmit(form, async () => {
      try {
        const data = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
        const r = await api('PUT', '/api/settings/legal', { on: on.checked, ...data });
        draw(r);
        toast(r.on ? 'Gespeichert, Impressum und Datenschutz sind jetzt öffentlich' : 'Gespeichert, noch nicht öffentlich', true);
      } catch (e) { toast(e.message); }
    });
    card.show(form, info('Die Links stehen dann unten auf der Turnierseite, der Live-Ansicht und der Anmeldeseite. Ohne Häkchen sehen nur Admins die Vorschau, zum Beispiel ',
      'um sie dem Vorstand zu zeigen. Die Texte sind ein Vorschlag und keine Rechtsberatung. „Ansehen“ zeigt den zuletzt gespeicherten Stand.'));
  };
  api('GET', '/api/settings/legal').then(draw).catch((e) => card.fail(e));
  return card.el;
}

/** Automatisches Update beim Hochfahren (deploy/auto-update.sh): Version, letzter Lauf, ein-/ausschalten. */
function updateCard() {
  const card = settingCard('update', 'Updates');
  const { show } = card;
  const day = (iso) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const draw = (st) => {
    const version = h('p', 'Läuft gerade: Version ', h('strong', st.version || 'unbekannt'), st.date ? ` vom ${day(st.date)}` : '', '.');
    const failed = st.installed && st.last && st.last.result === 'fehler';
    card.state(`automatisch beim Hochfahren, Version ${st.version || 'unbekannt'}`, failed ? 'Fehler' : st.installed && st.enabled ? 'an' : 'aus');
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
  api('GET', '/api/settings/update').then(draw).catch((e) => card.fail(e));
  return card.el;
}
