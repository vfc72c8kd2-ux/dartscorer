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

Tablet und Rechner müssen im selben Netzwerk sein. Tipp: Scorer-Seite auf dem Tablet
„Zum Home-Bildschirm hinzufügen“, dann läuft sie im Vollbild.

Konfiguration über Umgebungsvariablen: `PORT` (Standard 3000), `DB_FILE` (Standard `data/dartscorer.db`).

## Ablauf

1. **Spieler** anlegen.
2. **Turnier** oder **Liga** anlegen, Teilnehmer auswählen und starten → Turnierbaum bzw. Spielplan wird erzeugt.
3. Auf dem Tablet `/scorer` öffnen, Spiel antippen und Aufnahmen eintragen.
4. Ergebnisse, Tabellen und Turnierbaum aktualisieren sich automatisch; `/live` zeigt alles in Echtzeit.

## Technik

| Bereich   | Umsetzung |
|-----------|-----------|
| Server    | Node.js + Express (`server/`) |
| Datenbank | SQLite über `node:sqlite` (`server/db.js`) |
| Spiellogik| `server/game.js` – Spielstand wird immer aus den Aufnahmen berechnet (Undo-sicher) |
| Turniere  | `server/schedule.js` – K.-o.-Baum mit Standard-Setzung, Kreissystem, Tabelle |
| Dart-Regeln | `shared/darts.js` – Checkout-Wege, gültige Aufnahmen (Server **und** Browser) |
| Echtzeit  | Server-Sent Events `/api/live/stream` |
| Frontend  | Vanilla JS ohne Build-Schritt (`public/`) |

Tests: `npm test`

### API (Auszug)

| Methode | Pfad | Zweck |
|---|---|---|
| GET/POST | `/api/players` | Spieler |
| GET/POST | `/api/competitions` | Turniere & Ligen |
| PUT | `/api/competitions/:id/players` | Teilnehmer setzen (`{ playerIds }`) |
| POST | `/api/competitions/:id/start` | Spielplan erzeugen (`{ shuffle }`) |
| GET | `/api/matches?status=pending,live` | Spiele für den Scorer |
| POST | `/api/matches` | Freies Spiel anlegen |
| POST | `/api/matches/:id/visits` | Aufnahme eintragen (`{ score, darts? }`) |
| DELETE | `/api/matches/:id/visits/last` | Letzte Aufnahme rückgängig |
| GET | `/api/live/stream` | Live-Ereignisse (SSE) |

## Mögliche nächste Schritte

- Login/Rollen (Admin vs. Schreiber), damit nicht jeder im Netz Ergebnisse ändern kann
- Offline-Puffer im Scorer, falls das WLAN kurz wegbricht
- Gruppenphase + K.-o., Doppel/Teams, Mannschafts-Ligaspiele
- Einzelwurf-Eingabe (Dart für Dart) und Cricket
- Export (PDF/CSV), Spielerprofile mit Verlauf
