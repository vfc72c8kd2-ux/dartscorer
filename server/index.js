'use strict';
const path = require('node:path');
const os = require('node:os');
const { openDb } = require('./db');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'dartscorer.db');

const db = openDb(DB_FILE);
// Datenordner (update-status.json, auto-update-aus) – nur bei einer Datenbank-Datei
const dataDir = DB_FILE === ':memory:' ? null : path.dirname(path.resolve(DB_FILE));
const { app, auth, kopie } = createApp(db, { updateOptions: { dataDir } });
// Kopie bei Cloudflare nach dem Start erneuern (falls eingerichtet) – nicht im Probelauf des automatischen Updates
if (!process.env.DM_PROBELAUF) kopie.start();

// Optional: erstes Admin-Konto per Umgebungsvariablen anlegen
if (auth.userCount() === 0 && process.env.ADMIN_PASSWORD) {
  auth.createUser({ username: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASSWORD, role: 'admin' });
  console.log(`Admin-Konto „${process.env.ADMIN_USER || 'admin'}“ angelegt.`);
}

const portSuffix = PORT === 80 ? '' : `:${PORT}`;

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Dartscorer läuft auf http://localhost${portSuffix}`);
  if (auth.userCount() === 0) console.log(`  Ersteinrichtung: http://localhost${portSuffix}/login – erstes Admin-Konto anlegen`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Im Netzwerk (Tablet): http://${a.address}${portSuffix}/scorer`);
    }
  }
});
