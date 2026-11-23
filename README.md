# Dart Manager

Dart-Management-Software für Vereine und Turniere – mit Tablet-Scorer und Live-Ansicht.

## Funktionen

- **Spielerverwaltung** – Spieler anlegen, bearbeiten, löschen; Statistiken (Spiele, Siege, 3-Dart-Average).
- **Turniere** – K.-o.-System (mit Setzliste oder Auslosung, automatische Freilose) oder Jeder gegen jeden.
- **Ligen** – Spieltage nach dem Kreissystem, optional Hin- und Rückrunde, automatische Tabelle
  (Punkte, Legs, Leg-Differenz, Average).
- **Tablet-Scorer** (`/scorer`) – X01 (301/501/701), Double/Single Out, Best-of-Legs.
  Großes Ziffernfeld, Schnelltasten (26, 41, 45, 60, 100, 140, 180 …), „Rest“-Eingabe,
  Checkout-Vorschläge, Bust-Erkennung, Undo, Abfrage der Checkout-Darts, Bildschirm bleibt wach.
  Jede Aufnahme wird **sofort an den Server übertragen**; K.-o.-Sieger rücken automatisch in die nächste Runde.
- **Live-Bereich** (`/live`) – alle laufenden Spiele in Echtzeit (Server-Sent Events):
  Rest, Legs, Average, Wurfrecht, Checkout-Weg, letzte Aufnahme, nächste Spiele und Ergebnisse.
  Ideal für einen Beamer/TV im Vereinsheim. Auch die Verwaltung aktualisiert sich automatisch.
- **Login mit Rollen** – Admin (alles), Schreiber (nur Scorer); Live-Ansicht ohne Anmeldung.
- **Offline-Puffer im Scorer** – bricht das WLAN weg, wird einfach weitergespielt; Eingaben werden
  auf dem Tablet gespeichert und automatisch nachgereicht, sobald die Verbindung wieder da ist.
- **Statistiken pro Spiel** – 3-Dart-Ø, First-9-Ø, 180er/140+/100+, höchstes Finish, Checkout-Quote, bestes Leg.

## Start

Voraussetzung: Node.js ≥ 22.5 (nutzt das eingebaute `node:sqlite`, keine nativen Abhängigkeiten).

```bash
npm install
npm start
```

- Verwaltung: http://localhost:3000
- Scorer (Tablet): http://<IP-des-Rechners>:3000/scorer – die Adresse wird beim Start angezeigt
- Live: http://localhost:3000/live

Beim ersten Aufruf erscheint die **Ersteinrichtung**: dort das erste Admin-Konto anlegen.
Alternativ beim ersten Start per Umgebungsvariablen: `ADMIN_USER=chef ADMIN_PASSWORD=… npm start`.
Danach unter *Benutzer* je Tablet (oder für alle Schreiber) ein Konto mit Rolle **Schreiber** anlegen.

Tablet und Rechner müssen im selben Netzwerk sein. Tipp: Scorer-Seite auf dem Tablet
„Zum Home-Bildschirm hinzufügen“, dann läuft sie im Vollbild.

Konfiguration über Umgebungsvariablen: `PORT` (Standard 3000), `DB_FILE` (Standard `data/dartscorer.db`).

## Ablauf

1. **Spieler** anlegen.
2. **Turnier** oder **Liga** anlegen, Teilnehmer auswählen und starten → Turnierbaum bzw. Spielplan wird erzeugt.
3. Auf dem Tablet `/scorer` öffnen, Spiel antippen und Aufnahmen eintragen.
4. Ergebnisse, Tabellen und Turnierbaum aktualisieren sich automatisch; `/live` zeigt alles in Echtzeit.

## Rollen & Anmeldung

| Bereich | ohne Login | Schreiber | Admin |
|---|:-:|:-:|:-:|
| Live-Ansicht `/live` | ✓ | ✓ | ✓ |
| Scorer `/scorer` (Spiele eintragen, freie Spiele) | – | ✓ | ✓ |
| Verwaltung: Spieler, Turniere, Ligen, Benutzer | – | – | ✓ |

