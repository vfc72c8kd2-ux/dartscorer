# Dart Manager – Anleitung für das Vereinsheim

Schritt für Schritt: Raspberry Pi einrichten, Fernseher, Tablets, Verwaltung und der erste Testabend.
Annahme: **Ein Raspberry Pi** hängt am Fernseher und ist gleichzeitig der Server (Datenbank, Verwaltung, Live).
Statt des Raspberry Pi geht auch ein **Mini-PC** (z. B. Dell, Lenovo, HP) mit Ubuntu, siehe „Variante: Mini-PC“ in Abschnitt 2.
Überall, wo hier „Pi“ steht, ist dann der Mini-PC gemeint.
Diese Anleitung gibt es auf dem Pi auch als Webseite: `http://<Pi-Adresse>/anleitung.html`

---

## Inhalt

1. [Mitbringen](#1-mitbringen)
2. [Raspberry Pi einrichten](#2-raspberry-pi-einrichten-ca-15-minuten)
3. [Fernseher automatisch starten](#3-fernseher-automatisch-starten)
4. [Verwaltung einrichten](#4-verwaltung-einrichten-am-handy-oder-laptop)
5. [Tablets einrichten](#5-tablets-einrichten-je-tablet-ca-3-minuten)
6. [Fernseher bedienen](#6-fernseher-bedienen-nur-mit-der-maus)
7. [Turnier spielen](#7-turnier-spielen)
8. [Bedienung am Tablet](#8-bedienung-am-tablet)
9. [Testabend: Darauf achten](#9-testabend-darauf-achten)
10. [Wenn etwas hakt](#10-wenn-etwas-hakt)
11. [Alltag: Update, Sicherung, Neustart](#11-alltag-update-sicherung-neustart)

---

## 1. Mitbringen

- **USB-Tastatur** – nur für die Einrichtung, danach reicht die Maus.
  Oder stattdessen ein **Laptop im selben Netz**, wenn der Pi per **SSH** erreichbar ist (siehe „Variante: per SSH“ in Abschnitt 2)
- **LAN-Kabel** vom Pi zum Router (der Router braucht für die Installation Internet)
- Zugangsdaten zum **Router** (für eine feste Adresse des Pi – kann auch später gemacht werden)
- Tablets geladen, eigenes Handy

---

## 2. Raspberry Pi einrichten (ca. 15 Minuten)

1. Pi an **Fernseher**, **Maus**, **Tastatur** und **LAN-Kabel** anschließen, einschalten.
    Der Pi braucht **Raspberry Pi OS** – mit oder ohne Desktop. Ohne Desktop zeigt der Fernseher nur Text und am Ende
    eine Zeile wie `pi@raspberrypi:~ $`. Das reicht, der Rest wird in Abschnitt 3 automatisch eingerichtet.
    Ältere Modelle (Pi 2/3, 32-Bit) funktionieren auch.

2. **Terminal öffnen:** oben links auf das Himbeer-Menü → **Zubehör → Terminal**.
    Ohne Desktop ist das Terminal schon da (die Zeile `pi@raspberrypi:~ $`), dort direkt eintippen.
    (Oder per SSH vom Laptop, siehe „Variante: per SSH“ unten – dann braucht der Pi keine Tastatur.)

3. Die Befehle **einzeln** eintippen und jeweils mit **Enter** bestätigen:

    ```bash
    sudo apt update && sudo apt install -y git
    ```

    ```bash
    git clone https://github.com/vfc72c8kd2-ux/dartscorer.git
    ```

    ```bash
    cd dartscorer
    ```

    ```bash
    sudo ./deploy/install-pi.sh
    ```

4. Am Ende stehen die Adressen, zum Beispiel:

    ```
    Verwaltung:  http://192.168.178.25/
    Scorer:      http://192.168.178.25/scorer
    ```

    **Diese Adresse abfotografieren** – sie wird für Handy und Tablets gebraucht.
    (Im Folgenden steht `<Pi-Adresse>` dafür, z. B. `192.168.178.25`.)

> **Software ist schon auf dem Pi?** Dann statt Schritt 3 nur `cd dartscorer` und danach `./deploy/update.sh`.
> Wurde sie früher vom Entwicklungszweig installiert, vorher **einmalig** `git checkout main` eingeben.
> Danach holt `./deploy/update.sh` immer den neuesten Stand.

### Variante: per SSH vom Laptop (ohne Tastatur am Pi)

Geht, wenn SSH auf dem Pi schon eingeschaltet ist (zum Beispiel, weil der Pi früher schon so eingerichtet wurde).

1. Laptop ins selbe Netz wie den Pi (Vereins-WLAN oder Kabel am Router).
2. Adresse des Pi herausfinden: in der Geräteliste des Routers nachsehen. Oft geht statt der Adresse auch `raspberrypi.local`.
3. Am Laptop ein Terminal öffnen. **Windows:** Start, dann „PowerShell“ eintippen. **Mac:** Programme, Dienstprogramme, „Terminal“.
4. Anmelden (`pi` durch den Benutzernamen des Pi ersetzen, die Adresse durch die des Pi):

    ```bash
    ssh pi@192.168.178.25
    ```

    Beim ersten Mal die Frage mit `yes` beantworten, dann das Passwort des Pi eingeben.
    Beim Tippen des Passworts ist nichts zu sehen, das ist normal.

5. Jetzt dieselben Befehle wie oben in Schritt 3 eingeben, danach weiter mit Abschnitt 3 „Fernseher automatisch starten“.

**Wichtig:** Mit dem **Benutzer anmelden, der am Fernseher den Desktop hat** (meist der, der beim Einrichten des Pi
angelegt wurde). Sonst startet der Fernseher-Autostart nicht. Bei `sudo reboot` bricht die Verbindung ab, das ist richtig so.
Nach etwa einer Minute kann man sich mit demselben `ssh`-Befehl wieder anmelden. Abmelden: `exit`.

### Variante: Mini-PC statt Raspberry Pi

Ein Raspberry Pi ist nicht nötig. Jeder kleine Computer mit HDMI-Anschluss geht, zum Beispiel ein gebrauchter Mini-PC
von Dell, Lenovo oder HP. Er ist schneller als ein Pi und speichert auf einer SSD statt auf einer Speicherkarte.

1. Auf dem Mini-PC **Ubuntu Desktop** installieren (kostenlos, ubuntu.com, mit USB-Stick). Beim Einrichten einen
    Benutzer anlegen, zum Beispiel `dart`.
2. Am Mini-PC ein **Terminal** öffnen: unten links auf das Raster mit den Punkten, „Terminal“ eintippen.
3. Dieselben Befehle wie oben in Schritt 3 eingeben (`sudo apt update …` bis `sudo ./deploy/install-pi.sh`).
    Das Skript heißt zwar „pi“, funktioniert aber genauso auf Ubuntu.
4. Weiter mit Abschnitt 3 „Fernseher automatisch starten“. Diesen Schritt **direkt am Mini-PC** im Terminal ausführen,
    nicht per SSH: nur dann kann das Skript den Bildschirm dauerhaft anlassen.

Das Fernseher-Skript schaltet auf Ubuntu die **automatische Anmeldung** und das **Anlassen des Bildschirms** selbst ein.
Klappt etwas davon nicht, steht am Ende „BITTE VON HAND“. Dann in den Ubuntu-Einstellungen:

- **System → Benutzer:** „Automatische Anmeldung“ einschalten.
- **Energie:** „Bildschirm ausschalten“ auf „Nie“ stellen.
- **Datenschutz → Bildschirmsperre:** „Automatische Bildschirmsperre“ ausschalten.

Windows geht für einen ersten Test auch (Node.js installieren, dann `npm install` und `npm start`), aber die
Skripte für Dauerbetrieb, Sicherung und Fernseher laufen nur unter Linux.

**Empfehlung (kann später):** Im Router dem Pi eine **feste IP-Adresse** geben („DHCP-Reservierung“ oder
„Diesem Gerät immer die gleiche IP zuweisen“). Sonst kann sich die Adresse nach einem Router-Neustart ändern.

---

## 3. Fernseher automatisch starten

> **Am Fernseher-Pi läuft schon ein anderer Autostart** (z. B. eine Webseite, die bisher beim Einschalten aufgeht)?
> Dann zuerst nachsehen, was es gibt (ändert nichts):
>
> ```bash
> ./deploy/kiosk-pi.sh --check
> ```
>
> Steht dort ein Eintrag mit „abschaltbar“, diesen abschalten. Er wird dabei gesichert, nicht gelöscht:
>
> ```bash
> ./deploy/kiosk-pi.sh --disable-other
> ```
>
> Danach wie unten weitermachen. Wer den alten Autostart später zurück möchte:
> `./deploy/kiosk-pi.sh --remove` und `./deploy/kiosk-pi.sh --restore-other`, dann `sudo reboot`.
> Einträge mit „Systemdatei“ kann das Skript nicht selbst ändern – dort steht, was man eingeben muss (sonst Foto schicken).

Im selben Terminal (wichtig: **ohne** `sudo`):

```bash
./deploy/kiosk-pi.sh
```

Danach neu starten:

```bash
sudo reboot
```

Nach dem Neustart zeigt der Fernseher von selbst **„Was soll der Fernseher zeigen?“** im Vollbild.
Die Tastatur kann jetzt abgezogen werden.

Das Skript sorgt außerdem dafür, dass sich der Bildschirm nicht abschaltet und der Pi sich automatisch anmeldet.
Hat der Pi **keinen Desktop** (nur Text am Fernseher), installiert das Skript das Nötigste für den Browser selbst
(dauert beim ersten Mal einige Minuten) und startet den Browser direkt nach der Anmeldung im Vollbild.
Nach einem Stromausfall startet alles von selbst wieder.

> **Server läuft auf einem anderen Pi?** Dann am Fernseher-Pi stattdessen:
> `./deploy/kiosk-pi.sh --url http://<Server-Adresse>/tv`

---

## 4. Verwaltung einrichten (am Handy oder Laptop)

Das Gerät muss im **Vereins-WLAN** sein.

1. Im Browser `http://<Pi-Adresse>/` öffnen.
2. **Admin-Konto anlegen** (Benutzername + Passwort gut merken).
3. **Boards** → „+ Board anlegen“ → Board 1, Board 2, Board 3 …
4. **Benutzer** → Konto mit Rolle **Schreiber** anlegen, z. B. Name `tablet`.
    Ein gemeinsames Konto reicht für alle Tablets.

5. **Spieler** → alle Spieler anlegen, die mitspielen.
6. Optional: **Boards → Fernseher** → Link für Ligaspiele bei 3K Live eintragen
    (auf live.3k-darts.com das Spiel/den Verein öffnen, Adresse aus der Adresszeile kopieren).

---

## 5. Tablets einrichten (je Tablet ca. 3 Minuten)

Gilt für **Android-Tablets mit Chrome**.

1. In Chrome in die Adresszeile `chrome://flags` eingeben.
2. Oben nach **„Insecure origins treated as secure“** suchen.
3. In das Feld die Pi-Adresse eintragen, z. B. `http://192.168.178.25` (**ohne** `/scorer`).
4. Rechts auf **Enabled** stellen → unten **Relaunch** tippen.
5. `http://<Pi-Adresse>/scorer` öffnen → mit dem Schreiber-Konto anmelden → **Board wählen**.
6. Chrome-Menü (⋮) → **„App installieren“** (oder „Zum Startbildschirm hinzufügen“) → **Installieren**.
7. Ab jetzt den Scorer über das Symbol **„Dart Scorer“** (blau-weiße Dartscheibe) starten – läuft im Vollbild.
8. In den **Tablet-Einstellungen** die Bildschirm-Abschaltung auf **„nie“** (bzw. die längste Zeit) stellen.

> Klappt Schritt 1–4 nicht: Die App **„Fully Kiosk Browser“** aus dem Play Store installieren und
> `http://<Pi-Adresse>/scorer` als Startseite eintragen.

---

## 6. Fernseher bedienen (nur mit der Maus)

- **Turnier-Live** – unsere Live-Ansicht: laufende Spiele und „Nächstes Spiel“ an den Boards.
- **Ligaspiel (3K Live)** – die eingetragene 3K-Seite. Unten links mit **−** / **+** vergrößern
  (Standard 225 % = zwei Boards füllen den Fernseher).
- **Auswahl** unten links → zurück zur Auswahl.
- Den Mauszeiger einfach liegen lassen – er verschwindet nach ein paar Sekunden.

---

## 7. Turnier spielen

1. Verwaltung → **Turniere & Ligen** → neues Turnier, z. B. **Gruppenphase + K.-o.**
    (Startpunktzahl, Best of, Ausbullen nach Wunsch).

2. **Teilnehmer** auswählen → **Auslosen & Spielplan erstellen**.
    Dabei kann je Gruppengröße ein eigenes „Best of“ gewählt werden (z. B. 4er-Gruppe Bo3, 3er-Gruppe Bo5).

3. Am Fernseher **„Turnier-Live“** anklicken.
4. Die Tablets zeigen **von selbst das nächste Spiel** ihres Boards – mit Schreiber.
    **Spiel starten** tippen und loslegen. Beim Spiel steht immer, **wer schreibt** (blau).

5. Ist ein Spiel vorbei, erscheint am Tablet das nächste. Gruppen, Tabellen und K.-o.-Runde füllen sich automatisch.

**Ergebnis von Hand** (z. B. ein Spiel fällt aus): Verwaltung → Turnier → beim Spiel **„Ergebnis eintragen“**.

**QR-Code am Tablet:** Beim nächsten Spiel zeigt jedes Tablet einen großen QR-Code. Wer ihn mit dem Handy scannt
(Kamera-App), sieht Tabellen, Spiele und Statistik des Turniers. Das Handy muss dafür im Vereins-WLAN sein.

**„Schreiber: selbst“** steht da, wenn gerade niemand frei ist (zum Beispiel 6 Spieler auf 3 Boards, alle spielen).
Dann tragen die beiden Spieler die Punkte selbst am Tablet ein.

**Jemand muss früher nach Hause:** Verwaltung → Turnier → oben **„Rückzug“** → beim Namen **„Zieht zurück“**.
Alle seine offenen Spiele gewinnt der Gegner kampflos, und er wird nicht mehr als Schreiber eingeteilt.
Aus Versehen gedrückt? Im selben Fenster **„Rückzug aufheben“**.

**Statistiken** für alle: `http://<Pi-Adresse>/turnier` (auch ohne Anmeldung, z. B. am Handy).

---

## 8. Bedienung am Tablet

| Was | Wie |
|---|---|
| Aufnahme eingeben | Zahl tippen → **OK**, oder eine der Schnelltasten (26, 41, 45, 60 …) |
| Rest vorab sehen | Schon beim Tippen zeigt das Spielerfeld den Rest nach dieser Eingabe und den Checkout-Weg (z. B. nach 2 Pfeilen: was der 3. noch bringen muss); erst **OK** trägt ein |
| Checkout | Rest eintippen → OK → Anzahl Darts wählen. Oder: grüne Taste **1/2/3 gedrückt halten** |
| Rest statt Punkte | verbleibenden Rest eintippen → **Rest** |
| Fehler korrigieren | **Undo** nimmt die letzte Aufnahme zurück |
| Anwurf tauschen | vor dem ersten Wurf: **Anwurf tauschen** oder auf den anderen Spieler tippen |
| Jeden Pfeil einzeln | oben **Menü** → **Eingabe: jeden Pfeil einzeln**. Dann ggf. **Double/Triple**, danach die Zahl. Nach 3 Pfeilen, bei Checkout oder Überworfen wird automatisch eingetragen |
| Partie abbrechen | oben **Menü** → **Partie abbrechen** (Turnierspiel wird wieder offen, freies Spiel gelöscht) |
| Andere Partie, Spieleliste | oben **Menü** → **Zur Spieleliste** |
| Ausbullen | erscheint von selbst, wenn beide die Dart-Grenze erreicht haben → Gewinner antippen |

Fällt das **WLAN kurz aus**, einfach weiterspielen: Die Eingaben werden gespeichert und automatisch
nachgeschickt (oben links steht dann „Offline, n wartend“).

---

## 9. Testabend: Darauf achten

Bitte notieren (am besten mit Foto), was auffällt:

- [ ] **Schreiber:** Schreibt immer jemand aus der eigenen Gruppe? Ist niemand doppelt eingeteilt?
- [ ] **Fernseher:** Alles gut lesbar? Wird ein Name abgeschnitten (z. B. das „g“)?
- [ ] **Nächstes Spiel:** Zeigen Tablet und Fernseher dasselbe?
- [ ] **Eingabe „Einzeln“** einmal ausprobieren – verständlich?
- [ ] **WLAN-Test:** Am Tablet kurz WLAN aus, zwei Aufnahmen eingeben, WLAN wieder an → kommen sie an?
- [ ] **Dauer:** Wann gestartet, wann fertig? Wie lange pro Spiel?
- [ ] **Neustart-Test** (am Ende): Pi kurz vom Strom → startet der Fernseher von selbst wieder? Sind alle Daten noch da?

---

## 10. Wenn etwas hakt

| Problem | Lösung |
|---|---|
| Fernseher zeigt nur den Desktop | Tastatur anstecken, Terminal öffnen, `~/.local/bin/dartscorer-tv &` eingeben. Öffnet sich die Seite, ist nur der Autostart das Problem → Foto schicken |
| Fernseher zeigt nur Text (`pi@raspberrypi:~ $`) | Tastatur anstecken, `startx` eingeben. Kommt eine Fehlermeldung → Foto schicken. Öffnet sich die Seite, `./deploy/kiosk-pi.sh` noch einmal ausführen und `sudo reboot` |
| Vollbild am Fernseher beenden | Tastatur: **Alt + F4** |
| Tablet/Handy findet den Pi nicht | Gleiches WLAN? Adresse richtig (Foto)? Am Pi im Terminal `hostname -I` zeigt die aktuelle Adresse |
| „Seite nicht erreichbar“ überall | Am Pi: `systemctl status dartscorer` – steht dort nicht „active (running)“: `sudo systemctl restart dartscorer` |
| Tablet zeigt „Offline“ | WLAN prüfen; Eingaben gehen nicht verloren, sie werden nachgeschickt |
| Fehlermeldung im Terminal | Foto machen und schicken |
| Fernseher-Autostart wieder entfernen | `./deploy/kiosk-pi.sh --remove` |
| Fernseher öffnet zwei Fenster oder eine alte Seite | `./deploy/kiosk-pi.sh --check`, dann `./deploy/kiosk-pi.sh --disable-other` und `sudo reboot` |
| Alten Autostart zurückholen | `./deploy/kiosk-pi.sh --remove`, `./deploy/kiosk-pi.sh --restore-other`, `sudo reboot` |

---

## 11. Alltag: Update, Sicherung, Neustart

Alle Befehle im Terminal des Pi, im Ordner `dartscorer` (vorher `cd dartscorer`).

| Aufgabe | Befehl |
|---|---|
| **Neue Version holen** (sichert vorher die Daten) | `./deploy/update.sh` |
| Sicherung sofort | `sudo dartscorer-backup` |
| Läuft der Server? | `systemctl status dartscorer` |
| Server neu starten | `sudo systemctl restart dartscorer` |
| Pi neu starten | `sudo reboot` |

- Die Daten liegen in `/var/lib/dartscorer/dartscorer.db`.
- **Sicherungen** entstehen stündlich (nur bei Änderungen) in `/var/lib/dartscorer/backups`; die letzten 60 bleiben.
- Der Server startet nach Stromausfall oder Neustart **von selbst**.

Weitere Einzelheiten stehen in der `README.md`.
