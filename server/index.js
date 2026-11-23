'use strict';
const path = require('node:path');
const os = require('node:os');
const { openDb } = require('./db');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'dartscorer.db');

const db = openDb(DB_FILE);
const { app, auth } = createApp(db);

// Optional: erstes Admin-Konto per Umgebungsvariablen anlegen
if (auth.userCount() === 0 && process.env.ADMIN_PASSWORD) {
  auth.createUser({ username: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASSWORD, role: 'admin' });
  console.log(`Admin-Konto „${process.env.ADMIN_USER || 'admin'}“ angelegt.`);
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Dartscorer läuft auf http://localhost:${PORT}`);
  if (auth.userCount() === 0) console.log(`  Ersteinrichtung: http://localhost:${PORT}/login – erstes Admin-Konto anlegen`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Im Netzwerk (Tablet): http://${a.address}:${PORT}/scorer`);
    }
  }
});
