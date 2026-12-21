'use strict';
/* Einstellungen für Fernseher und Internetadresse (Tabelle settings). Teil von server/service.js. */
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

  return { tvSettings, savePublicUrl, saveTvSettings };
}

module.exports = { createSettings };
