# CLAUDE.md – Dart Manager

Dart-Management-Software für einen Verein: Turniere, Ligen, Tablet-Scorer pro Board, Live-Ansicht.
Betrieb später auf einem Raspberry Pi im Vereinsheim (lokales WLAN, mehrere Boards mit je einem Tablet).
Funktionsübersicht und Bedienung: `README.md`. Diese Datei hält fest, was **entschieden** wurde und
wie hier gearbeitet wird.

## Arbeitsweise

- **Sprache:** Mit dem Nutzer Deutsch, einfach und ohne Fachjargon (der Nutzer ist kein Entwickler und arbeitet oft am Handy).
  Die gesamte Oberfläche, Fehlermeldungen, Kommentare, Commit-Messages und das README sind auf **Deutsch**.
- **Tests:** `npm test` (Node-Testrunner, gut 80 Tests) und `npm run test:ui` (Bedienung im Browser mit Playwright, `test/ui/`, ca. 20 s; ohne Playwright übersprungen). Vor jedem Commit beide ausführen; neue Regeln bekommen einen Test.
  Wo möglich eine Gegenprobe machen (Regel abschalten → Test muss scheitern).
- **Im Browser prüfen:** Server starten (`PORT=3123 DB_FILE=<scratch>/t.db ADMIN_PASSWORD=… npm start`) und mit
  Playwright durchklicken; Screenshots dem Nutzer schicken. Bei Oberflächen-Änderungen immer ansehen, nicht nur testen.
- **README** bei neuen Funktionen/Regeln mitpflegen.
- **Erst fragen, dann speichern (Nutzerwunsch, 26.11.2026):** Fragen nur beantworten, ohne etwas am Projekt zu ändern.
  Gewünschte Änderungen bauen und testen, dann **vor jedem Commit/Push fragen**, ob sie nach `dev` sollen;
  für `main` noch einmal extra fragen. Nie ungefragt committen oder pushen.
- **Git (Nutzerwunsch, 01.12.2026):** Zwei Zweige. **`dev`** = Baustelle: neue Änderungen kommen zuerst hierher (über den
  Sitzungszweig `claude/…`, dann nach `dev` pushen); der Nutzer testet `dev` am Laptop (`git checkout dev`). **`main`** = Stand
  für den Spielbetrieb: Installation und `deploy/update.sh` (holt den Zweig, auf dem der Rechner steht) nutzen `main`; erst
  nach Test und ausdrücklichem Okay `dev` → `main` (Fast-Forward). Kleine, beschreibende Commits.
  **Versionen:** Stände auf `main` für den Spielbetrieb bekommen einen Tag (`v1.0` = Stand 30.11.2026, danach `v1.1` …; beim
  Übernehmen nach `main` fragen, ob eine neue Version vergeben werden soll). `update.sh` zeigt `git describe --tags`, wechselt aus
  einem älteren Stand (detached HEAD) zurück auf `main`. **Automatisches Update beim Hochfahren** (Nutzerwunsch 03.12.2026, „nicht ständig anmelden“):
  `deploy/auto-update.sh` als Dienst `dartscorer-autoupdate` (oneshot, `Before=dartscorer`, eingerichtet von `autoupdate-setup.sh`,
  das `install-pi.sh` und `update.sh` aufrufen): bis 90 s aufs Netz warten, nur Fast-Forward, **nur Stände mit bestandenen Tests**
  (`deploy/getestet.sh` fragt die GitHub-Läufe von `tests.yml` ab; auch `update.sh`, dort `--ungetestet` für den Notfall), Sicherung, `npm ci` nur bei geänderter
  `package.json`, Probelauf auf Port 39123 mit DB-Kopie (`DM_PROBELAUF=1`), sonst zurück + Version überspringen. Nie bei fest
  eingestellter älterer Version. Anzeige/Ein-Aus: Einstellungen → „Updates“ (`server/update.js`). Folge: `main` ist beim nächsten Hochfahren live. **CI:** `.github/workflows/tests.yml` (GitHub Actions, Node 22, `npm test` und in einem eigenen Lauf `npm run test:ui`)
  bei Push auf `main`/`dev`/`claude/**` und PRs.
- **Design: Hallmark „Dose“, Genre modern-minimal** (Nutzerwunsch per `/hallmark redesign`, alle Seiten; davor drei moderne
  Entwürfe, ein Apple-Stil und Hallmark „Editorial/Vereinsheft“ abgelehnt). Hell (Verwaltung, Anmeldung, Statistik): warmes
  Morgenpapier mit feiner Faser (`--grain`), weiße Flächen mit weichem Schatten, Radius 14/10 px, gegossene Plastikknöpfe
  (Rand, Kante unten, sinken beim Drücken ein), Boards als Plastikfächer einer Tablettenbox (Signatur; belegt blau getönt, frei weiß).
  Nacht (Dose „night“, `html[data-mode="dark"]` auf Scorer, Live, `/tv`). Schriften lokal in `public/fonts/`: Schibsted
  Grotesk 700 (Überschriften, Spielstände), Instrument Sans (Text, Beschriftungen), DM Mono (Averages), **Rajdhani 700** nur für
  die Zahlen unten auf den Live-Kacheln (Darts/Avg/Legs; Nutzerwahl 11.12.2026 aus 7 Varianten, normale Live 1,35rem, TV unverändert 2,1em). Signal = Vereinsblau
  statt Apothekengrün; Grün = Checkout, Orange = nächstes Spiel/Bogey, Rot = live, Blau = Schreiber; Legs-Zahlen weiß, nicht orange; Anwurf am Tablet als weißer Punkt vor dem Namen wie in Live (Nutzerwunsch 11.12.2026). Tokens in
  `public/css/tokens.css` (alte Namen `--bg`, `--accent` … als Verweise). Hallmark-Regeln: keine Emojis/Pfeile an
  Beschriftungen, keine Mittelpunkt-Aufzählungen, keine Großbuchstaben-Beschriftungen. Prüfen: `sloplint.mjs` (Skill hallmark).
  Weitere Umbauten nur auf ausdrücklichen Wunsch.

## Technik

- Node.js ≥ 22.5, Express, SQLite über das eingebaute **`node:sqlite`** (keine nativen Module → läuft auf dem Pi ohne Kompilieren).
- Frontend: **Vanilla JS ohne Build-Schritt**, kleiner Helfer `h()` in `public/js/common.js`.
  Achtung: `h()` kennt nur `tag.klasse`, **kein `#id`** (id als Attribut übergeben); `replaceChildren()` nie ein Array oder `false` übergeben.
- Echtzeit über Server-Sent Events (`/api/live/stream`), Events werden erst nach der Transaktion verschickt.
- Keine weiteren Abhängigkeiten ohne guten Grund.

| Pfad | Inhalt |
|---|---|
| `shared/darts.js` | Dart-Regeln: gültige Aufnahmen, Checkout-Wege, Bogey-Zahlen (Server **und** Browser) |
| `shared/game.js` | X01-Spielstand wird immer komplett aus den Aufnahmen berechnet (Server und Tablet offline) |
| `server/db.js` | Schema + Migrationen (neue Spalten per `ALTER TABLE … ADD COLUMN`, nie Daten verwerfen) |
| `server/service.js` | Fachlogik: Wettbewerbe, Begegnungen, Spiele, Turnierablauf, Boards; bindet am Ende die folgenden Teile ein |
| `server/markers.js` · `lineups.js` · `stats.js` · `settings.js` | Teile der Fachlogik: Schreiber · Kader/Aufstellung/Heim-Gast · Bestleistungen und Statistik · Einstellungen |
| `server/schedule.js` | Reine Planung: K.-o.-Paarungen, Jeder-gegen-jeden, Gruppen, Tabellen |
| `server/auth.js` | Benutzer, Rollen, Sitzungen, CSRF (`X-DM: 1` bei ändernden Anfragen) |
| `server/app.js` | API-Routen und Seiten; `once()` verwendet öffentliche Antworten (`/api/public/…`, Live-Ereignis) wieder, bis sich die Datenbank ändert (`total_changes()`) |
| `public/js/admin.js` | Verwaltung (Übersicht, Spieler, Mannschaften, Boards, Benutzer); dazu `admin-competitions.js` (Turniere & Ligen), `admin-report.js` (Spielbericht), `admin-settings.js` (Einstellungen), alle vor `admin.js` geladen · `scorer.js` Tablet · `live.js` Live · `outbox.js` Offline-Puffer |
| `public/anleitung.html` | Anleitung mit Bildern (`public/img/anleitung/`), von Hand gepflegt, unter `/anleitung.html` erreichbar; `ANLEITUNG.md` verweist nur noch darauf. Sieht sich eine Seite sichtbar anders an, Bild erneuern |
| `deploy/` | Raspberry-Pi-Installation, Update, Sicherung; `kiosk-pi.sh` = Fernseher-Pi öffnet `/tv` beim Hochfahren (Chromium-Kiosk; mit Desktop XDG-Autostart, ohne Desktop X-Server + `~/.xinitrc` + Block in `~/.bash_profile`/`~/.profile` auf tty1; `--check/--disable-other/--restore-other` für fremde Autostarts). Vereins-Pi laut Foto: Raspbian 12, 32-Bit (`rpi-v7`), Benutzer `pi`, Konsole mit Auto-Login, kein Desktop. **Mini-PC** (Debian/Ubuntu) geht auch: ohne `raspi-config` setzt `kiosk-pi.sh` Auto-Login in gdm3/lightdm und Bildschirm-an per `xfconf-query` (Xfce) bzw. `gsettings` (GNOME), sonst „BITTE VON HAND“; Empfehlung Debian + Xfce auf Thin Clients (Verein: Futro S940 bestellt) |

