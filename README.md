# Dart Manager

Dart-Management-Software für Vereine und Turniere – mit Tablet-Scorer und Live-Ansicht.

## Funktionen

- **Spielerverwaltung** – Spieler anlegen, bearbeiten, löschen; Statistiken (Spiele, Siege, 3-Dart-Average).
  **Löschen** geht auch, wenn jemand schon gespielt hat: Spieler verschwinden aus allen Listen, Statistiken und Highlights;
  in alten Tabellen und Spielen steht „Gelöschter Spieler“, damit die Ergebnisse der Gegner stimmen. Gelöschte Mannschaften stehen nur noch in alten Ergebnissen. Nur wer in einem laufenden Wettbewerb steckt, muss dort
  erst fertig sein oder zurückgezogen werden. Aus noch nicht gestarteten Wettbewerben wird er ausgetragen. Versehentlich gelöscht?
  Unter demselben Namen neu anlegen, dann sind die alten Ergebnisse wieder dabei.
- **Einzel, Doppel und Mannschaft** – Teilnehmer sind Spieler, Doppelpaare oder Mannschaften (mit Kader).
- **Turniere** – K.-o.-System, Jeder gegen jeden oder **Gruppenphase + K.-o.**, jeweils optional mit **Trostrunde** und **Spiel um Platz 3**.
  Gruppen und Paarungen werden beim Start ausgelost, Freilose automatisch.
  Best of je Phase: z. B. Gruppenphase Best of 3, K.-o. Best of 3 und **ab Halbfinale Best of 5**.
- **Ligen** – Spieltage nach dem Kreissystem, optional Hin- und Rückrunde, automatische Tabelle
  (Punkte, Spiele, Legs, Differenz, Average). **Mannschaftsligen** mit frei definierbarem Spielplan pro
  Begegnung (z. B. `EEEEDDEEEE` = 4 Einzel, 2 Doppel, 4 Einzel) und Aufstellung pro Spiel.
- **Mehrere Boards & Tablets** – jedes Tablet wird einem Board zugeordnet; mehrere Spiele laufen parallel.
- **Feste Schreiber** – jedes Turnierspiel bekommt automatisch und fair verteilt einen Schreiber aus den Teilnehmern.
- **Ausbullen ab 30/45/60/… Darts** – haben beide Spieler im Leg die Grenze erreicht, fragt das Tablet, wer den
  Bullwurf gewonnen hat; der Gewinner bekommt das Leg. Live-Ansicht zeigt „Ausbullen“ und danach „Bull“.
