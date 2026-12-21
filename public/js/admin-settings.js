/* Verwaltung, Seite „Einstellungen“: Fernseher, Internetadresse, Kopie bei Cloudflare, Online-Anmeldung, Updates. */
'use strict';

// =====================================================================
// Einstellungen (früher unter „Boards“, Nutzerwunsch 21.12.2026)
// =====================================================================
async function viewSettings() {
  const tv = await api('GET', '/api/public/tv');
  return h('div.stack', h('h1', 'Einstellungen'), tvCard(tv), publicUrlCard(tv), kopieCard(tv), signupCard(), updateCard());
}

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