**Datenmodell:** `competitions` → `entrants` (Spieler / Doppelpaar / Mannschaft) → `fixtures` (Begegnung) → `games`
(Einzel/Doppel; Mannschaftsbegegnung = mehrere Spiele) → `visits` (Aufnahmen). Offene Plätze in Folgerunden über
`src1/src2`: `W:<id>` Sieger, `L:<id>` Verlierer, `G:<gruppe>:<platz>`, `BYE`. Weiterleitung und Rücknahme
(Undo) laufen über diese Quellen; Korrektur ist gesperrt, sobald die Folgebegegnung begonnen hat.

## Fachliche Entscheidungen (nicht ohne Rückfrage ändern)

**Turniere**
- **Keine Setzliste.** Teilnehmer werden nur ausgewählt (Liste alphabetisch); Gruppen und K.-o.-Paarungen werden beim Start **immer ausgelost**.
- Formate: K.-o., Jeder gegen jeden, Gruppenphase + K.-o.; jeweils optional Trostrunde
  (K.-o.: Verlierer der 1. Runde · Gruppen + K.-o.: in der Gruppe Ausgeschiedene).
- **Spiel um Platz 3** (Nutzerwunsch 16.12.2026, Häkchen `competitions.third_place`, K.-o. und Gruppen + K.-o., nur Haupt-K.-o.,
  ab 4 im K.-o.): `createThirdPlace` legt eine `ko`-Begegnung in der Final-Runde an (`position 1`, `src1/2 = L:<Halbfinale>`;
  Spalte `stage` hat einen CHECK, darum keine eigene Stufe). Erkennung `isThird` (ko + Quelle `L:`), `is_third` in Spielen und
  Begegnungen. Legs wie das Finale, Vorschlag **vor** dem Finale, Schreiber wie im Halbfinale (Viertelfinal-Verlierer),
  Anzeige unter dem Finale, Sieger-Karte zeigt „Platz 3“.
- Erste K.-o.-Runde nach Gruppen: **keine Paarung aus derselben Gruppe** (wird automatisch getauscht).
- **Freilose nach Gruppen: Gruppensieger zuerst** (dann Zweite …); innerhalb desselben Platzes wenigste abgegebene Legs der
  Gruppenphase, Gleichstand → höherer Average (Wunsch des Nutzers; Zwischenstände „nur Average“ bzw. „Legs vor Platz“ verworfen). `S.byesByRecord` in `syncGroupStage` (K.-o. und Trostrunde).
- **K.-o. nach Gruppen über Kreuz** (Testabend 02.12.2026: 2 × 5er, alle weiter – 1. und 2. derselben Gruppe trafen sich in Runde 2,
  beide Gruppensieger in einer Hälfte, weil die Freilose der Reihe nach vergeben wurden): `byesByRecord` tauscht nur noch die
  Freilos-Berechtigten auf Freilos-Plätze (möglichst mit gleichem Gruppenplatz) und verteilt dann je (Gruppenplatz, Freilos ja/nein)
  so um, dass Duelle derselben Gruppe möglichst spät kommen (Kosten 50^(8 − Runde), Runde = höchstes Bit von Platz-XOR).
  Der Plan beim Start (`G:g:r` nach `seedOrder`) ist schon über Kreuz; Sicherheitsnetz gegen Gruppen-Duelle in Runde 1 bleibt.
- **Spielmodus 170** (Nutzerwunsch 30.12.2026; `startScore` in service.js: 170/301/501/701): überall wählbar, Standard bleibt 501.
  Legs aus 170 sind kein Shortleg/Shortgame; `bestLeg` in `statsOf` nur, wenn die Auswahl ausschließlich 170er-Spiele enthält (`isShortStart`).
- **Best of 2 Legs** (Nutzerwunsch 15.12.2026, Unentschieden möglich): nur Gruppenphase / Jeder gegen jeden mit Einzel/Doppel
  und freie Spiele; nicht K.-o., Liga, Mannschaft. In `competitions.legs_to_win` und `group_legs` steht dafür **0** (`BO2`),
  die Spiele bekommen `legs_to_win = 2` + `games.draw_ok = 1`; `computeState` beendet bei 1:1 mit `draw` (kein Sieger,
  Begegnung ohne `winner_entrant_id`, Tabelle 1 Punkt je Seite). Von Hand nur 2:0, 0:2, 1:1. Tabelle zeigt „U“, wenn es Unentschieden gibt.
- Best of: Gruppenphase, K.-o., optional „mehr Legs ab Achtelfinale/Viertelfinale/Halbfinale/Finale“;
  zusätzlich **Best of je Gruppengröße** (z. B. 4er Bo3, 3er Bo5), gewählt beim Start.
- **Gruppen gleichmäßig abarbeiten:** Freies Board bekommt die Gruppe mit der meisten offenen Spielzeit
  (offene Spiele × Legs), bei Gleichstand weniger laufende Spiele. Keine festen Board-Gruppen-Zuordnungen (bewusst so gewünscht).
- Tabellen: Sieg 2, Unentschieden 1 (nur Mannschaft); dann Spiel-/Leg-Differenz; bei Punkt- und Leg-Gleichstand
  **direkter Vergleich** (Mini-Tabelle der Gleichstehenden: Punkte, Spiel-, Leg-Differenz), **danach Average**
  (Nutzerwunsch; `headToHead` in `schedule.js`, Zeilen mit `byH2h` zeigen „(dV)“). Zurückgezogene (`withdrawn=1`) ganz hinten.
- **Rückzug** (`withdrawEntrant`/`reinstateEntrant`, Knopf „Rückzug“ auf der Turnierseite): offene und künftige Spiele
  gewinnt der Gegner kampflos (`games.walkover=1` + `manual_legs`, laufendes Spiel behält den Stand des Zurückgezogenen;
  künftige über `walkoverIfWithdrawn` in `refreshReadiness`). `entrants.withdrawn`: 1 = vor Ende der Gruppenphase/Liga
  (Tabelle hinten), 2 = danach (Tabelle bleibt, K.-o.-Plätze sind vergeben). Zurückgezogene schreiben nicht.
  Aufheben entfernt die Walkover-Wertungen (gesperrt, wenn Folgespiele begonnen haben).
- Mannschaften: Spielplan pro Begegnung als `E`/`D`-Folge (z. B. `EEEEDDEEEE`), Aufstellung pro Spiel am Tablet oder im Spielbericht;
  in K.-o.-Runden ungerade Spielanzahl nötig. **Liga des Vereins: `EEEEDDEEEEDD`**, offiziell über 3K.
- **Liga mit Mannschaften: Board 1/2 im Wechsel** (Nutzerwunsch, Liga spielt an 2 Boards): `boardNext` legt ungerade Spiele aufs
  erste, gerade aufs zweite Board der Liste (bzw. der Board-Auswahl der Liga) (`teamBoardOf`, `fitsBoard`), je Board strikt das nächste Spiel der Reihe nach (sonst wartet es).
  **Höchstens 2 Spiele je Begegnung gleichzeitig** (laufend + angezeigt, `fxActive`/`fxRoom`; Nutzer: liefen Spiel 1 und 2 ohne Board,
  zeigte der Fernseher schon 3 und 4) – nächstes Spiel erst, wenn eines vorbei ist. Gilt auch für **im Spielbericht fest zugewiesene**
  Spiele (Warteschlange): Ligaspiele aus der Warteschlange nur bei Platz (`fxRoom`) und nur an freien Boards – wartet ein Ligaspiel
  hinter einem laufenden, belegt es keinen Platz (sonst blieb das andere Board leer, Nutzertest 05.12.2026).
  **Schreiber = Mannschaft, keine Person:** ungerade Spiele Gast, gerade Heim (`enrichGame` → `marker_name` „Team (Gast)“,
  `marker_side`; `assignMarker` setzt bei `mode='team'` keinen Spieler, `setMarker` verboten).
- **Heim/Gast tauschen** (Nutzerwunsch; `swapHomeAway`, `POST /api/fixtures/:id/swap`, Admin): Heim = `entrant1` (Seite 0),
  beim Start ausgelost. Tausch nur vor dem ersten Wurf der Begegnung; tauscht Entrants, a/b der Spiele und `fixture_lineups.side`
  (zweistufig wegen Primärschlüssel), besetzt die 2. HZ neu (Weiterrücken hängt vom Gast ab).