- Passwörter werden mit scrypt gehasht, Sitzungen per HttpOnly-Cookie (30 Tage, ideal für fest installierte Tablets).
- Passwortänderung meldet alle Sitzungen des Benutzers ab; der letzte Admin kann nicht gelöscht/herabgestuft werden.
- Schutz gegen Passwort-Raten (max. 10 Fehlversuche / 15 min je IP) und gegen CSRF (Pflicht-Header `X-DM`).
- Wird die Software über das Internet erreichbar gemacht, bitte hinter einen HTTPS-Reverse-Proxy
  (z. B. Caddy oder nginx) stellen.

## Offline-Puffer im Scorer

- Jede Eingabe wird zuerst auf dem Tablet gespeichert (localStorage) und sofort angezeigt, dann im Hintergrund übertragen.
  Der Spielstand wird lokal mit derselben Spiellogik berechnet wie auf dem Server (`shared/game.js`).
- Kopfzeile: grüner Punkt = alles übertragen, „Übertrage …“, rot „Offline · n wartend“ (antippen = erneut versuchen).
  Noch nicht übertragene Aufnahmen sind gestrichelt umrandet.
- Undo funktioniert auch offline. Nicht übertragene Eingaben überstehen auch ein Neuladen der Seite.
- Doppelte Übertragung nach Verbindungsabbruch ist ausgeschlossen (Geräte-ID je Aufnahme).
- Hat ein anderes Gerät dasselbe Spiel inzwischen geändert, erkennt der Server den Konflikt; das Tablet
  übernimmt dann den Server-Stand und meldet, wie viele Eingaben verworfen wurden.
- Läuft die Anmeldung ab, bleiben die Eingaben gespeichert und werden nach dem erneuten Login übertragen.
- Neue Spiele anlegen geht nur mit Verbindung; die Spielliste wird offline aus dem Zwischenspeicher angezeigt.

## Technik

| Bereich   | Umsetzung |
|-----------|-----------|
| Server    | Node.js + Express (`server/`) |
| Datenbank | SQLite über `node:sqlite` (`server/db.js`) |
| Spiellogik| `shared/game.js` – Spielstand wird immer aus den Aufnahmen berechnet (Server **und** Tablet) |
| Anmeldung | `server/auth.js` – Benutzer, Rollen, Sitzungen |
| Offline   | `public/js/outbox.js` – Warteschlange, Wiederholung, Konflikterkennung |
| Turniere  | `server/schedule.js` – K.-o.-Baum mit Standard-Setzung, Kreissystem, Tabelle |
| Dart-Regeln | `shared/darts.js` – Checkout-Wege, gültige Aufnahmen (Server **und** Browser) |
| Echtzeit  | Server-Sent Events `/api/live/stream` |
| Frontend  | Vanilla JS ohne Build-Schritt (`public/`) |

Tests: `npm test`

Alle Anfragen an `/api` außer GET benötigen den Header `X-DM: 1`.

### API (Auszug)

| Methode | Pfad | Zweck |
|---|---|---|
| GET/POST | `/api/players` | Spieler |
| GET/POST | `/api/competitions` | Turniere & Ligen |
| PUT | `/api/competitions/:id/players` | Teilnehmer setzen (`{ playerIds }`) |
| POST | `/api/competitions/:id/start` | Spielplan erzeugen (`{ shuffle }`) |
| GET | `/api/matches?status=pending,live` | Spiele für den Scorer |
| POST | `/api/matches` | Freies Spiel anlegen |
| POST | `/api/auth/login`, `/api/auth/logout` | Anmelden / Abmelden |
| GET/POST/PUT/DELETE | `/api/users` | Benutzerverwaltung (Admin) |
| POST | `/api/matches/:id/visits` | Aufnahme eintragen (`{ score, darts?, client_id?, base? }`) |
| DELETE | `/api/matches/:id/visits/last?expect_client=…` | Letzte Aufnahme rückgängig |
| GET | `/api/live/stream` | Live-Ereignisse (SSE) |

## Mögliche nächste Schritte

- Gruppenphase + K.-o., Doppel/Teams, Mannschafts-Ligaspiele
- Einzelwurf-Eingabe (Dart für Dart) und Cricket
- Export (PDF/CSV), Spielerprofile mit Verlauf