- **Tablet-Scorer** (`/scorer`) – X01 (170/301/501/701), Double/Single Out, Best-of-Legs.
  Aufbau wie ein Anzeigetafel-Scorer (Schrift Rajdhani): oben Namen und Rest groß, Legs in der Mitte, darunter je Spieler
  Kästchen mit **100+, 140+, 180, Ø, Leg-Ø und Darts** (Averages mit Punkt, z. B. 72.0) und der Checkout-Weg; unten links
  die Schnelltasten (26, 41, 45, 60, 100, 140, 180 …), rechts die Aufnahmezeile (getippte Zahl mittig, daneben **Rest**) und das
  Ziffernfeld mit **Undo**, Löschen und einem großen **OK** in der rechten Spalte. Die Tasten zählen schon beim **Aufsetzen des Fingers**,
  so gehen auch bei schnellem Tippen (zwei Finger gleichzeitig, verrutschter Finger) keine Eingaben verloren; „Rest“-Eingabe,
  Checkout-Vorschläge (Double Out nach der Tabelle von [dartcoach.de](https://www.dartcoach.de/dart-checkout)), Bust-Erkennung, Undo, **ältere Aufnahme im laufenden Leg korrigieren** (Menü, `PUT /api/games/:id/visits`), Abfrage der Checkout-Darts, Bildschirm bleibt wach.
  Rest im Checkout-Bereich **grün**, Bogey-Zahlen (159, 162, 163, 165, 166, 168, 169) **orange** – auch in der Live-Ansicht.
  Im Checkout-Bereich werden die Tasten **1/2/3** grün: **gedrückt halten** trägt den Checkout mit so vielen Darts ein
  (kurz tippen = normale Ziffer).
  Jede Aufnahme wird **sofort an den Server übertragen**; K.-o.-Sieger rücken automatisch in die nächste Runde.
- **Turniere & Statistiken** (`/turnier`, ohne Login) – Spiele mit Averages je Spieler (Sieger fett), Tabellen,
  K.-o.-Baum mit Averages, Event-Average, **Statistik-Rangliste** (Average, Spiele, Siege, 180, 171+, High-Finish,
  bestes Leg, First 9, Checkout-Quote – sortierbar, filterbar nach Gruppenphase/K.-o.) und **Highlights** (Reiter, früher „Bestleistungen“: Shortgame 9–18 Darts, 180er, Highscore 171–177 (getrennte Kategorien),
  Highfinish ab 100, Bullfinish) – nach Art oder nach Spieler. **Am Handy wischen** (links/rechts) wechselt zwischen den Reitern. **Goldener Stern** hinter dem Namen in der Spieleliste und im
  K.-o.-Baum: Der Spieler hatte in diesem Spiel ein Highlight (180, 171–177, Highfinish ab 100, Bullfinish, Shortleg bis 18 Darts),
  ab zwei mit Anzahl; im Spiel-Fenster stehen sie einzeln. Antippen eines Spiels zeigt die Highlights:
  Averages, First 9, 180/171+, Checkouts, bestes Leg und jedes Leg mit allen Aufnahmen und dem Average beider Spieler in diesem Leg.
- **Endstand und Spieleliste** – ist ein Turnier beendet, stehen Platz 1 bis 3 oben auf seiner Seite und der Sieger in der Turnierliste
  (ohne Spiel um Platz 3 teilen sich die beiden Halbfinal-Verlierer Platz 3). Die Spieleliste zeigt laufende Spiele zuerst, dann die
  K.-o.-Runden (sobald beide Gegner feststehen), dann Gruppen bzw. Liga. Laufende Spiele stehen als dunkle Anzeigetafel mit Board da.
- **Laufendes Turnier oben** – auf der Startseite von `/turnier` steht das laufende Turnier groß im blauen Kopfband, mit Balken „8 von 23 Spielen beendet“.
- **Ältere Turniere eingeklappt** – unter „Abgeschlossen“ stehen die drei zuletzt gespielten Turniere und Ligen, alle anderen unter
  „Ältere (Anzahl)“ zum Aufklappen. Gilt für `/turnier` und für „Turniere & Ligen“ in der Verwaltung.
- **„Wann bin ich dran?“** – auf der Seite eines laufenden Turniers einmal den eigenen Namen wählen: zeigt, ob man spielt, schreibt oder
  Pause hat und an welchem Board. Das Handy merkt sich den Namen.
  „Nicht anzeigen“ blendet den Kasten aus, ein Link unten auf der Seite holt ihn zurück.
- **Spielerseite** (`/turnier#/spieler`) – je Spieler Bestwerte, Average je Abend, Bilanz gegen andere und alle Turniere (ohne freie Spiele).
- **Jahresstatistik** (`/turnier#/jahr`, Link auf der Startseite „Turniere & Statistiken“) – alle Spieler eines Jahres im Vergleich: Average, Abende, Spiele, Siege,
  180er, höchstes Finish, bestes Leg, First 9 und Checkout-Quote, je Spalte sortierbar. Zählt Turnier- und Ligaspiele, keine freien Spiele, keine Punktewertung.
- **Spiel oder Sortierung verschicken** – auf `/turnier` stehen das geöffnete Spiel und die gewählte Sortierung in der Adresse: Link kopieren und teilen; „Zurück“ schließt nur das Spiel-Fenster.
- **Nachfrage bei ungespeicherten Eingaben** – Kreuz oder Esc-Taste in einem Fenster der Verwaltung fragen nach, bevor Eingetragenes verloren geht.
- **Dunkle Ansicht** auf `/turnier` und in der Verwaltung – folgt der Einstellung des Handys oder Computers; der Knopf oben (Mond/Sonne) schaltet um, die Wahl bleibt auf dem Gerät gespeichert.
- **Bullfinish** – zwingende Bull-Finishes (z. B. 170, 167, 161) werden automatisch erkannt; sonst im
  fragt das Tablet nach jedem Checkout, bei dem ein Bull möglich war, groß in der Mitte „Bullfinish?“ mit **Ja** / **Nein**.
- **Als Nächstes an den Boards** – Live-Ansicht und TV zeigen je Board die Begegnung, die gerade am Tablet groß steht
  (mit Schreiber) als orange Kästen „Nächstes Spiel“, damit die Spieler sehen, dass sie ans Board müssen.
- **Live-Bereich** (`/live`) – kompakte Kacheln für alle laufenden Spiele in Echtzeit (Server-Sent Events):
  Board, Best of, Runde, Schreiber, Rest, letzte Aufnahme, Wurfrecht (grüner Rahmen), Anwurf im Leg (weißer Punkt), Darts, Average, Legs, Checkout-Weg. Gruppiert nach
  Mannschaftsbegegnung (mit Zwischenstand „2:0 (6:1)“) bzw. Wettbewerb.
  Nach einem Checkout steht auf der Kachel 5 Sekunden lang **Check** mit Finish und Dart-Anzahl, bevor das nächste Leg erscheint.
  Ideal für Beamer/TV oder das Handy. Auch die Verwaltung aktualisiert sich automatisch.
- **Übersicht der Verwaltung** – laufende und vorbereitete Turniere mit Fortschritt, Boards mit Spielstand bzw. nächstem Spiel, letzte Ergebnisse.
  Läuft ein Spiel ohne Board, lässt es sich dort gleich zuordnen.
- **Verwaltung am Handy** – alle Bereiche stehen oben rechts unter „Menü“; Tabellen passen ohne seitliches Wischen auf den Bildschirm.
  Spieler löschen geht dort im Fenster „Bearbeiten“.
- **Einstellungen** – zugeklappt mit kurzem Stand (an, aus, Fehler); Antippen öffnet die Einstellung, Erklärungen stehen darin unter „Erklärung“.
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

Tablet und Rechner müssen im selben Netzwerk sein. Tipp: Scorer-Seite auf dem Tablet als App installieren,
dann läuft sie im Vollbild (siehe *Scorer als App auf dem Tablet*).

Konfiguration über Umgebungsvariablen: `PORT` (Standard 3000, auf dem Pi 80), `DB_FILE` (Standard `data/dartscorer.db`, auf dem Pi `/var/lib/dartscorer/dartscorer.db`).

## Betrieb im Vereinsheim (Raspberry Pi)

```
WLAN-Router ── LAN-Kabel ── Raspberry Pi (Server + Datenbank)
     │
     └─ WLAN ── Tablets (je Board eins, /scorer) · TV/Beamer (/live) · Handys (/live)
```

**Hardware:** Raspberry Pi 4 oder 5 (ab 2 GB), offizielles Netzteil, gute SD-Karte (A2) oder USB-SSD,
eigener WLAN-Router (das Pi per LAN-Kabel anschließen). Ein Pi schafft problemlos ein Dutzend Boards.

**Einrichtung:**

1. Mit dem *Raspberry Pi Imager* „Raspberry Pi OS Lite (64-bit)“ auf die SD-Karte schreiben – oder, wenn derselbe Pi
   auch am Fernseher hängt, **„Raspberry Pi OS (64-bit)“ mit Desktop**.
   In den Einstellungen des Imagers Benutzer/Passwort festlegen und **SSH aktivieren**.
2. Pi per LAN-Kabel an den Router, einschalten, vom PC aus verbinden: `ssh <benutzer>@raspberrypi.local`
3. Installieren:
   ```bash
   sudo apt update && sudo apt install -y git
   git clone https://github.com/vfc72c8kd2-ux/dartscorer.git
   cd dartscorer
   sudo ./deploy/install-pi.sh
   ```
   Optional `--hostname dartpi` (dann zusätzlich `http://dartpi.local`) oder `--port 3000`.
4. Im Router dem Pi eine **feste IP** geben (DHCP-Reservierung), z. B. `192.168.1.10`.
5. Im Browser `http://192.168.1.10/` öffnen → Admin-Konto anlegen → Boards, Schreiber-Konten, Spieler anlegen.
6. Auf jedem Tablet `http://192.168.1.10/scorer` öffnen, anmelden, Board wählen und den Scorer
   als App installieren (siehe unten). **Bildschirm-Abschaltung in den Tablet-Einstellungen auf „nie“ stellen**
   (das automatische Wachhalten funktioniert im lokalen Netz ohne HTTPS nicht).
7. Am Fernseher `http://192.168.1.10/tv` öffnen (**Fernseher-Startseite**, mit der Maus bedienbar): großer Knopf
   **„Turnier-Live“** (unser TV-Modus) oder **„Ligaspiel (3K Live)“**. Der Link für die Ligaspiele wird in der Verwaltung
   unter **Einstellungen → Fernseher** eingetragen (z. B. die Vereins- oder Ligaseite bei live.3k-darts.com). Die gewählte Ansicht
   füllt den Bildschirm; **„Auswahl“** unten links führt zurück. Die 3K-Seite lässt sich dort mit **− / +** vergrößern
   (Standard 225 %: zwei Boards füllen einen Full-HD-Fernseher; der Wert bleibt auf dem Gerät gespeichert). Der TV-Modus allein geht weiterhin über `/live?tv`.
   Ohne Häkchen bei **„Ligaspiel-Live am Fernseher anbieten“** (Einstellungen → Fernseher) gibt es keine Auswahl: `/tv` zeigt sofort
   die Turnier-Live-Ansicht, ohne Knopf „Auswahl“. Der eingetragene Link bleibt gespeichert. **Standardmäßig ist das Häkchen aus.**
   Die Kacheln füllen immer den ganzen Bildschirm: 1 Spiel groß, 2 Spiele nebeneinander (so groß wie bei 4), 3–4 als 2 × 2 (bei ungerader Anzahl steht die letzte Kachel mittig), 6 als 2 × 3 …
   Die nächsten Begegnungen erscheinen als gleich große orange Kacheln „Nächstes Spiel“ mit „Bitte an Board …“.
   Der Rest steht mittig unter dem Namen; wer am Wurf ist, zeigt der grüne Rahmen.
   Schriftgrößen passen sich automatisch an. Geht auch über einen Fire-TV-Stick (Browser „Silk“) oder einen
   zweiten Raspberry Pi am Fernseher.

Das Installationsskript richtet Node.js 22, den Autostart-Dienst `dartscorer` (läuft nach Neustart oder
Stromausfall von selbst wieder an) und eine stündliche Sicherung ein. Es kann gefahrlos erneut ausgeführt werden.

| Aufgabe | Befehl |
|---|---|
| Status | `systemctl status dartscorer` |
| Protokoll ansehen | `journalctl -u dartscorer -f` |
| Neu starten | `sudo systemctl restart dartscorer` |
| Update auf neueste Version | automatisch beim Hochfahren; sofort: `./deploy/update.sh` (sichert vorher die Datenbank) |
| Automatisches Update einrichten | `sudo ./deploy/autoupdate-setup.sh` (macht auch `install-pi.sh` bzw. `update.sh`) |
| Sicherung sofort | `sudo dartscorer-backup` |

**Daten & Sicherungen:** Die Datenbank liegt in `/var/lib/dartscorer/dartscorer.db`. Sicherungen landen
stündlich (nur wenn sich etwas geändert hat) in `/var/lib/dartscorer/backups` – die letzten 60 bleiben erhalten.
Ist ein USB-Stick eingehängt (`/media/…` oder `/mnt/…`), wird jede Sicherung zusätzlich in den Ordner
`dartscorer-backups` auf dem Stick kopiert.

**Wiederherstellen:**
```bash
sudo systemctl stop dartscorer
sudo cp /var/lib/dartscorer/backups/dartscorer-<datum>.db /var/lib/dartscorer/dartscorer.db
sudo rm -f /var/lib/dartscorer/dartscorer.db-wal /var/lib/dartscorer/dartscorer.db-shm
sudo chown <benutzer>: /var/lib/dartscorer/dartscorer.db
sudo systemctl start dartscorer
```

### Fernseher-Pi: Startseite automatisch beim Einschalten

Der Pi am Fernseher (Raspberry Pi OS **mit Desktop**) öffnet nach dem Einschalten von selbst die Fernseher-Startseite
im Vollbild – ohne Tastatur, nur mit der Maus zu bedienen. Einmalig im Repository-Ordner (ohne `sudo`):

```bash
./deploy/kiosk-pi.sh
```

Läuft der Server auf einem anderen Pi: `./deploy/kiosk-pi.sh --url http://192.168.1.10/tv`.
**Mini-PC statt Raspberry Pi:** `install-pi.sh` und `kiosk-pi.sh` brauchen nur apt und systemd und laufen auch auf
Debian/Ubuntu. Ohne `raspi-config` stellt `kiosk-pi.sh` die automatische Anmeldung direkt im Anmeldemanager ein
(`/etc/gdm3/custom.conf` bzw. `daemon.conf`, sonst `/etc/lightdm/lightdm.conf`, Sicherung `*.vor-dartscorer`) und schaltet
unter Xfce (`xfconf-query`) bzw. GNOME (`gsettings`) Bildschirm-Abschaltung und Sperre aus (nur in der Desktop-Sitzung, nicht per SSH; der Starter ruft zusätzlich `xset s off -dpms`). Empfehlung für kleine Thin Clients (Futro S740/S940, Wyse 5070, 32 GB): Debian mit Xfce;
was nicht klappt, meldet es mit „BITTE VON HAND“.
Ohne Desktop (Raspberry Pi OS Lite oder Start in die Textkonsole) installiert es zusätzlich einen schlanken X-Server
(`xserver-xorg xinit x11-xserver-utils`, ohne Desktop) und startet den Browser über `~/.xinitrc` und einen markierten
Block in `~/.bash_profile` bzw. `~/.profile` (nur auf tty1, nicht bei SSH); `--remove` entfernt beides wieder.
Das Skript installiert bei Bedarf Chromium, schaltet die Bildschirm-Abschaltung aus, stellt die automatische Anmeldung
am Desktop ein und legt den Autostart an. Beim Start wartet es, bis der Server antwortet (wichtig nach Stromausfall).
Vollbild beenden nur mit Tastatur (**Alt+F4**); Autostart entfernen: `./deploy/kiosk-pi.sh --remove`.
Schon ein anderer Autostart vorhanden (z. B. eine alte Kiosk-Seite)? Das Skript warnt bei der Einrichtung. `./deploy/kiosk-pi.sh --check` zeigt alle Browser-Autostarts (ändert nichts), `--disable-other` schaltet die eigenen Benutzer-Autostarts ab (Sicherung in `~/.config/autostart-vor-dartscorer` bzw. `<Datei>.vor-dartscorer`), `--restore-other` holt sie zurück. Systemweite Einträge (`/etc/...`) werden nur angezeigt.

### Scorer als App auf dem Tablet (Vollbild)

Der Scorer bringt ein App-Symbol (Dartscheibe in den Vereinsfarben Blau/Weiß) mit und öffnet sich als App ohne Adressleiste im Vollbild.

**Android (Chrome):** Chrome erlaubt das Installieren nur bei sicheren Verbindungen. Im Vereins-WLAN (`http://…`)
deshalb einmalig je Tablet freischalten:
1. In Chrome `chrome://flags` öffnen, nach **„Insecure origins treated as secure“** suchen.
2. Die Adresse des Pi eintragen, z. B. `http://192.168.1.10` (ohne `/scorer`), auf **Enabled** stellen, **Relaunch** tippen.
3. `http://192.168.1.10/scorer` öffnen, anmelden, im Chrome-Menü (⋮) **„App installieren“** bzw.
   „Zum Startbildschirm hinzufügen“ → **Installieren** wählen. **Nicht** „Verknüpfung erstellen“: Die öffnet nur einen
   normalen Chrome-Tab mit Adresszeile. Fehlt „Installieren“, stimmt Schritt 2 noch nicht. Ein altes Symbol vorher löschen.
4. Ab jetzt den Scorer über das Symbol **„Dart Scorer“** starten. Das Board bleibt gespeichert.
   Nebeneffekt der Freischaltung: Der Bildschirm bleibt während eines Spiels automatisch an.

Auch ohne Installation läuft der Scorer im Vollbild: Beim ersten Antippen schaltet er sich selbst um (Browser verlangen
dafür eine Berührung). Abschaltbar je Gerät im Spiel unter **Menü → „Vollbild ausschalten“**.
Die installierte App benutzt Chrome als Motor; ein übrig gebliebenes Chrome-Fenster kann man einfach schließen.

Alternative ohne Freischaltung: die App **Fully Kiosk Browser** mit der Scorer-Adresse als Startseite.

**iPad (Safari):** Teilen-Symbol → „Zum Home-Bildschirm“.

## Ablauf

1. **Spieler** anlegen.
2. **Turnier** oder **Liga** anlegen, Teilnehmer auswählen und starten → Turnierbaum bzw. Spielplan wird erzeugt.
3. Auf dem Tablet `/scorer` öffnen, Spiel antippen und Aufnahmen eintragen.
4. Ergebnisse, Tabellen und Turnierbaum aktualisieren sich automatisch; `/live` zeigt alles in Echtzeit.

## Boards & Tablets

1. Unter **Boards** die Boards anlegen (z. B. „Board 1“ … „Board 4“).
2. Auf jedem Tablet `/scorer` öffnen, mit einem Schreiber-Konto anmelden und einmalig auswählen,
   **welches Board** das Tablet ist (wird auf dem Tablet gespeichert, änderbar über „Menü“ → „Board wechseln“).
3. Ist das Board frei, zeigt das Tablet **die nächste Begegnung groß** (z. B. „Anna Schmidt – Bernd Gerdes“)
   als Anzeigetafel: Namen nebeneinander, darunter Kästchen mit Spiel (501), Länge (Best of) und Schreiber, ein großer Knopf
   **Spiel starten**; „Andere Partie wählen“ öffnet die Liste. Oben nur Board und „Menü“ (Board wechseln, Spieleliste,
   Vollbild, Abmelden). Den Anwurf legt man erst im Spiel fest (siehe unten). Zuerst kommt ein Spiel, das die Turnierleitung dem Board
   zugewiesen hat, sonst ein freies Spiel, dessen Spieler gerade nicht spielen. Mehrere freie Boards
   bekommen verschiedene Begegnungen ohne gemeinsame Spieler vorgeschlagen. Gibt es gerade keine passende (alle übrigen
   Gegner spielen, schreiben oder stehen schon an einem anderen Board), zeigt das Tablet „Board 3 hat gerade Pause“; das
   nächste Spiel erscheint von selbst. **Niemand steht an zwei Boards:** Spielt jemand noch woanders, lässt sich sein Spiel
   nicht starten („Ben spielt noch auf Board 2“), und ein fest zugewiesenes Spiel wartet, solange das Board eine andere
   Begegnung bekommt. Alle Tablets aktualisieren sich dabei von selbst.
   **Wer zuerst angezeigt wird, behält sein Spiel:** Taucht ein Spieler an einem zweiten Board auf, sucht sich dieses Board ein
   neues Spiel; das erste bleibt stehen, denn die Spieler könnten dort schon warten. In der Liste („Andere Partie wählen“)
   geht es trotzdem, aber erst nach einer Rückfrage. **Kein Leerlauf:** Bliebe ein Board leer, während an anderen Boards Spiele nur
   angezeigt und noch nicht gestartet sind, zieht das Programm andere offene Spiele aus dem Spielplan vor, damit alle
   gleichzeitig spielen. Gestartete Spiele bleiben immer. Ein angezeigter Vorschlag **bleibt stehen**,
   wenn an einem anderen Board ein Spiel startet; er wechselt nur, wenn er nicht mehr möglich ist (z. B. ein anderes
   Tablet hat die Begegnung zuerst gestartet). Vor dem ersten Wurf zeigt das Spiel einen deutlichen
   Balken „Anwurf: …“ mit „Anwurf tauschen“ (anstelle der noch leeren Kästchen, die Tasten bleiben danach an ihrem Platz); alternativ auf das Feld des Spielers tippen, der beginnen soll.
   **Ab „Spiel starten“ läuft das Spiel** – Live-Ansicht und Fernseher zeigen es sofort mit 501 : 501, nicht erst ab dem
   ersten Wurf. Geht man ohne einen Wurf zurück zur Spieleliste, ist es wieder das nächste Spiel des Boards.
4. Die Liste (über „Andere Partie wählen“) zeigt
   - **Auf Board X** – Spiele, die die Turnierleitung diesem Board zugewiesen hat (laufende Spiele öffnen sich automatisch),
   - **Freie Spiele** – noch keinem Board zugewiesen; antippen holt das Spiel auf dieses Board.
     Spiele, deren Spieler gerade auf einem anderen Board stehen, werden markiert und nach hinten sortiert,
   - **Auf anderen Boards** – eingeklappt; ein laufendes Spiel kann nicht von einem zweiten Tablet übernommen werden.
5. **QR-Code:** Bei Turnier- und Ligaspielen zeigt die Anzeige „Nächstes Spiel“ einen großen QR-Code. Mit dem Handy
   gescannt, öffnet er die Turnierseite (`/turnier`) mit Tabellen, Spielen und Statistik – niemand braucht den Link.
6. In der Verwaltung unter **Boards → Spielaufruf** können Spiele gezielt auf Boards gelegt (oder umgehängt) werden.
   Die Board-Übersicht zeigt, was gerade wo läuft und was als Nächstes kommt.
7. **Rest-Vorschau:** Schon beim Eintippen (bzw. nach jedem einzelnen Pfeil) zeigt das Feld des Spielers am Wurf den Rest
   nach dieser Eingabe und den passenden Checkout-Weg (Pfeil für Pfeil: nur mit den übrigen Pfeilen).
   Würde die Zahl überwerfen, steht dort „Bust“. Eingetragen wird erst mit OK. Steht eine unmögliche Zahl da (z. B. 179),
   beginnt die nächste Ziffer eine neue Eingabe.
   Unter dem Rest stehen je Spieler **100+** (100–139), **140+** (140–179), **180**, **Ø** (ganzes Spiel), **Leg-Ø** (nur das
   laufende Leg) und die Darts im Leg. Den Leg-Ø gibt es nur
   am Tablet, die Live-Ansicht zeigt nur den Average des ganzen Spiels.
8. **Eingabeart:** Oben im Spiel unter **„Menü“** wechselt **„Eingabe: jeden Pfeil einzeln“ / „Eingabe: ganze Aufnahme“** zwischen der Eingabe der ganzen
   Aufnahme und **jedem Pfeil einzeln** (für alle, die nicht im Kopf zusammenrechnen möchten). Einzeln: bei Bedarf
   **Double** oder **Triple** antippen, dann die Zahl; dazu 25, Bull und 0 (daneben). Das Tablet rechnet Summe und Rest
   selbst und trägt die Aufnahme nach dem 3. Pfeil, beim Checkout oder beim Überwerfen automatisch ein
   (⌫ löscht den letzten Pfeil, OK trägt früher ein – fehlende Pfeile zählen 0). Die Wahl bleibt auf dem Tablet gespeichert.
9. **Partie abbrechen:** Im Spiel oben rechts **„Menü“ → „Partie abbrechen“** (mit Sicherheitsabfrage, nur mit Verbindung zum Server).
   Ein **freies Spiel** wird gelöscht. Ein **Turnier-/Ligaspiel** verliert alle Würfe, das Board wird frei und das Spiel
   ist wieder offen – es kann später neu gestartet werden. Beendete Spiele lassen sich nicht abbrechen
   (dafür „Letzte Aufnahme korrigieren“).
10. **Freies Spiel ohne Wurf verlassen** (z. B. über „Zur Spieleliste“): Das Spiel wird automatisch gelöscht, damit sich
   keine „offenen“ freien Spiele am Board sammeln. Ältere Reste lassen sich in der Verwaltung unter **Boards → Spielaufruf →
   „Offene freie Spiele löschen“** entfernen (nur freie Spiele ohne Wurf; angefangene und beendete bleiben).

## Turnierformate

| Format | Ablauf |
|---|---|
| K.-o. | Paarungen werden ausgelost, fehlende Plätze werden Freilose |
| K.-o. + Trostrunde | Die Verlierer der ersten Runde spielen ein eigenes K.-o.-Turnier |
| Gruppen + K.-o. | Gruppen werden ausgelost, jeder gegen jeden in der Gruppe; die besten *n* je Gruppe kommen weiter (Gruppensieger gegen Zweite anderer Gruppen) |
| Gruppen + K.-o. + Trostrunde | Alle in der Gruppenphase Ausgeschiedenen spielen ein eigenes K.-o.-Turnier |
| Spiel um Platz 3 (Häkchen, K.-o. und Gruppen + K.-o.) | Die beiden Verlierer der Halbfinals spielen um Platz 3; gleiches Best of wie das Finale, wird vor dem Finale aufgerufen; ab 4 Teilnehmern in der K.-o.-Runde |
| Jeder gegen jeden / Liga | Spieltage nach dem Kreissystem, optional Hin- und Rückrunde |

- **Best of je Phase:** Gruppenphase, K.-o.-Runde und optional „ab Achtelfinale/Viertelfinale/Halbfinale/Finale“
  mit eigenem Best of (gilt auch für die Trostrunde).
- **Best of 2 Legs (Unentschieden möglich):** für Gruppenphase und Jeder gegen jeden (Einzel und Doppel) sowie für
  freie Spiele am Tablet. Nach 1:1 ist das Spiel vorbei und zählt als Unentschieden (je 1 Punkt, Sieg 2 Punkte);
  ein Sieg ist nur 2:0. Nicht im K.-o., in Ligen oder bei Mannschaften. Die Tabelle zeigt dann die Spalte „U“.
- **Legs je Gruppengröße:** Beim Starten eines Turniers mit Gruppenphase zeigt die Teilnehmerliste die entstehenden
  Gruppengrößen (z. B. „2 × 4er, 1 × 3er“); für jede Größe ist „Best of …“ wählbar – etwa 4er-Gruppen Best of 3,
  3er-Gruppen Best of 5, damit kleine Gruppen nicht zu früh fertig sind.
- **Keine Gruppen-Duelle in der ersten K.-o.-Runde:** Treffen laut Setzung zwei Spieler derselben Gruppe
  aufeinander, werden die Paarungen automatisch getauscht (auch in der Trostrunde).
- **Freilose nach Bilanz:** Gibt es nach der Gruppenphase Freilose (z. B. 6 Spieler in der K.-o.-Runde), bekommen
  sie **zuerst die Gruppensieger**. Gibt es weniger Freilose als Gruppensieger, entscheidet unter ihnen, wer in der
  Gruppenphase **die wenigsten Legs abgegeben** hat, bei Gleichstand der höhere Average. (Gibt es mehr Freilose als
  Gruppensieger, gilt dasselbe für die Gruppenzweiten.) Im Baum stehen die Plätze bis dahin als „Freilos 1 (Gruppensieger)“ usw.
- **K.-o.-Baum über Kreuz:** Spieler derselben Gruppe treffen so spät wie möglich aufeinander. Die Gruppensieger stehen in
  verschiedenen Hälften (bei 3–4 Gruppen in verschiedenen Vierteln) und treffen sich frühestens im Finale bzw. Halbfinale,
  ebenso Sieger und Zweiter derselben Gruppe. Beispiel zwei 5er-Gruppen, alle weiter: obere Hälfte 1. A, 2. B, 3. A,
  4. B und 5. A, untere Hälfte 1. B, 2. A, 3. B, 4. A und 5. B; Freilose für die Plätze 1–3, in Runde 1 spielt 4. gegen 5.
  der anderen Gruppe.
- **Gruppen gleichmäßig abarbeiten:** Wird ein Board frei, kommt die Gruppe mit der meisten noch offenen Spielzeit
  (offene Spiele × Legs) dran (bei Gleichstand die mit weniger laufenden Spielen), innerhalb der Gruppe in Rundenreihenfolge. So werden alle
  Gruppen etwa gleichzeitig fertig – auch bei mehr Gruppen als Boards (z. B. 4 Gruppen auf 3 Boards: die Boards
  wechseln automatisch reihum zwischen den Gruppen) und bei unterschiedlich großen Gruppen.
- Sieger (und bei der Trostrunde auch Verlierer) rücken automatisch weiter. Die K.-o.-Runde wird befüllt,
  sobald alle Gruppenspiele beendet sind.
- Korrekturen (Undo) sind möglich, solange die Folgebegegnung noch nicht begonnen hat.
- **Ergebnis von Hand eintragen** (Admin): Muss ein Spieler weg oder fällt ein Spiel aus, beim Spiel
  **„Ergebnis eintragen“** antippen und die Legs eintragen (Knöpfe „… gewinnt“ füllen das aus; bei Mannschaften im
  Spielbericht). Der Sieger kommt weiter wie bei einem gespielten Spiel; bereits geworfene Aufnahmen bleiben für die
  Statistik erhalten. Am Tablet erscheint das Spiel als beendet. „Ergebnis ändern“ → „Ergebnis löschen“ nimmt es zurück
  (solange die Folgebegegnung noch nicht begonnen hat).
- **Tabellen-Reihenfolge:** Punkte (Sieg 2, Unentschieden 1), dann Spiel- bzw. Leg-Differenz. Bei Punkt- und
  Leg-Gleichstand entscheidet der **direkte Vergleich** (nur die Spiele der Gleichstehenden untereinander: Punkte, dann
  Legs), danach der **Average**. In der Tabelle steht dann „(dV)“ mit einem kurzen Hinweis darunter.
- **Spieler zieht zurück** (Admin, Knopf **„Rückzug“** auf der Turnierseite): Muss jemand früher gehen, gewinnt
  der Gegner **alle noch offenen Spiele kampflos** – ein laufendes Spiel mit dem bisherigen Stand, spätere K.-o.-Spiele
  automatisch, sobald der Gegner feststeht. Gespielte Ergebnisse bleiben. Wer während der Gruppenphase (bzw. Liga)
  zurückzieht, steht in der Tabelle **hinten** (durchgestrichen, „zurückgezogen“) und nimmt niemandem einen K.-o.-Platz
  weg. Als Schreiber wird er nicht mehr eingeteilt (auch Ausgeschiedene, die nach Hause gehen, kann man so austragen).
  „Rückzug aufheben“ nimmt die kampflosen Wertungen zurück, solange die Folgespiele noch nicht begonnen haben.
- **Doppel:** Die Partner werfen abwechselnd; im nächsten Leg beginnt der andere Partner. Scorer und Live-Ansicht
  zeigen, wer gerade dran ist.
- **Highlights im Doppel:** Bei 180, 171er, Highfinish (ab 100) und Bullfinish fragt das Tablet „Wer hat geworfen?“ und
  zeigt beide Partner (vorgewählt ist, wer laut Reihenfolge dran war). Das zählt für Bestleistungen, Spielbericht und
  Statistik; ohne Antwort gilt die Reihenfolge. Shortgames zählen fürs Doppel (`visits.thrower`, `PUT /api/games/:id/thrower`).
- **Mannschaft:** Jede Begegnung besteht aus mehreren Einzel/Doppel-Spielen. Die Aufstellung wird pro Spiel
  am Tablet (beim Antippen) oder in der Verwaltung im **Spielbericht** eingetragen; die Spiele einer Begegnung
  können parallel auf mehreren Boards laufen. Sieg 2 Punkte, Unentschieden 1 Punkt. In K.-o.-Runden ist eine
  ungerade Anzahl Spiele pro Begegnung nötig.
- **Boards je Turnier/Liga:** In den Einstellungen („Bearbeiten“) unter **„Gespielt wird auf“** die Boards anhaken. Nur diese
  bekommen Spiele des Wettbewerbs als „Nächstes Spiel“ (z. B. nur 4 Spieler, also nur 2 Boards). Geht auch nach dem Start;
  alle angehakt = alle Boards. Von Hand (Spielaufruf, „Andere Partie wählen“ am Tablet) lässt sich jedes Board nutzen.
- **Boards im Wechsel:** Mannschaftsspiele laufen auf den **ersten beiden Boards** der Board-Liste (bzw. der in der Liga gewählten Boards): ungerade Spiele auf
  Board 1, gerade auf Board 2. Jedes Board bekommt sein nächstes Spiel der Reihe nach (Board 1: Spiel 1, 3, 5 …); stecken
  dessen Spieler noch im anderen Spiel, wartet das Board. Weitere Boards bleiben für Mannschaftsspiele frei.
- **Heim und Gast:** Heim ist die zuerst genannte Mannschaft (beim Liga-Start ausgelost). Passt das nicht zum offiziellen
  Spielplan, im Spielbericht **„Heim/Gast tauschen“** – geht nur, solange kein Spiel der Begegnung begonnen hat. Kader und
  gewählte Spieler bleiben bei ihrer Mannschaft.
- **Spieltagskader:** Im Spielbericht wählt jede Mannschaft zuerst **Spieler 1 bis 8** (je ein Auswahlfeld aus dem ganzen
  Kader, freie Felder erlaubt, keiner doppelt). Ein gemeinsamer Knopf für beide Mannschaften: **„Kader speichern“** bzw. **„In den Spielbericht übernehmen“** speichert den Kader und setzt Spieler 1–4
  als Einzel 1–4 der 1. Halbzeit (Spiele 1–4); alle anderen Spiele werden in der Spieleliste besetzt. Danach zeigen alle Auswahlfelder (Spieleliste, Tablet) nur noch diese Spieler. Wer schon gespielt hat, bleibt im Kader; wird jemand entfernt, werden seine offenen Spiele und die betroffene
  Halbzeit-Aufstellung wieder freigegeben.
- **Spieler je Spiel:** In der Spieleliste des Spielberichts wählt man bei jedem offenen Spiel die Spieler direkt aus
  (nur aus dem Spieltagskader; Doppel: zwei Felder). Gespeichert wird sofort, auch nur für eine Mannschaft. Am Handy
  erscheint jedes Spiel als Karte. Begonnene Spiele zeigen nur noch die Namen.
- **Spielbericht als PDF:** Der Knopf **„Als PDF speichern“** öffnet eine Druckansicht (Mannschaften, Spieltag, Endstand bzw.
  Zwischenstand, alle Spiele mit Spielern und Legs, Spieltagskader, Highlights) und gleich den Druckdialog. Dort als Drucker
  **„Als PDF speichern“** wählen (geht unter Windows, Mac, Android und iPhone ohne Zusatzprogramm). Der Spielbericht-Dialog
  ist dafür fast bildschirmbreit.
- **Spielmodus 170:** wählbar bei Turnieren, Ligen und freien Spielen. Legs aus 170 zählen nicht als Shortleg (sie sind fast immer in
  18 Darts aus) und in Spieler- und Jahresstatistik nicht als bestes Leg, sobald auch längere Spiele dabei sind.
- **Highlights im Spielbericht** (wie bei 3K): **180** und **171er** (171–177) getrennt, Highfinish (ab 100), Shortleg
  (bis 18 Darts) und Bullfinish – **je Spieler zusammengezählt** („Anna Becker 3×“, bei 171er/Highfinish/Shortleg mit den
  Werten) und mit Mannschaft (im Doppel zählt, wer geworfen hat). Sie stehen unter den Spielen und
  sind im kopierten Text für 3K enthalten (`GET /api/fixtures/:id/highlights`).

## Schreiber

Jedes Spiel eines Wettbewerbs hat einen festen Schreiber aus den Teilnehmern. Er wird angezeigt auf den
Tablet-Kacheln, im Spiel (oben rechts, ✎), auf den Live-Kacheln, im Spielaufruf und im Spielbericht.

| Phase | Wer schreibt |
|---|---|
| Gruppenphase | ein freier Spieler **derselben Gruppe**; spielt die ganze Gruppe gerade, ein anderer freier Turnierteilnehmer |
| K.-o., 1. Runde | freie Spieler (z. B. mit Freilos oder deren Spiel noch nicht läuft) |
| K.-o., ab 2. Runde | die **Verlierer der Vorrunde** in der Reihenfolge, in der sie frei geworden sind (wer zuerst ausscheidet, schreibt zuerst), jeder höchstens ein Spiel. Sind alle Spiele der Runde besetzt, haben die übrigen Verlierer frei. Reichen die Verlierer nicht, schreiben noch aktive Spieler |
| Gruppen + K.-o. | Wer in der Gruppenphase ausscheidet, muss **mindestens ein K.-o.-Spiel** schreiben – in der Reihenfolge, in der die Spieler mit ihrer Gruppe fertig wurden. Sie sind vor den K.-o.-Verlierern dran; reicht die erste K.-o.-Runde nicht für alle, geht die Pflicht in die nächste Runde über |
| Trostrunde | wie K.-o. |
| Spiel um Platz 3 | wie ein Halbfinale: Verlierer des Viertelfinales (bei nur 4 Spielern freie Spieler) |
| Liga (Einzel/Doppel) | Teilnehmer der Liga |
| Mannschaft | **keine Person, sondern eine Mannschaft:** ungerade Spiele (1, 3, 5 …) schreibt die **Gastmannschaft**, gerade Spiele die **Heimmannschaft** (Liga-Regel). Angezeigt als „Schreiber: Dartfreunde Nord (Gast)“; von Hand ändern ist hier nicht möglich |

- **Alle Boards werden genutzt:** Ist niemand frei (z. B. Jeder gegen jeden mit 6 Spielern auf 3 Boards – alle spielen
  gleichzeitig), läuft das Spiel ohne Schreiber; Tablet und Live-Ansicht zeigen dann **„Schreiber: selbst“**, und die
  beiden Spieler tragen die Punkte selbst ein. Wird später jemand frei, bekommen die nächsten Spiele wieder einen Schreiber.
- **Fair:** Unter den möglichen Kandidaten schreibt, wer im Wettbewerb bisher am wenigsten geschrieben hat (außer bei den K.-o.-Verlierern, dort gilt die Reihenfolge des Ausscheidens).
- **Frei** heißt: spielt oder schreibt gerade kein laufendes Spiel und steht auch in **keinem Spiel, das an einem Board
  als nächstes dran ist** – egal ob es dort wartet (hinter einem laufenden Spiel) oder vorgeschlagen ist. Wer gleich
  selbst spielen muss, schreibt also nie ein anderes Spiel, das ebenfalls gleich beginnt. Beginnt ein Spiel, werden geplante Schreiber
  offener Spiele, die jetzt beschäftigt sind, sofort neu eingeteilt; beim Start eines Spiels wird noch einmal geprüft.
- **Besserer Schreiber frei:** Endet ein Spiel, werden geplante Schreiber offener Spiele geprüft. Ist jetzt ein
  passenderer frei (z. B. ein Spieler der eigenen Gruppe statt eines gruppenfremden), übernimmt er – so muss niemand
  schreiben, der eigentlich selbst noch sein Gruppenspiel spielen könnte.
- Die Turnierleitung kann den Schreiber im **Spielaufruf** von Hand ändern (bleibt dann fest) oder auf „automatisch“ zurücksetzen.
- Freie Spiele (ohne Wettbewerb) haben keinen automatischen Schreiber.

## Rollen & Anmeldung

| Bereich | ohne Login | Schreiber | Admin |
|---|:-:|:-:|:-:|
| Live-Ansicht `/live` | ✓ | ✓ | ✓ |
| Scorer `/scorer` (Spiele eintragen, freie Spiele) | – | ✓ | ✓ |
| Aufstellung eintragen, Spiel auf sein Board holen | – | ✓ | ✓ |
| Verwaltung: Spieler, Mannschaften, Boards, Turniere, Ligen, Benutzer | – | – | ✓ |

- Passwörter werden mit scrypt gehasht, Sitzungen per HttpOnly-Cookie (30 Tage, ideal für fest installierte Tablets).
- Passwortänderung meldet alle Sitzungen des Benutzers ab; der letzte Admin kann nicht gelöscht/herabgestuft werden.
- Schutz gegen Passwort-Raten (max. 10 Fehlversuche / 15 min je IP) und gegen CSRF (Pflicht-Header `X-DM`).
- Wird die Software über das Internet erreichbar gemacht, bitte hinter einen HTTPS-Reverse-Proxy
  (z. B. Caddy oder nginx) stellen.

## Offline-Puffer im Scorer

- Jede Eingabe wird zuerst auf dem Tablet gespeichert (localStorage) und sofort angezeigt, dann im Hintergrund übertragen.
  Der Spielstand wird lokal mit derselben Spiellogik berechnet wie auf dem Server (`shared/game.js`).
- Kopfzeile: grüner Punkt = alles übertragen, „Übertrage …“, rot „Keine Verbindung“ bzw. mit offenen Eingaben „Offline, n wartend“ (antippen = erneut versuchen).
  Noch nicht übertragene Aufnahmen sind gestrichelt umrandet.
- Ist die Verbindung wieder da, holt sich das Tablet von selbst den aktuellen Stand (nächstes Spiel, eingetragene Ergebnisse).
- Live-Seite, Turnierseite und Fernseher verbinden sich nach einem Aussetzer und nach dem Entsperren des Handys von selbst neu.
- Fällt das WLAN genau bei „Spiel starten“ aus, meldet das Tablet sein Board nach, sobald die Verbindung wieder da ist.
- An einem Board läuft immer nur ein Spiel; ein zweites lässt sich erst starten, wenn das erste beendet oder abgebrochen ist.
- Nach Spielende geht das Tablet 30 Sekunden nach der letzten Berührung von selbst zum nächsten Spiel; freie Spiele bieten „Revanche“ (gleiche Spieler, Anwurf getauscht).
- Undo und „Aufnahme korrigieren“ funktionieren auch offline. Nicht übertragene Eingaben überstehen auch ein Neuladen der Seite.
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
| Turnierablauf | `server/service.js` – Begegnungen mit Platz-Quellen (Sieger/Verlierer/Gruppenplatz/Freilos), Weiterleitung und Rücknahme |
| Planung   | `server/schedule.js` – Setzung, K.-o.-Paarungen, Kreissystem, Gruppen, Tabellen |
| Dart-Regeln | `shared/darts.js` – Checkout-Wege, gültige Aufnahmen (Server **und** Browser) |
| Echtzeit  | Server-Sent Events `/api/live/stream` |
| Frontend  | Vanilla JS ohne Build-Schritt (`public/`) |

**Von außen erreichbar:** Sind `/live` und `/turnier` über das Internet erreichbar (z. B. Cloudflare-Tunnel, nur diese Pfade
freigeben: `^/((live|turnier)(\.html)?$|api/(live|public)(/|$)|(css|js|fonts|icons|shared)/)`), unter **Einstellungen → „Von außen
erreichbar“** die Adresse eintragen. Die QR-Codes auf den Tablets zeigen dann dorthin (Einstellung `public_url`,
`PUT /api/settings/public`, lesbar über `GET /api/public/tv`).

**Kopie bei Cloudflare (Statistiken auch bei ausgeschaltetem Rechner):** Unter **Einstellungen → „Kopie bei Cloudflare“** einmal einen
API-Schlüssel von Cloudflare einfügen (Vorlage „Edit Cloudflare Workers“ plus „Zone, Zone, Read“; die Schritte stehen auf der Seite).
Der Rechner legt dann bei Cloudflare einen kleinen Speicher (Workers KV, `dartscorer-kopie`) und ein Programm (Worker, Quelltext
`deploy/cloudflare-kopie.mjs`) an und hängt es an die Internetadresse. Jede Anfrage geht weiter zuerst zum Rechner; ist er aus,
zeigt Cloudflare die letzte Kopie von `/turnier` mit dem Hinweis „Der Vereinsrechner ist gerade aus … Stand vom …“, `/live` zeigt
„Gerade wird nicht gespielt“. Die Kopie wird automatisch hochgeladen (eine Minute nach Änderungen, höchstens alle 5 Minuten, beim
Start), nur geänderte Einträge; „Jetzt hochladen“ geht auch von Hand. Reicht in der kostenlosen Stufe von Cloudflare.
„Ausschalten“ löst das Programm wieder von der Internetadresse. (`server/kopie.js`, `/api/settings/kopie`)

**Online-Anmeldung zum Training** (Einstellungen → „Online-Anmeldung zum Training“; braucht die Kopie bei Cloudflare): Unter
`https://<Internetadresse>/anmeldung` melden sich Spieler und Gäste mit Namen (Vereins-Code freiwillig) für das nächste Training am
eingestellten Wochentag an (**„Ich bin dabei“**; wer doch nicht kann, tippt „Doch nicht dabei? Hier austragen“; die Seite zeigt nur,
wer dabei ist) – das läuft im Worker bei Cloudflare, auch wenn der Rechner aus ist (Einträge
`s:<Datum>:<Name>` im Speicher, Einstellungen in `reg:meta`, der Code nur als Prüfsumme). Am Trainingstag holt der Rechner die
Anmeldungen beim Start und dann alle 2 Minuten ab, legt „Training TT.MM.JJJJ“ mit den Einstellungen der Vorlage an, neue Namen
als Spieler und Angemeldete als Teilnehmer (Ausgetragene wieder heraus). **Änderungen von Hand haben Vorrang:** Wen die
Turnierleitung im Training entfernt oder einträgt, der bleibt draußen bzw. drin; erst wenn sich derselbe Name danach auf der
Anmeldeseite neu an- oder abmeldet, zählt das wieder. Nach dem Start des Turniers gilt die Anmeldung für die nächste
Woche. Darunter steht die **Liste, wer dabei ist**, fürs nächste Training; **„Entfernen“** löscht einen Eintrag
(z. B. Spaß-Einträge oder doppelte Namen) auf der Anmeldeseite und trägt ihn aus dem Training aus, solange es noch nicht
gestartet ist. Ein dabei angelegter Spieler bleibt unter Spieler stehen und kann dort gelöscht werden. Meldet sich der Name
später neu an, zählt das wieder. (`/api/settings/anmeldung`, `…/import`, `…/list`, `…/remove`)

**Turniere von zuhause anlegen** (Einstellungen → „Turniere von zuhause“; braucht die Kopie bei Cloudflare): „Einrichten“ erzeugt einen
geheimen Schlüssel und zeigt ihn als QR-Code. Das Handy, das ihn scannt, ist freigeschaltet und kann unter
`https://<Internetadresse>/anmeldung/anlegen` Turniere planen (Name, Datum, Uhrzeit, Spielmodus wie bei einem früheren Turnier),
ändern und absagen, auch wenn der Vereinsrechner aus ist. Geplante Turniere stehen auf der Anmeldeseite neben dem Training, jeder
wählt, wofür er sich anmeldet; „Link teilen“ öffnet die Anmeldeseite gleich beim richtigen Turnier. Am Turniertag legt der Rechner
das Turnier mit allen Angemeldeten als Entwurf an und holt alle 2 Minuten neue Anmeldungen (Änderungen von Hand haben wie beim
Training Vorrang). Danach gelten Name, Datum und Spielmodus des Entwurfs in der Verwaltung; wird der Entwurf dort gelöscht, kommt er nicht wieder.
Der Schlüssel erlaubt nur das Planen, im Speicher bei Cloudflare steht davon nur die Prüfsumme; „Neuer Schlüssel“ sperrt alle
bisherigen Handys. (`/api/settings/planen`)

**Impressum und Datenschutz** (Einstellungen → „Impressum und Datenschutz“): Angaben des Vereins eintragen, mit „ansehen“ prüfen und dann
**„Auf den öffentlichen Seiten anzeigen“** anhaken. Ohne Häkchen sehen nur angemeldete Admins die Vorschau. Links stehen unten auf der Turnierseite, der
Live-Ansicht (nicht am Fernseher) und der Anmeldeseite; die Texte liegen unter `/turnier#/impressum` und `/turnier#/datenschutz`, also auch in der Kopie bei Cloudflare.
Gibt es schon ein Impressum auf der Vereinsseite, reicht dessen Link. Der Datenschutztext nennt Online-Anmeldung und Cloudflare nur, wenn sie
eingerichtet sind. Die Anmeldeseite weist immer darauf hin, dass Name und Ergebnisse im Internet zu sehen sind. Anmeldungen zum
Training werden nach einem halben Jahr bei Cloudflare gelöscht. Die Texte sind ein Vorschlag, keine Rechtsberatung. (`/api/settings/legal`, `/api/public/legal`)

Tests: `npm test` (Regeln und Server) und `npm run test:ui` (Bedienung von Tablet, Verwaltung und Turnierseite im Browser, braucht
Playwright mit Chromium: `npm install --no-save playwright && npx playwright install chromium`). Dieselben Tests laufen bei jedem Hochladen nach `main`, `dev` und `claude/…` automatisch auf GitHub
(`.github/workflows/tests.yml`, Reiter **Actions**; grüner Haken bzw. rotes Kreuz am Commit).

**Versionen:** Jeder Stand, der nach `main` geht und im Vereinsheim laufen soll, bekommt eine Versionsmarke (Git-Tag `v1.0`,
`v1.1` …). `./deploy/update.sh` zeigt am Ende die Version an. Zurück auf eine ältere Version (Daten bleiben):
`git fetch --tags && git checkout v1.0 && sudo systemctl restart dartscorer`; das nächste `./deploy/update.sh` wechselt
wieder auf `main` und holt den neuesten Stand.

**Automatisches Update beim Hochfahren** (`deploy/auto-update.sh`, Dienst `dartscorer-autoupdate`, läuft vor `dartscorer`):
Bei jedem Start wartet der Rechner bis zu 90 Sekunden aufs Internet und schaut, ob es auf seinem Zweig (`main`) einen neueren
Stand gibt. Wenn ja, fragt er bei GitHub nach, ob die **Tests** dieses Stands bestanden sind (`deploy/getestet.sh`, ohne
Anmeldung, solange das Repository öffentlich ist), und nimmt den neuesten getesteten Stand. Laufen die Tests noch, sind sie
rot oder antwortet GitHub nicht, bleibt die bisherige Version bis zum nächsten Hochfahren. Dann: Datenbank sichern, Stand holen (nur Fast-Forward), Abhängigkeiten nur bei geänderter `package.json`
neu installieren, dann **Probelauf** (neue Version mit einer Kopie der Datenbank auf Port 39123, `DM_PROBELAUF=1` = ohne
Cloudflare-Kopie). Startet sie nicht, geht es zurück auf die vorherige Version, und diese neue wird beim nächsten Hochfahren
übersprungen (`/var/lib/dartscorer/update-uebersprungen`). Kein Internet, abweichender Stand oder fest eingestellte ältere
Version (`git checkout v1.0`) → bisherige Version startet. Ergebnis in `/var/lib/dartscorer/update-status.json`, angezeigt in
der Verwaltung unter **Einstellungen → Updates** (mit laufender Version); dort auch **Ausschalten/Einschalten** (Datei
`/var/lib/dartscorer/auto-update-aus`, `GET/PUT /api/settings/update`). Protokoll: `journalctl -u dartscorer-autoupdate`.
`./deploy/update.sh` prüft die Tests genauso; im Notfall holt `./deploy/update.sh --ungetestet` den neuesten Stand trotzdem.
Wichtig: Was auf `main` liegt und die Tests bestanden hat, ist beim nächsten Hochfahren im Vereinsheim – Neues erst auf `dev` testen.

Alle Anfragen an `/api` außer GET benötigen den Header `X-DM: 1`.

### API (Auszug)

| Methode | Pfad | Zweck |
|---|---|---|
| GET/POST | `/api/players`, `/api/teams`, `/api/boards` | Spieler, Mannschaften, Boards |
| GET/POST | `/api/competitions` | Turniere & Ligen |
| PUT | `/api/competitions/:id/entrants` | Teilnehmer setzen (`{ entrants: [{player1_id, player2_id?} \| {team_id}] }`) |
| POST | `/api/competitions/:id/start` | Spielplan erzeugen (`{ shuffle }`) |
| GET | `/api/games?status=pending,live&board=…` | Spiele für Scorer/Boards |
| POST | `/api/games` | Freies Spiel anlegen (`{ kind, a: [ids], b: [ids], board_id }`) |
| PUT | `/api/games/:id/board` | Board zuweisen (`{ board_id, take_over? }`) |
| PUT | `/api/games/:id/starter` | Anwurf im 1. Leg (`{ starter: 0 \| 1 }`), nur vor dem ersten Wurf |
| POST | `/api/games/:id/open` | „Spiel starten“ am Tablet: Spiel läuft ab sofort (braucht ein Board) |
| POST | `/api/games/:id/close` | Gestartetes Spiel ohne Wurf verlassen: wieder offen |
| PUT | `/api/games/:id/lineup` | Aufstellung (`{ a: [ids], b: [ids] }`) |
| PUT | `/api/games/:id/marker` | Schreiber setzen (`{ player_id }`, `null` = automatisch) |
| POST | `/api/auth/login`, `/api/auth/logout` | Anmelden / Abmelden |
| GET/POST/PUT/DELETE | `/api/users` | Benutzerverwaltung (Admin) |
| POST | `/api/games/:id/visits` | Aufnahme eintragen (`{ score, darts?, client_id?, base? }`) |
| DELETE | `/api/games/:id/visits/last?expect_client=…` | Letzte Aufnahme rückgängig |
| GET | `/api/live/stream` | Live-Ereignisse (SSE) |

## Update von Version 1

Beim ersten Start wird die Datenbank automatisch umgestellt. Spieler, Benutzer und Anmeldungen bleiben erhalten;
Turniere und Spiele aus Version 1 werden als `legacy_*`-Tabellen archiviert und nicht mehr angezeigt.

## Mögliche nächste Schritte

- Einzelwurf-Eingabe (Dart für Dart) und Cricket
- Export (PDF/CSV), Spielerprofile mit Verlauf