- **Spieltagskader** (Nutzerwunsch, Kader teils 20 Spieler): Auswahlfelder **Spieler 1–8** (Reihenfolge wird gespeichert), Knopf
  **„In den Spielbericht übernehmen“** (je ein gemeinsamer Knopf für beide Mannschaften, wie „Kader speichern“; Mannschaften ohne Auswahl werden übersprungen) = Kader speichern + Spieler 1–4 als Einzel 1–4 der 1. HZ, **Doppel leer** (Variante A; Halbzeit-
  Aufstellung erlaubt leere Doppel, nicht halb besetzte). **Spielbericht zeigt nur Kader + Spieleliste** (Nutzerwunsch „zu unübersichtlich“):
  Halbzeit-Blöcke entfernt, Spieler je Spiel direkt in der Zeile wählen (`setLineup` auch nur für eine Seite, `{a}` oder `{b}`, `[]` = leeren),
  am Handy jede Zeile als Karte (`.games-table`, `data-label`). Je Mannschaft und Begegnung **höchstens 8** Spieler (`setSquad`,
  `PUT /api/fixtures/:id/squad`, in `fixture_lineups` als `half = 0`); Halbzeit-Aufstellung, Einzelspiel-Aufstellung (`setLineup`)
  und Auswahl am Tablet (`lineupForm`, `game.squads`) nur aus dem Kader. Gespielte bleiben Pflicht; Entfernte → ihre offenen
  Spiele und die betroffene Halbzeit-Aufstellung werden freigegeben.
- **Aufstellung je Halbzeit** (Nutzerwunsch; `setHalfLineup`, `PUT /api/fixtures/:id/lineup`, Tabelle `fixture_lineups`,
  nur wenn beide Halbzeiten gleich aufgebaut sind, `halfPlan`): je Mannschaft Einzel-Positionen + Doppelpaare; 1. HZ i gegen i,
  2. HZ Gast rückt einen weiter (Heim 1 – Gast 4, Heim 2 – Gast 1 …). Doppel werden mit den Einzeln festgelegt. Jede Seite einzeln
  speicherbar; begonnene Spiele unveränderbar. Spielbericht: **„Als PDF speichern“** (Nutzerwunsch statt „Ergebnis für 3K kopieren“; `reportPdf` in admin.js =
  Druckansicht im neuen Fenster + `print()`, keine PDF-Bibliothek; Dialog `openDialog(…, 'xl')` fast bildschirmbreit),
  darunter **Highlights der Begegnung** (`fixtureHighlights` = `recordsOf` der Begegnung) für 3K: Kategorien **180 und 171er (171–177)
  getrennt** (Nutzerwunsch), Highfinish ≥ 100, Shortleg ≤ 18, Bullfinish; je Spieler eine Zeile mit Anzahl (`highlightLines` in admin.js).

**Ergebnis von Hand** (Admin, nur Wettbewerbsspiele; `setResult`/`clearResult`, `PUT/DELETE /api/games/:id/result`):
Spalten `games.manual_legs1/2`; `computeState` übernimmt sie (finished, winner, legsWon, `state.manual`), Aufnahmen bleiben
für die Statistik. Gültig nur, wenn genau eine Seite `legs_to_win` hat. Undo am Tablet dann gesperrt.

**Schreiber** (jedes Wettbewerbsspiel hat einen festen Schreiber aus den Teilnehmern)
- „Frei“ = spielt oder schreibt gerade kein laufendes Spiel und steht auch in **keinem anderen Spiel, das an einem Board
  als nächstes dran ist** (aufs Board geholt, wartend hinter einem laufenden Spiel oder vorgeschlagen; `busyPlayers(id, soonIds)`
  mit `soonGameIds()` = `boardNext()`). Nutzer-Wunsch: Schreiber eines wartenden/nächsten Spiels spielte selbst im nächsten Spiel.
  Neu geprüft bei jedem Statuswechsel eines Spiels, nach dem Turnierstart und bei Board-Änderungen (`replanBusyMarkers`). Beim Holen/Start werden beschäftigte geplante Schreiber neu eingeteilt.
  Endet ein Spiel, werden geplante Schreiber „nach oben“ korrigiert (z. B. gruppenfremd → eigene Gruppe), sonst bleiben sie stabil.
  **Spätere Gruppenspiele** (nicht auf einem Board, nicht gerade vorgeschlagen) planen den Schreiber **immer aus der eigenen
  Gruppe**, auch wenn er gerade spielt/schreibt; „frei“ wird erst geprüft, wenn das Spiel dran ist (`imminent` in
  `assignMarker`/`replanBusyMarkers`). Vorher standen dort während laufender Spiele oft gruppenfremde Schreiber (Nutzer-Test).
- Anzeige deutlich (blau): eigene Zeile auf der Live-Kachel, großer Kasten auf der „Nächstes Spiel“-Anzeige, Etikett in der Spieleliste.
- Gruppe: freier Spieler **derselben Gruppe**, fair (wer am wenigsten geschrieben hat); sonst ein anderer freier Teilnehmer.
- K.-o. Runde 1: freie Spieler. Ab Runde 2: **Verlierer der Vorrunde in der Reihenfolge ihres Ausscheidens**, jeder höchstens ein Spiel; der Rest hat frei.
- Gruppen + K.-o.: **in der Gruppe Ausgeschiedene müssen mindestens ein K.-o.-Spiel schreiben**, vor den K.-o.-Verlierern, Reihenfolge = Ende ihrer Gruppe.
- Turnierleitung kann Schreiber von Hand setzen (bleibt fest) oder auf automatisch zurückstellen.

**Tablet / Boards**
- **Nächste Begegnung je Board** berechnet der Server (`boardNext` in `service.js`); Tablet und Live-Ansicht zeigen dieselbe.
  Regeln: zugewiesenes Spiel (Warteschlange) zuerst; sonst freie Spiele in fairer Gruppenreihenfolge (Last wird nach jedem
  Vorschlag fortgeschrieben → verschiedene Gruppen); niemand spielt an zwei Boards; wer gerade spielt oder schreibt, wird
  nicht vorgeschlagen. **Vorschläge bleiben stehen** (Testabend 02.12.2026: startete ein Tablet, sprangen die anderen Boards
  auf andere Spiele um): `shownNext` merkt den letzten Vorschlag je Board, er bleibt, solange er noch möglich ist; beim
  Turnierstart vergessen (`forgetShownNext`). **Alle Boards werden genutzt** (Nutzerwunsch „Variante 2“, z. B. Jeder gegen jeden mit 6 Spielern
  auf 3 Boards): Schreiber blockieren kein Board, sie werden danach eingeteilt; ist niemand frei, hat das Spiel keinen
  Schreiber und Tablet/Live zeigen „Schreiber: selbst“ (vorher blieb ein Board leer). Die Auswahl in `boardNext` hängt
  bewusst nicht von den Schreibern ab (sonst ändert das Einteilen die Vorschläge).
  **Hat der Server für ein Board nichts, wartet es** (Training 30.12.2026, 6 Spieler auf 3 Boards: dieselben Spieler an zwei
  Tablets): das Tablet sucht online nie selbst ein Spiel aus, sondern zeigt „Board 3 hat gerade Pause“ (`renderNext`, `waiting`).
  **Niemand an zwei Boards** (Nutzerwunsch 30.12.2026): `openGame` lehnt mit 409 ab, wenn ein Spieler in einem anderen laufenden Spiel steht
  (`checkPlayersFree`; Schreiben zählt nicht, `addVisit` prüft bewusst nicht: offline). Das Tablet legt das Spiel zurück und zeigt die nächste
  Begegnung. Zugewiesene Spiele mit beschäftigtem Spieler überspringt `boardNext` (nächstes zugewiesenes, sonst freies Spiel);
  bei Ligaspielen wartet das Board, die Reihenfolge bleibt.
  **Wer zuerst angezeigt wird, behält sein Spiel** (Nutzerwunsch 30.12.2026, gilt für alle Boards gleich: Spieler könnten schon bereitstehen; laufende
  Spiele wechseln nie): `held` in `boardNext` geht auch zugewiesenen Spielen anderer Boards vor (nicht: eigenes zugewiesenes Spiel, Liga). `shownNext`
  merkt nur freie Boards. Tablet fragt vor dem Start `announcedElsewhere` (`GET /api/games/:id/announced?board=`): Startseite → Meldung und
  neues Spiel; bewusst aus der Liste → Rückfrage, danach sucht das andere Board neu.
  **Ausnahme „kein Leerlauf“** (Nutzerwunsch 31.12.2026: „in der Spielreihenfolge so auswählen, dass kein Leerlauf ist“): Bliebe ein Board leer und
  würde durch Tauschen nur angezeigter Spiele ein Board mehr belegt, zieht `fillIdleBoards` andere offene Spiele aus dem Plan vor (so wenige
  Tausche wie möglich, begrenzte Suche). Laufende, fest zugewiesene und Ligaspiele bleiben. 6 Spieler auf 3 Boards: 15 Spiele in 5 vollen Runden.
