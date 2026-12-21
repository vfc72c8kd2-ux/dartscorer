'use strict';
/*
 * Anzeige des automatischen Updates in der Verwaltung (Einstellungen → „Updates“).
 * Das Update selbst macht deploy/auto-update.sh beim Hochfahren; hier wird nur gelesen, was es festgehalten hat,
 * und die Datei zum Ausschalten angelegt bzw. entfernt (im Datenordner, gehört dem Programm).
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const APP_DIR = path.join(__dirname, '..');

function createUpdateInfo({ dataDir = null, unitFile = '/etc/systemd/system/dartscorer-autoupdate.service', appDir = APP_DIR } = {}) {
  const git = (...args) => {
    try { return execFileSync('git', args, { cwd: appDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim(); } catch { return null; }
  };
  const file = (name) => (dataDir ? path.join(dataDir, name) : null);

  function status() {
    let last = null;
    try { last = JSON.parse(fs.readFileSync(file('update-status.json'), 'utf8')); } catch { /* noch kein Lauf */ }
    return {
      version: git('describe', '--tags', '--always'),
      date: git('log', '-1', '--format=%cI'),
      branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
      installed: fs.existsSync(unitFile),
      enabled: !!dataDir && !fs.existsSync(file('auto-update-aus')),
      last,
    };
  }

  function setEnabled(on) {
    if (!dataDir) throw Object.assign(new Error('Kein Datenordner – automatisches Update gibt es nur auf dem Vereinsrechner.'), { status: 400 });
    if (on) fs.rmSync(file('auto-update-aus'), { force: true });
    else fs.writeFileSync(file('auto-update-aus'), 'Automatisches Update beim Hochfahren ist ausgeschaltet (Verwaltung → Einstellungen → Updates).\n');
    return status();
  }

  return { status, setEnabled };
}

module.exports = { createUpdateInfo };
