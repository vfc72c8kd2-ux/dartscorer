'use strict';
/* Einstellungen für Fernseher, Internetadresse, Impressum und Datenschutz (Tabelle settings). Teil von server/service.js. */
const { userError } = require('../shared/game');

function createSettings({
  q, events,
}) {
  // =====================================================================
  // Einstellungen (Fernseher)
  // =====================================================================
  /**
   * Fernseher: Link für Ligaspiele bei 3K Live (oder einer anderen externen Live-Seite).
   * extern_on: Auswahl am Fernseher anbieten (Nutzerwunsch 15.12.2026); aus = /tv zeigt sofort die Turnier-Live-Ansicht.
   * Ohne gespeicherten Wert gilt „aus“ (Nutzerwunsch: standardmäßig erst einmal aus).
   */
  function tvSettings() {
    const row = (k) => q('SELECT value FROM settings WHERE key=?').get(k);
    const get = (k) => (row(k) || {}).value || '';
    return {
      extern_on: (row('tv_extern_on') || {}).value === '1',
      extern_url: get('tv_extern_url'), extern_label: get('tv_extern_label') || 'Ligaspiel (3K Live)', public_url: get('public_url'),
    };
  }

  /**
   * Internetadresse, unter der Live und Statistiken von außen erreichbar sind (z. B. über einen Cloudflare-Tunnel).
   * Der QR-Code auf den Tablets zeigt dann dorthin statt auf die Adresse im Vereinsheim. Leer = Adresse im Vereinsheim.
   */
  function savePublicUrl(data) {
    let url = String(data.public_url || '').trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (url && !/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s]*)?$/i.test(url)) throw userError('Bitte eine Adresse wie https://dart.meinverein.de eintragen.');
    q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('public_url', url);
    events.emit('tv');
    return tvSettings();
  }

  function saveTvSettings(data) {
    const url = String(data.extern_url || '').trim();
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw userError('Bitte einen vollständigen Link eintragen, der mit https:// beginnt.');
    const label = String(data.extern_label || '').trim().slice(0, 40);
    const put = q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    put.run('tv_extern_url', url);
    put.run('tv_extern_label', label);
    if (data.extern_on !== undefined) put.run('tv_extern_on', data.extern_on ? '1' : '0');
    events.emit('tv');
    return tvSettings();
  }

  // ---------- Impressum und Datenschutz (Nutzerwunsch 02.01.2027) ----------
  // Angaben des Vereins als JSON in „legal“. Öffentlich erst mit Häkchen „on“, vorher nur als Vorschau für Admins.
  const LEGAL = {
    name: 'Vereinsname', street: 'Straße und Hausnummer', city: 'PLZ und Ort', board: 'Vertreten durch', email: 'E-Mail',
    phone: 0, court: 0, register: 0, vat: 0, editor: 0, dpo: 0, imprint_url: 0, // freiwillig oder nur, wenn vorhanden
  };
  function legalSettings() {
    const row = q("SELECT value FROM settings WHERE key='legal'").get();
    const saved = row ? JSON.parse(row.value) : {};
    return { on: !!saved.on, ...Object.fromEntries(Object.keys(LEGAL).map((k) => [k, saved[k] || ''])) };
  }

  function saveLegal(data) {
    const next = { on: !!data.on };
    for (const k of Object.keys(LEGAL)) next[k] = String(data[k] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw userError('Bitte eine gültige E-Mail-Adresse eintragen.');
    if (next.imprint_url && !/^https?:\/\/[^\s]+$/i.test(next.imprint_url)) throw userError('Bitte den vollständigen Link zum Impressum eintragen, der mit https:// beginnt.');
    const missing = Object.keys(LEGAL).filter((k) => LEGAL[k] && !next[k]).map((k) => LEGAL[k]);
    if (next.on && missing.length) throw userError(`Zum Veröffentlichen fehlt noch: ${missing.join(', ')}.`);
    q("INSERT INTO settings (key, value) VALUES ('legal', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
    events.emit('tv'); // stößt auch das Hochladen der Kopie an
    return legalSettings();
  }

  /** Für die öffentlichen Seiten. draft = Vorschau für Admins. Der Datenschutztext nennt nur, was wirklich eingeschaltet ist. */
  function publicLegal({ draft = false } = {}) {
    const legal = legalSettings();
    if (!legal.on && !draft) return { on: false };
    const has = (k) => !!(q('SELECT value FROM settings WHERE key=?').get(k) || {}).value;
    const signup = (q("SELECT value FROM settings WHERE key='anm_on'").get() || {}).value === '1' || has('anm_key');
    return { ...legal, signup, internet: has('public_url'), copy: has('kopie_token') };
  }

  return { tvSettings, savePublicUrl, saveTvSettings, legalSettings, saveLegal, publicLegal };
}

module.exports = { createSettings };