- **Boards je Wettbewerb** (Nutzerwunsch, z. B. nur 4 Spieler auf 2 Boards): `competitions.boards` (JSON-Liste, `null` = alle;
  `cleanBoards`/`parseBoards`), im Formular „Gespielt wird auf“ (Häkchen), **auch nach dem Start änderbar**. `boardNext` schlägt Spiele
  nur auf erlaubten Boards vor (`onBoard`); Von-Hand-Zuweisung und „Andere Partie wählen“ bleiben frei.
- Jedes Tablet ist einem Board zugeordnet (localStorage). Freies Board zeigt **die nächste Begegnung groß** mit Start-Knopf,
  „Andere Partie wählen“, **Aufbau „Anzeigetafel“** (Nutzerwahl 11.12.2026 aus 3 Entwürfen; `renderNext`, `.nx-*` in scorer.css): Kopf „Nächstes Spiel“ +
  Turnier/Runde, Namen nebeneinander mit „gegen“ (hochkant untereinander), Kästchen Spiel/Länge/Ausbullen/Schreiber, großer grüner Start,
  QR rechts (hochkant klein unten); Kopfzeile nur Board + „Menü“ (`startMenu`: Board wechseln, Spieleliste, Vollbild, Abmelden).
  **Kein Anwurf-Tausch und kein Anwurf-Punkt auf der Startseite** (Nutzerwunsch: geht im Spiel). Im Spiel vor dem ersten Wurf: deutlicher Anwurf-Balken mit
  „Anwurf tauschen“, zusätzlich Antippen des anderen Spielerfelds. Mehrere freie Boards bekommen verschiedene Begegnungen ohne gemeinsame Spieler.
- **QR-Code zur Turnierseite** (Wunsch) auf der „Nächstes Spiel“-Anzeige des Tablets (nur Wettbewerbsspiele):
  `location.origin + /turnier#/c/<id>` bzw. die **Internetadresse** aus Einstellungen → „Von außen erreichbar“ (`settings.public_url`,
  `savePublicUrl`, ergänzt `https://`, ohne Schrägstrich am Ende; Tablet merkt sie in localStorage `dm_public_url`; Nutzer hat eine
  Domain bei Cloudflare, Tunnel gibt nur `/live`, `/turnier`, `/api/live|public`, Dateien frei), rechts im Querformat bzw. unten im Hochformat, weißer Kasten. Erzeugt im Browser mit
  `public/js/vendor/qrcode.js` (qrcode-generator 1.4.4, MIT, Kazuhiko Arase – eingebundene Datei, keine npm-Abhängigkeit).
- **Live ab „Spiel starten“** (Nutzerwunsch 11.12.2026: Fernseher zeigte das Spiel erst ab dem ersten Wurf): `games.opened`,
  `openGame`/`closeGame` (`POST /api/games/:id/open|close`); `syncGame`: Status `live` bei Aufnahmen **oder** `opened` + Board + beide
  Seiten. Tablet: `startOnServer` in `pick` und nach neuem freien Spiel (nur mit Board, offline still), `leftGame` beim Verlassen ohne
  Wurf/offene Eingaben → `close`. Board wechseln/entfernen und „Partie abbrechen“ setzen `opened` zurück. Folge: Heim/Gast-Tausch nur
  bis zum Start des ersten Spiels; Spieler/Schreiber gelten ab Start als beschäftigt.
- **Freies Spiel ohne Wurf verlassen = gelöscht** (Nutzer 16.12.2026: am Board 2 standen über 10 offene „Karsten vs Florian“):
  `closeGame` löscht freie Spiele ohne Aufnahme (`{deleted: true}`), Turnier-/Ligaspiele werden wie bisher nur wieder offen.
  Aufräumen alter Reste: `deleteIdleFriendlies`, `POST /api/games/cleanup-friendly`, Knopf „Offene freie Spiele löschen“ unter Boards → Spielaufruf.
- Ein laufendes Spiel kann kein anderes Tablet übernehmen; ein zugewiesenes nur nach Rückfrage.
- **Partie abbrechen** (Tablet, „Menü“ → „Partie abbrechen“, auch Rolle Schreiber; `abortGame`, `POST /api/games/:id/abort`):
  freies Spiel → gelöscht; Wettbewerbsspiel → alle Aufnahmen gelöscht, Board frei, wieder offen. Beendete Spiele nicht.
  Nur online; offene Outbox-Eingaben des Spiels werden verworfen.
- **An einem Board läuft immer nur ein Spiel** (21.12.2026): `openGame` und das Umhängen laufender Spiele lehnen mit 409 ab (`checkBoardFree`),
  das Tablet zeigt „Auf Board 1 läuft noch …“. `addVisit` prüft das bewusst nicht (offline geworfene Aufnahmen dürfen nicht verloren gehen).
- **Nach einem Verbindungsaussetzer neu laden** (21.12.2026): `liveStream({ reconnect })` in common.js, für Scorer, Verwaltung, Turnierseite und `/tv`
  (vorher zeigte das Tablet das alte nächste Spiel). **Verspätete Antworten:** vor jeder Abfrage `Outbox.rev(id)` merken und als `since`
  an `Outbox.setServer` geben; wurde inzwischen etwas eingegeben, wird die Antwort verworfen (Test: `test/outbox.test.js`).
- **Live-Verbindung baut sich selbst neu auf** (23.12.2026, Handy blieb von außen bei „VERBINDE…“): `EventSource` gibt nach einer HTTP-Fehlerantwort
  (Cloudflare 503/530) endgültig auf; `liveStream` verbindet dann nach 3 s neu (steigend bis 20 s) und erneuert die Verbindung nach mehr als 10 s
  im Hintergrund (Handy entsperrt). Rückgabe ist kein `EventSource`, nur `{ onopen, onerror }`.
- **Board/Start nachmelden** (23.12.2026, am Trainingsabend stand live „–“ statt des Boards): Scheitern `PUT …/board` oder `POST …/open` beim
  „Spiel starten“ am Netz, merkt sich das Tablet Spiel + Board (`startsTodo`, localStorage `dm_starts_todo`) und meldet nach (`sendStarts`, alle 4 s
  und bei neuer Verbindung). Nur wenn das Spiel noch kein Board hat; eine Wahl der Turnierleitung bleibt.
- iPhone unterstrich Namen/Zahlen gepunktet (hielt sie für Adressen): `format-detection` in allen Seiten und im Worker.
- Knöpfe in der Kopfzeile des Scorers 48 px hoch (flaches Querformat 42 px), vorher 32 px.
- **Nach Spielende** (21.12.2026): nach 30 s (Nutzerwunsch, vorher 60) ohne Berührung zurück zur Startseite (`startAutoNext`, nur mit festem Board, wartet bei offenem
  Fenster); freie Spiele: Knopf „Revanche“ (`rematch`, Anwurf getauscht, erst wenn alles übertragen ist).
- **Aufnahme korrigieren** (Nutzerwunsch 21.12.2026, ausdrücklich **nur im laufenden Leg**; Menü, `correctDialog`/`correctEntry` in scorer.js,
  Regeln `Game.editVisit`, `correctVisit`, Outbox-Operation `edit`): Liste des Legs je Spieler, antippen, neue Zahl. Abgelehnt, wenn spätere
  Aufnahmen nicht mehr passen oder das Leg damit beendet wäre (→ Undo). Spätere Busts bleiben Bust.
- Offline-Puffer: Eingaben zuerst lokal, Übertragung mit `client_id` (keine Doppelungen) und `base` (Konflikt → Server-Stand gewinnt).
- **Checkout-Wege** (Double Out) aus fester Tabelle nach dartcoach.de/dart-checkout (`CHECKOUT_TABLE` in `shared/darts.js`,
  erste Empfehlung, D25 = „Bull“, S25 = „25“). Mindest-Darts/Bull-Finish rechnet weiter der Algorithmus (`shortestPath`).
- Rest im Checkout-Bereich **grün**, Bogey (159, 162, 163, 165, 166, 168, 169 bei Double Out) **orange** – Scorer und Live.
  Tasten 1/2/3 im Checkout-Bereich grün; **gedrückt halten** (450 ms) = Checkout mit so vielen Darts.
- **Eingabeart je Tablet** (oben „Menü“ → „Eingabe: jeden Pfeil einzeln / ganze Aufnahme“, localStorage `dm_input_mode`): ganze Aufnahme oder
  **Pfeil für Pfeil** (Double/Triple vorwählen, dann Zahl; 25, Bull, 0; ⌫ letzter Pfeil; OK = Rest der Pfeile 0).
  Automatisch eingetragen nach 3 Pfeilen, bei Checkout (Dart-Anzahl und Bull-Finish ergeben sich) und bei Bust
  (`Darts.evaluateDarts`; Rest 0 ohne Doppel → `bust: 1` an den Server). Gespeichert wird nur die Summe je Aufnahme.
  Hochkant: Double/Triple mindestens 52 px hoch (bis 88), 25/Bull/0/⌫/Undo/OK 48–76 px (Nutzer 15.12.2026: Double/Triple waren nur 20 px hoch; Block am Ende von `scorer.css`). Quer (≥ 761 px breit): links Double/Triple ⅓, Sondertasten ⅔ der Höhe; bei ≤ 520 px Höhe kleinere Pfeil-Kästchen und flacherer Anwurf-Balken.
- **Vollbild beim ersten Antippen** (Nutzerwunsch, Adresszeile störte ohne installierte App): `enterFullscreen` in scorer.js
  (`pointerup` im Capture – bei Fingern erlaubt Chrome das Vollbild erst beim Loslassen, mit `pointerdown` klappte es nur bei zwei
  schnellen Tipps, 25.12.2026; `requestFullscreen({navigationUI:'hide'})`, nicht wenn `display-mode: fullscreen`), je Gerät
  abschaltbar im Menü („Vollbild aus-/einschalten“, localStorage `dm_fullscreen`).
- **Spielansicht wie der 3K-Scorer** (Nutzerwahl 13.12.2026, Entwurf B; nur der Aufbau, eigene Farben, kein 3K-Aussehen): oben Namen + Rest
  groß (aktiver Spieler: grüner Rahmen ums Restfeld), Legs „1 : 0“ in der Mitte; je Spieler Kästchen 100+, 140+ (= 140–179, `count140 + count171`),
  180, Ø, Leg-Ø, Darts + Checkout-Weg (`.sb-*`); unten links Schnelltasten, rechts Aufnahmezeile (Zahl mittig über der 2, daneben „Rest“)
  und Ziffern `1 2 3 Undo / 4 5 6 ⌫ / 7 8 9 OK / 0` (OK über zwei Reihen, 0 über drei Spalten). **OK dunkel mit grünem Rand und grüner Schrift** (Nutzerwahl 13.12.2026, volle grüne Fläche war zu hell; gilt auch für „Pfeil für Pfeil“). **Keine letzten Aufnahmen.**
  **Schrift Rajdhani im ganzen Scorer** (nur 700, `body.scorer` setzt `--font-*`; Nutzerwahl aus 4 Schriften). **Averages überall mit Punkt**
  (Nutzer 13.12.2026; `avgDot` im Scorer, `fmt1`/`avg1` in turnier.js, `avgOf`/`fmtAvg` in der Verwaltung; Checkout-Quote in % bleibt mit Komma).
  **Besser ablesbar und tippbar** (Nutzerwunsch 01.01.2027, Entwurf nach Bewertung mit dem Skill Impeccable bestätigt): Tasten heller als der Hintergrund
  (`--key*` auf `body.scorer`); Schnelltasten ab 761 px Breite immer über beide Reihen, „Aufnahme“ steht im leeren Eingabefeld; Rest (quer) und Checkout-Weg (`--co`) größer;
  Anwurf-Balken liegt vor dem ersten Wurf über den noch leeren Kästchen (`.sb-stats.pre`), damit die Tasten danach nicht verrutschen; Meldungen oben statt
  über den Tasten; nach einer unmöglichen Zahl (179) beginnt die nächste Ziffer neu; ohne Verbindung steht „Keine Verbindung“ in der Kopfzeile; hochkant/Handy Namen in
  zwei Zeilen (Doppel: je Partner eine); Spielende mit großem Ergebnis (`.fin-score`) und großem grünen „Nächstes Spiel“ (`.fin-act`). Ältere Einträge unten zu Spielerfeldern/Tasten sind überholt, wo sie widersprechen.
- **Scorer aufgeräumt** (Wunsch): Kopfzeile nur Board, Leg, Best of, Schreiber und „Menü“ (Eingabeart, Spieleliste, Vollbild, Partie
  abbrechen); Spielerfelder nur Rest, Ø, **Leg-Ø** (Nutzerwunsch 09.12.2026, `legAverage` in `shared/game.js`), Darts, Checkout-Weg; **keine letzten Aufnahmen** (Nutzerwunsch 09.12.2026 „wirkt überladen“; wartende Eingaben zeigt oben `#sync`); Ø/Leg-Ø/Darts
  immer in einer Zeile (`container-type` + `cqi`, nur Handy ≤ 560 px bricht um) (180er/Checkout-Quote in der Auswertung am Ende); kein
  „am Wurf“-Schild und kein „Name wirft“ über der Eingabe (Nutzerwunsch 09.12.2026; grüner Rahmen genügt, im Doppel ist der Werfende im
  Spielerfeld hervorgehoben; Double/Triple erkennt man an der leuchtenden Taste); flache Tasten, Schnelltasten umrandet.
- **T-Form auch hochkant** (Testabend 02.12.2026, Schrift/Schnelltasten zu klein, Vertippen): oben Spielstände (hochkant ≥ ⅓ Höhe),
  unten links Schnelltasten groß, rechts Ziffern; Tastenabstand 12 px, zwischen den Blöcken 24 px (bei ≤ 640 px Höhe 8/16 px);
  Ziffern, Ø/Darts, Checkout-Weg, Legs in `dvh`-abhängiger Größe. Nur Handy < 761 px Breite stapelt Schnelltasten über den Ziffern.
  Blöcke am Ende von `scorer.css`.
- **Tasten zählen beim Aufsetzen** (Testabend: Eingaben gingen beim schnellen Tippen verloren – zwei Finger = Zoom-Geste, verrutscht
  = Wischen, Neuaufbau nach „OK“ unter dem Finger): `tapKey` in scorer.js (`pointerdown`, `touch-action: none` auf `.s-input .key`,
  `click` nur noch für Tastatur mit `detail === 0`). Grüne 1/2/3 (`checkoutKey`): Ziffer erst beim **Loslassen**, Halten = nur Checkout ohne Ziffer (Nutzertest 09.12.2026: beim
  Halten stand sofort 79 − 3 = 76 in der Vorschau, durch das Neuzeichnen brach das Halten teils ab; `pointerleave` nur bei `isConnected`); Loslassen wird
  auch nach Neuaufbau erkannt (Listener am `window` je `pointerId`), sonst würde ein Tipp zum Checkout.
- **Querformat muss ohne Abschneiden passen** (geprüft 800×480 bis 1280×800): Rest-Größe hängt auch von der Bildschirmhöhe ab, Tasten teilen sich den übrigen Platz (`@media (orientation: landscape)` am Ende von `scorer.css`). Pfeil-Kästchen heißen `.dslot.cur`, nicht `.next` (`.next` ist die „Nächstes Spiel“-Anzeige).
- **Rest-Vorschau** (Wunsch, `updatePreview` in `scorer.js`): getippte bzw. einzeln eingegebene, noch nicht bestätigte
  Aufnahme → Spielerfeld zeigt neuen Rest (**ohne** gepunktete Linie und ohne „vorher …“, Nutzerwunsch 13.12.2026), Checkout-Weg mit den übrigen Pfeilen
  (`checkoutSuggestion(rest, doubleOut, übrigePfeile)`), „Bust“ in Rot.
- Doppel: Partner werfen abwechselnd, im nächsten Leg beginnt der andere.
- **Ausbullen** (Einstellung „Ausbullen ab 30/45/60/75/90 Darts“, je Spieler und Leg; auch freie Spiele): Haben beide die Grenze
  erreicht, sperrt das Tablet die Eingabe und fragt, wer den Bullwurf gewonnen hat → Leg an diesen Spieler (Aufnahme mit `bull=1`,
  0 Darts). Anzeige „Darts 39/45“; Live: „Ausbullen“-Streifen, danach 5 s „Bull“. Undo nimmt den Bullwurf zurück.

**Live-Ansicht**
- Kompakte Kacheln (Board, Best of, Runde, Schreiber, Rest, letzte Aufnahme, Darts, Avg, Legs; **kein Leg-Avg** – Nutzer 11.12.2026: 8 Spalten waren zu unübersichtlich und zu klein, Leg-Ø nur am Tablet), gruppiert nach Turnier
  bzw. Mannschaftsbegegnung mit Zwischenstand. Dazu **„Als Nächstes an den Boards“** (wie am Tablet, mit Schreiber):
  normale Live-Seite: **Kästen „Nächstes Spiel“ oben im selben Raster wie die Spielkarten** (Wunsch; vorher Streifen); **TV-Modus: eigene Kacheln „Nächstes Spiel“ (orange) im selben Raster und genauso groß
  wie die laufenden Spiele**, nach Board sortiert. Keine Ergebnisliste.
- **„Nächstes Spiel“ nur an freien Boards** (Nutzerwunsch 05.12.2026, Turniere und Ligen): läuft an einem Board ein Spiel, zeigen
  Live/TV dort nichts, auch kein zugewiesenes Spiel aus der Warteschlange (früher „Danach an diesem Board“). Filter in `liveNext`;
  `boardNext` (Warteschlange, Schreiber-„bald dran“) bleibt unverändert.
- Kopfzeile der Live-Seite nur noch „Turniere & Statistiken“ (Links „Verwaltung“ und „TV-Modus“ entfernt, Nutzerwunsch: von außen
  per Tunnel nicht erreichbar; Fernseher öffnet `/tv` direkt).
- Nach einem Checkout 5 Sekunden „Check“ auf der Kachel, dann das neue Leg.
- **Weißer Punkt = Anwurf** im laufenden Leg, bleibt fest beim Spieler (normale Ansicht und TV); wer dran ist, zeigt
  der grüne Rahmen. (Ein „ANWURF“-Schild und ein mitwandernder Punkt wurden ausprobiert und abgelehnt.)
- **Kopie bei Cloudflare** (Nutzerwunsch „Weg 2“: Statistiken erreichbar, auch wenn der Pi aus ist; Pi dauernd an und Server im
  Internet verworfen): `server/kopie.js` + Worker `deploy/cloudflare-kopie.mjs`. Einrichten mit API-Schlüssel (Einstellungen → „Kopie bei
  Cloudflare“, `POST /api/settings/kopie`): Zone aus `public_url` suchen, KV `dartscorer-kopie` anlegen, Worker hochladen (Bindung `KOPIE`),
  Route `<host>/*`. Worker fragt immer zuerst den Pi (Tunnel), nur bei 52x/530/Abbruch Kopie. **Je Seite ein KV-Eintrag** (`a:<Pfad?…>`,
  `f:<Pfad>` mit Metadaten `{t}`, `meta`), weil die kostenlose Stufe nur 10 ms CPU je Anfrage erlaubt (eine große gzip-Kopie war
  zu riskant); Hochladen per `/bulk` nur geänderter Einträge (Hash je Eintrag in `settings.kopie_keys`, 1000 Schreibvorgänge/Tag),
  Entferntes per `/bulk/delete`; Takt: 1 min nach Änderung, höchstens alle 5 min, beim Start; Worker wird nach Updates neu hochgeladen
  (Hash). Getestet nur mit nachgestelltem Cloudflare (`test/kopie.test.js`), am echten Konto noch nicht.
- **Online-Anmeldung zum Training** (Nutzerwunsch 08.12.2026, ersetzt die wöchentliche WhatsApp-Umfrage; Pi läuft nur an Trainings-
  und Ligatagen; Vereins-Code **freiwillig** (Nutzerwunsch: erst ohne; leer = kein Code-Feld, `needsCode`), ohne Anmeldeschluss, auch Gäste: freie Namenseingabe → Spieler wird angelegt): Seite `/anmeldung`
  und `/anmeldung/api` im **Worker**, immer dort (nicht zum Pi weitergeleitet). `reg:meta` vom Pi (`signupMeta` in kopie.js: on,
  weekday, codeHash = SHA-256 von Code klein, names für Vorschläge, closed = Tage mit gestartetem Training); Zu-/Absage =
  `s:<JJJJ-MM-TT>:<Name klein>` mit allem in den Metadaten `{n, c, t}` (KV-Liste liefert sie ohne Einzel-Lesen; Liste ist bei
  Cloudflare evtl. verzögert → eigene Eingabe wird in die Antwort gemischt). Datum = heute, falls Trainingstag und nicht closed,
  sonst nächster (Europe/Berlin). Pi: `importSignups` am Trainingstag beim Start und alle 2 min (`wait.poll`): legt
  „Training TT.MM.JJJJ“ nach Vorlage an (`anm_template`, sonst zuletzt angelegtes Einzel-Turnier; `anm_comp_<Tag>`), neue Namen als
  Spieler (Vergleich ohne Groß/Klein), Zusagen rein, Absagen raus; nur solange Entwurf.
  **Änderungen von Hand haben Vorrang** (25.12.2026; vorher machte der Abgleich sie nach 2 min rückgängig): jede Angabe wird nur einmal
  übernommen (`settings.anm_sync` = `{comp, done, ids}`, `syncState`), Abweichungen von `ids` stammen von der Turnierleitung; eine neuere
  Angabe desselben Namens zählt wieder. Darum schickt die Teilnehmer-Auswahl `base` mit (`changeEntrants`: nur die Unterschiede
  speichern), sonst würfe eine länger offene Seite inzwischen Angemeldete endgültig hinaus.
  Einstellungen: Einstellungen → „Online-Anmeldung zum Training“ (`/api/settings/anmeldung`, `anm_on/anm_weekday/anm_code/anm_template`).
  **Liste mit „Entfernen“** (Nutzerwunsch 12.12.2026): `signupList`/`removeSignup` in kopie.js (`GET …/anmeldung/list`, `POST …/remove`),
  Datum wie im Worker (`signupDay`); Entfernen = KV-Eintrag per `/bulk/delete` löschen + aus dem Training (nur Entwurf) austragen, Spieler bleibt.
  `settings.anm_removed` (Schlüssel → Zeitpunkt `t` der entfernten Angabe, 3 Wochen) filtert in `signupKeys`, weil die KV-Liste
  verzögert sein kann; neuere Anmeldung desselben Namens zählt wieder.
  **Nur „Ich bin dabei“** (Nutzerwunsch 12.12.2026: wer nicht kommt, ist uninteressant): Seite und Verwaltung zeigen nur Angemeldete;
  „Doch nicht dabei? Hier austragen“ speichert intern weiter `c: 0` (Pi trägt aus), wird aber nirgends angezeigt.
- **Turniere von zuhause anlegen** (Nutzerwunsch 01.01.2027, Pi aus): Seite `/anmeldung/anlegen` im Worker, nur mit Schlüssel (`settings.anm_key`, zufällig; Link/QR
  `#key=…`, am Handy localStorage `dm_plan_key`, Kopfzeile `X-DM-Key`; `reg:meta` enthält nur `keyHash`, dazu `templates` und `done`). Geplantes Turnier =
  `e:<id>` mit Metadaten `{n, d, h, p, x, t}`, Anmeldungen `e:<id>:<Name>` (ein Präfix = eine Listen-Abfrage, 1000/Tag frei). Absagen = `x: 1` statt löschen (Liste
  verzögert). Die Anmeldeseite zeigt `slots` (Training + Turniere). Pi: `importEvents` nur am Turniertag, Entwurf auch ohne Anmeldungen, in der Verwaltung
  gelöscht → kommt nicht wieder; gemeinsamer Abgleich `pull` mit dem Training, Stand je Turnier in `anm_sync_<id>`.
- **Fernseher-Startseite** `/tv` (Pi am Fernseher hat nur eine Maus): Auswahl „Turnier-Live“ (`/live?tv` im Rahmen) oder
  „Ligaspiel (3K Live)“ = externer Link aus der Verwaltung (Einstellungen → Fernseher, Tabelle `settings`, `GET /api/public/tv`),
  bildschirmfüllend per iframe (3K erlaubt Einbetten). Vergrößerung per − / + (iframe kleiner aufbauen + `scale`, localStorage
  `dm_tv_zoom`, Standard 225 % = zwei 3K-Kacheln nebeneinander auf 1920×1080; Liga hat immer 2 Boards). „Auswahl“ unten links zurück; `#turnier`/`#liga` merkt die Wahl.
  **Häkchen „Ligaspiel-Live am Fernseher anbieten (z. B. 3K)“** (Nutzerwunsch 15.12.2026; `settings.tv_extern_on`, fehlt = **aus** (Nutzerwunsch: standardmäßig aus),
  `extern_on` in `tvSettings`): aus = `/tv` zeigt sofort `/live?tv` ohne Auswahl und ohne Knopf „Auswahl“, schaltet per SSE `tv` sofort um; Link bleibt gespeichert.
  Die 3K-Daten-Schnittstelle (live-backend.3k-darts.com) wird **nicht** abgefragt – automatisch „unser nächstes Spiel“
  bräuchte das (bei 3K nachfragen/erlauben lassen). Mauszeiger im TV-Modus nur bei Stillstand ausgeblendet.
- **TV-Modus** `/live?tv` für den Fernseher im Vereinsheim: ganzer Bildschirm ohne Scrollen, Raster je nach Spielanzahl
  (Kachel ideal 2:1 → 1 groß, **2 nebeneinander in der Größe der 2×2-Kacheln, senkrecht mittig** (Wunsch), 3–4 als 2×2, bei **ungerader Anzahl (3, 5 …) die letzte Kachel mittig** in ihrer Reihe (Wunsch), 6 als 2×3), Schrift in `em` relativ zu einer per JS berechneten
  Kachelgröße, Rest-Größe so, dass drei Ziffern in eine Kachelhälfte passen. Turnier/Runde in der Kopfzeile der Kachel, **Darts/Avg/Legs groß** (Fuß 1,1em, Werte und Legs 2,1em; Testabend: vorher unlesbar),
  letzte Aufnahme als Zahl **neben** dem Rest (außen, ca. ⅓ der Rest-Größe; Wunsch: „zuletzt …“ darunter war schlecht lesbar).
  Rest **mittig unter dem Namen** (gleich breite Seitenspalten).
  Deutlicher Abstand zwischen den Kacheln (3 % der Bildschirmhöhe); Raster = größte Restzahl, bei Gleichstand (< 3 %)
  mehr Spalten. Weißer Punkt mit Abstand zum Rest.
  Passt eine Kachel nicht (Checkout-Weg, Ausbullen-Streifen), wird nur dort der Rest verkleinert. Klick = Vollbild. Getestet mit 1920×1080 und 1–6 Spielen.

**Statistiken** (`/turnier`, öffentlich; Server: `records`, `gameDetail`, `/api/public/*`)
- Bestleistungen je Wettbewerb: Shortgame = gewonnenes Leg mit ≤ 18 Darts; **180 und Highscore 171–177 getrennte Kategorien** (Nutzerwunsch, wie 3K; Server liefert weiter `highscore` ≥ 171, `recordsTab` in turnier.js teilt auf); Highfinish = Checkout ≥ 100;
  Bullfinish = Checkout mit `visits.bull_finish`. Im Doppel zählt der Spieler, der geworfen hat (Shortgame: das Paar):
  **am Tablet ausgewählt** (Nutzerwunsch: bei 180, 171–177, Highfinish ≥ 100, Bullfinish fragt `askThrower` in scorer.js „Wer hat
  geworfen?“, vorgewählt laut Reihenfolge; `visits.thrower`, Outbox-Operation `thrower` → `PUT /api/games/:id/thrower`, `setThrower`),
  sonst nach der Wurfreihenfolge. Gilt für `recordsOf` (Bestleistungen, Spielbericht) und `playerStats`.
  Gleiche Werte eines Spielers werden mit Anzahl zusammengefasst.
- Bull-Finish: zwingend (kein Doppel möglich, z. B. 170/167/164/161, 50 mit 1 Dart) → automatisch; sonst Angabe am Tablet
  (**große Frage „Bullfinish?“ mit Ja/Nein mittig** nach jedem Checkout mit möglichem Bull, `askBullFinish` in scorer.js – Nutzerwunsch
  11.12.2026 statt Schalter im Darts-Dialog und Balken unten; Antwort geht gleich mit der Aufnahme als `bull_finish`; `dialog.onclose`
  nur bei `!dialog.open` werten, sonst zählt das Schließen des vorherigen Dialogs als Antwort. `flag`/`PUT …/bullfinish` bleibt für alte Eingaben).
- **Aufnahme-Bereiche überschneidungsfrei** (jede Aufnahme zählt einmal): 180 · 171+ = 171–179 · 140+ = 140–170 ·
  100+ = 100–139 (`shared/game.js` und `playerStats`).
- Averages überall mit einer Nachkommastelle und **Punkt** (72.0, Nutzerwunsch 13.12.2026); Spieldetails zeigen jedes Leg mit allen Aufnahmen und **Average je Leg** beider Spieler (Nutzerwunsch 09.12.2026, `legAvg` in `openGame`, turnier.js; Bust 0 Punkte).
- Reiter „Statistik“: Rangliste je Spieler (`playerStats`, `/api/public/competitions/:id/stats?phase=alle|gruppe|ko`),
  Standard nach Average sortiert, Spalten antippbar; Platz/Name bleiben beim seitlichen Wischen stehen.
  Kein m/w/d-Filter (Geschlecht wird nicht erfasst). Knopf „Live“ öffnet `/live` in neuem Tab.
- **Highlight-Stern** (Nutzerwunsch 17.12.2026): `publicCompetition` hängt an jedes Spiel `highlights` (aus `records`: Art, Wert,
  Seite, Name), `gameDetail` ebenso; turnier.js `hlMark` = goldener SVG-Stern (`--color-highlight`) hinter dem Namen der Seite in Spieleliste
  und K.-o.-Baum, ab 2 mit Anzahl, Liste als `title`; Spiel-Fenster zeigt Kasten „Name: 180, Highfinish 121 …“ (`.gd-hl`). Nur `/turnier`, nicht Verwaltung.
- **Öffentliche Turnierseite überarbeitet** (Nutzerwunsch 25.12.2026): `podium` in stats.js (Plätze 1–3 beendeter Wettbewerbe, ohne Spiel um
  Platz 3 beide Halbfinal-Verlierer auf 3; `winner` in der Turnierliste, `podiumCard`); `gamesTab` in Abschnitten: „Läuft gerade“, K.-o.-Runden
  (neueste oben, erst wenn beide Gegner feststehen), Gruppen/Liga (vorher fehlten K.-o.-Spiele ganz); K.-o.-Baum als Raster mit
  gleich hohen Fächern (`.kb-cell`) und Verbindungslinien, Spiel um Platz 3 in eigener Zeile unter dem Finale; Handy ≤ 640 px: lange Namen
  brechen in Tabellen um (statt Zahlen zu verdrängen), Kopf kompakt.
- **Abgeschlossene: nur die letzten 3, ältere aufklappbar** (Nutzerwunsch 31.12.2026; `doneComps` in common.js, `/turnier` und „Turniere & Ligen“ der
  Verwaltung, dort Laufendes/Entwürfe in eigener Karte darüber). Reihenfolge nach letztem beendeten Spiel (`last_played` in `listCompetitions`).
- **„Wann bin ich dran?“** (Nutzerwunsch 24.12.2026): beim laufenden Wettbewerb Namen wählen (localStorage `dm_me` = Spieler-ID, `aus` = „Nicht anzeigen“, dann Link unten), Kasten `meCard`/`myTurn` in turnier.js
  zeigt spielt/schreibt/dran/Pause aus Spielen + `/api/live/next` (jetzt mit `wrapShared`). Keine Mitteilung bei geschlossener Seite.
- **Spielerseite** (`#/spieler`, `#/p/<id>`; `publicPlayers`, `playerProfile` in stats.js, `/api/public/players[/:id]`): Bestwerte, Average je Abend (letzte 20, Tag = Start minus 5 h),
  Bilanz (nur Einzel, ohne kampflose), Turniere. Ohne freie Spiele. In der Cloudflare-Kopie nur beendete Turniere/Ligabegegnungen (`doneOnly`, Schreibvorgänge).
- **Jahreswertung** (Punkte über alle Trainings): Entwurf gezeigt, vom Nutzer abgelehnt (24.12.2026).
- **Jahresstatistik** (Nutzerwunsch 28.12.2026, ausdrücklich **ohne Punkte**, nur Zahlen je Spieler; `#/jahr[/JJJJ]`, Link auf der Startseite von `/turnier`;
  `publicYears`, `yearStats` in stats.js, `/api/public/years[/:jahr]`): Tabelle wie Reiter „Statistik“ (`statsTable`) plus Spalte „Abende“. Jahr = Jahr des
  Spieltags (`dayOf`, Start minus 5 h), Turnier- und Ligaspiele, keine freien Spiele. Cloudflare-Kopie: nur Beendetes (`doneOnly`).
- **Dunkle Ansicht auf `/turnier` und in der Verwaltung** (Nutzerwunsch 31.12.2026; Anmeldeseite geht mit): dieselben Nacht-Farben wie Scorer/Live
  (`data-mode="dark"`), Akzent bleibt Vereinsblau. Ohne eigene Wahl wie am Gerät eingestellt, Knopf Mond/Sonne in der Kopfzeile (`public/js/mode.js`, steht
  im Kopf der Seiten vor den Farben; localStorage `dm_mode`, nur wenn abweichend vom Gerät, gilt für alle diese Seiten). Ausnahmen am Ende von
  `turnier.css` und `style.css`. PDF-Spielbericht und Anleitung bleiben hell.
- **Reiter „Highlights“** (früher „Bestleistungen“, Nutzerwunsch 20.12.2026; Unterreiter „Nach Highlight-Art“ / „Nach Spieler“, Hash bleibt `rekorde`).
  **Wischen am Handy** zwischen den Reitern (turnier.js `tabNav`, `touchstart/touchend` am `document`: ≥ 60 px, waagerecht ≥ 1,5 × senkrecht,
  < 700 ms; nicht in seitlich scrollenden Bereichen (`scrollsSideways`: Statistik-Tabelle, K.-o.-Baum, Reiterleiste) und nicht bei offenem
  Spiel-Fenster); kurzes Hereingleiten von `.tn-body` (aus bei `prefers-reduced-motion`).
- **Aussehen von `/turnier`** (Nutzerwunsch 01.01.2027, Entwurf nach Bewertung mit dem Skill Impeccable bestätigt; gilt **nur** für `/turnier`, Farben dafür am Ende von
  `turnier.css`): Kopfband in Vereinsblau über die ganze Breite (`mast` in turnier.js: Rückweg, Titel, Average, Reiter), kühles Weiß statt Morgenpapier; Startseite zeigt
  das laufende Turnier groß im Kopfband mit Fortschritt; laufende Spiele als dunkle Anzeigetafel mit Board (`.tg.live`); Sieger fett statt blau; Freilos im
  K.-o.-Baum als eine Zeile; lange Namen werden nie abgeschnitten; ab 900 px Spiele und Highlights zweispaltig. Verwaltung, Scorer und Live unverändert.
  Impeccable ist nicht im Projekt installiert.
- Spielliste auf `/turnier`: Name links, Average als kleines Etikett und Legs in festen Spalten rechts in derselben Zeile, ganz rechts nur Statistik-Symbol (SVG);
  **kein Schreiber** in der Ergebnisliste (bewusst, spart Platz).

**Vereinsfarben:** Blau `#4088c0` und Weiß – Akzent der hellen Seiten (`--color-brand`/`--color-accent` in `tokens.css`),
im Logo und im App-Symbol des Scorers (`public/icons/`, Manifest `public/scorer.webmanifest`, Installation unter
Android über `chrome://flags`, siehe README). Scorer und Live bleiben grün (Grün = Checkout möglich).

**Logo „180“** (Nutzerwahl 25.12.2026 aus 8 Entwürfen, ersetzt blaues Quadrat und Zielscheibe): weiße 180 auf Vereinsblau. `icon.svg` = große Fassung
mit Bull in der Null (daraus die PNG-Dateien fürs App-Symbol), `logo-klein.svg` = kräftigere kleine Fassung ohne Bull für Kopfzeile (`.brand::before`)
und Browser-Tab. Der Cloudflare-Worker hat eine eingebettete Kopie der kleinen Fassung (`LOGO`), bei Änderungen beide anpassen.

**Spielplan in der Verwaltung** (Nutzerwunsch „unübersichtlich, manchmal großer Kasten“): jede Begegnung als einheitliche Karte
`.fx` (`fixtureRow`): Kopf = Status, Board; darunter eigene Zeile „Schreiber: …“ (nicht bei beendeten); Paarung als **Anzeigetafel**
(`.fx-board`, Nutzerwunsch wegen langer Namen): je Spieler eine Zeile Name (… gekürzt, voller Name als `title`) · Ø · Legs;
Fuß = Hinweis links, „Im Scorer …“ + „Ergebnis eintragen“ rechts (Fuß entfällt, wenn leer).

**Übersicht der Verwaltung** (Nutzerwunsch 24.12.2026, Entwurf bestätigt; `viewDashboard` in admin.js): oben laufende und vorbereitete Wettbewerbe
mit Fortschrittsbalken (`compCard`), dann Boards (`boardStatusGrid(boards, live)`, auch auf der Seite „Boards“: belegt = Legs, Rest, Schreiber;
frei = nächstes Spiel aus `live.next`), dann fünf Ergebnisse. **Spiel läuft ohne Board** → oranger Hinweis mit Board-Auswahl (`.no-board`).
Die vier großen Kennzahlen sind bewusst weg.

**Verwaltung am Handy** (Nutzerwunsch 24.12.2026): ≤ 1240 px schmale Kopfzeile mit Knopf „Menü“ (`toggleMenu`, `.menu` in style.css), darüber
alles in einer Zeile (bis 1600 px ohne Benutzername). Tabellen ≤ 640 px ohne seitliches Wischen: unwichtige Spalten `.col-wide` ausgeblendet, ihr Inhalt klein unter dem Namen
(`.cell-sub`), Spielaufruf als Karten (`.games-table`), Spieler löschen im Fenster „Bearbeiten“ (`.only-phone`). Nicht die Klasse `wide`
nehmen, die gehört den breiten Fenstern (`dialog.wide`). K.-o.-Baum bleibt seitlich wischbar.

**Impressum und Datenschutz** (Nutzerwunsch 02.01.2027; `settings.legal`, `saveLegal`/`publicLegal` in settings.js, `legalCard`, `viewImprint`/`viewPrivacy` in turnier.js):
als `/turnier#/impressum` und `#/datenschutz`, weil der Tunnel nur bestimmte Pfade freigibt und die Kopie sie so mitliefert. Öffentlich erst mit Häkchen, vorher Vorschau
für Admins. Der Text nennt nur, was eingeschaltet ist: **Speichert oder überträgt eine Änderung neue Daten über Personen, den Datenschutztext (`viewPrivacy`) anpassen.**
Anmeldeseite: fester Hinweis, dass Name und Ergebnisse im Internet stehen. Es spielen Jugendliche unter 16 mit (02.01.2027): voller Name nur mit Okay der Eltern, sonst Spitzname (steht in beiden Texten, das Programm prüft es nicht). Trainings-Anmeldungen löscht `forgetOldSignups` nach 180 Tagen.

**Seite „Einstellungen“** (Nutzerwunsch 21.12.2026, `#/settings`): Fernseher, Von außen erreichbar, Kopie bei Cloudflare, Online-Anmeldung, Updates
(vorher alle unter „Boards“). **Jede Einstellung zugeklappt** (Nutzerwunsch 24.12.2026, `settingCard`): Name, kurzer Stand, an/aus/Fehler; Antippen öffnet,
Erklärungen darin unter „Erklärung“ (`info`); „Boards“ zeigt nur noch Boards und Spielaufruf. Die Seite wird bei Live-Ereignissen nicht neu gezeichnet
(`softRefresh`), sonst gingen halb ausgefüllte Felder verloren.

**Fenster schließen** (Nutzerwunsch 15.12.2026): Kreuz oben rechts (`closeX` in common.js, `.dlg-x` in style.css, bleibt beim Scrollen stehen)
statt Knöpfen „Schließen“/„Zurück“; Verwaltung bekommt es in `openDialog` automatisch. „Abbrechen“ neben „Speichern“ bleibt. Fragen, die eine
Antwort brauchen (Bullfinish?, Wer hat geworfen?), haben kein Kreuz.

**Bedienung nach den Vercel-Designregeln** (Prüfung und Umsetzung auf Nutzerwunsch 01.01.2027): `toast` liegt als `popover` über offenen Fenstern;
Formulare immer über `onSubmit`/`whileBusy` (common.js) absenden, damit doppeltes Tippen nichts doppelt anlegt; Seiten mit `swapContent` austauschen
(Tastatur bleibt an ihrer Stelle; wechselnder Text → `data-fkey`); `h('div.field', label, feld)` verbindet Beschriftung und Feld von selbst. Kreuz und Esc
fragen bei ungespeicherten Eingaben nach (`leaveDialog`; außerhalb von Formularen `data-guard`). Auf `/turnier` stehen Sortierung und offenes Spiel in der Adresse
(`?sort=…&spiel=…`, `withQuery`), „Zurück“ schließt nur das Spiel-Fenster. Bewusst nicht übernommen: Zoom am Scorer freigeben, Averages mit Komma.

**Spieler und Mannschaften löschen** (Nutzerwunsch 31.12.2026: auch nach gespielten Wettbewerben; `deletePlayer`/`deleteTeam`): Spieler sollen **überall** weg
(fremde Spieler störten in den Statistiken; „Name bleibt in alten Ergebnissen“ verworfen): `players.deleted=1`, `name` = „Gelöschter Spieler“, echter Name nur in
`deleted_name`; `statsOf`/`recordsOf`/Spielerseite/Bilanz lassen sie weg. Die Spiele selbst bleiben, damit Siege, Tabellen und Averages der Gegner stimmen. Ohne alte Spiele echtes
Löschen. Mannschaften (`teams.deleted`) behalten in alten Ergebnissen ihren Namen. `listPlayers`/`getPlayer`/`listTeams`/`getTeam` kennen Gelöschte nicht (alte Spielberichte: `squad_names`).
Gesperrt nur bei laufendem Wettbewerb ohne Rückzug, offener Mannschaftsbegegnung mit Aufstellung und laufendem freien Spiel; Entwürfe und offene freie Spiele
werden bereinigt. Neu anlegen mit gleichem Namen (auch über die Online-Anmeldung) holt Gelöschte samt Statistik zurück (`deletedByName`, `restored`).

**Rollen:** Admin (alles), Schreiber (nur Scorer, Aufstellung, Spiel aufs eigene Board holen), ohne Login nur `/live`.

## Offene Punkte / Ideen

- Abgelehnt (21.12.2026): Knöpfe „Sicherung herunterladen“ und „Rechner herunterfahren“ in der Verwaltung.

- Test im Vereinsheim und auf einem echten Raspberry Pi steht noch aus.
- Trainingssimulation (11 Spieler, 3 Gruppen, 3 Boards, 3er Bo5/4er Bo3, K.-o. Bo5, Ausbullen ab 45) dauerte geschätzt
  3–4 Stunden (20 s je Aufnahme, 2 min Wechsel). Mit 6 Spielern in der K.-o.-Runde gibt es 2 Freilose, Board 3 hat dann frei.
- USB-Stick wird unter Raspberry Pi OS Lite nicht automatisch eingehängt (Sicherung dann nur lokal).
- Möglich, aber noch nicht gewünscht: Cricket, Export (PDF/CSV),
  Zugriff von außen (z. B. Cloudflare Tunnel mit HTTPS).
