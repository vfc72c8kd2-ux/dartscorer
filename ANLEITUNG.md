# Dart Manager – Anleitung für das Vereinsheim

Schritt für Schritt: Raspberry Pi einrichten, Fernseher, Tablets, Verwaltung und der erste Testabend.
Annahme: **Ein Raspberry Pi** hängt am Fernseher und ist gleichzeitig der Server (Datenbank, Verwaltung, Live).
Statt des Raspberry Pi geht auch ein **Mini-PC** (z. B. Fujitsu Futro, Dell Wyse) mit Debian, siehe „Variante: Mini-PC“ in Abschnitt 2.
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

Ein Raspberry Pi ist nicht nötig. Jeder kleine Computer geht, zum Beispiel ein gebrauchter Thin Client wie der
**Fujitsu Futro S940** oder S740 oder der **Dell Wyse 5070** (gebraucht etwa 40–60 €). Er ist schneller als ein Pi,
lautlos und speichert auf einer SSD statt auf einer Speicherkarte.

**Dazu brauchst du:**

- den Mini-PC mit **Netzteil**
- einen **Adapter DisplayPort auf HDMI** (diese Geräte haben kein HDMI) für den Fernseher
- ein **LAN-Kabel** zum Router
- einmalig: **USB-Stick** (mindestens 4 GB, wird gelöscht), **Tastatur** und **Maus**, einen PC oder Laptop zum Vorbereiten des Sticks

**Betriebssystem:** Für diese kleinen Geräte (meist 32 GB Speicher) ist **Debian mit Xfce** am besten: kostenlos, schlank,
braucht nur wenige GB. Ubuntu geht auch, braucht aber rund 25 GB.

**A. USB-Stick vorbereiten (am eigenen PC, etwa 15 Minuten)**

1. Auf **debian.org** auf „Download“ klicken. Die Datei endet auf `amd64-netinst.iso` (etwa 700 MB).
2. Das kostenlose Programm **balenaEtcher** (etcher.balena.io) installieren und öffnen.
3. „Flash from file“ → die Debian-Datei wählen → den USB-Stick wählen → „Flash“. Fertig, wenn „Flash Complete“ erscheint.

**B. Debian auf dem Mini-PC installieren (etwa 30 Minuten)**

1. Mini-PC mit Fernseher (über den Adapter), Tastatur, Maus, LAN-Kabel und dem USB-Stick verbinden.
2. Einschalten und sofort mehrmals **F12** drücken (Fujitsu; bei Dell ebenfalls F12). Im Menü den USB-Stick wählen.
3. **Graphical install** wählen. Dann: Sprache **Deutsch**, Standort **Deutschland**, Tastatur **Deutsch**.
4. **Rechnername:** `dartmanager`. **Domain:** leer lassen.
5. **Root-Passwort: leer lassen** und einfach „Weiter“. Wichtig: Nur dann darf dein Benutzer später `sudo` benutzen.
6. **Benutzer:** vollständiger Name und Benutzername, zum Beispiel `dart`, dazu ein Passwort. **Gut merken.**
7. **Partitionierung:** „Geführt – vollständige Festplatte verwenden“ → die Festplatte wählen → „Alle Dateien auf eine
    Partition“ → „Partitionierung beenden“ → „Ja“. Das löscht alles, was vorher auf dem Gerät war.
8. Paketquelle: **Deutschland**, `deb.debian.org`, Proxy leer lassen.
9. **Softwareauswahl** (wichtig): Haken bei **„Debian Desktop-Umgebung“**, bei **„Xfce“**, bei **„SSH-Server“** und
    bei **„Standard-Systemwerkzeuge“**. Den Haken bei **„GNOME“ entfernen**.
10. GRUB auf der Festplatte installieren: **Ja**, die Festplatte wählen (nicht den USB-Stick).
11. Am Ende „Weiter“: Der Mini-PC startet neu. Jetzt den **USB-Stick abziehen**.

**C. Dart Manager installieren**

1. Mit Benutzer und Passwort anmelden.
2. **Terminal öffnen:** oben links auf „Anwendungen“ → **Terminal-Emulator**.
3. Dieselben Befehle wie oben in Schritt 3 eingeben (`sudo apt update …` bis `sudo ./deploy/install-pi.sh`).
    Das Skript heißt zwar „pi“, funktioniert aber genauso auf Debian.
4. Weiter mit Abschnitt 3 „Fernseher automatisch starten“. Diesen Schritt **direkt am Mini-PC** im Terminal ausführen,
    nicht per SSH: nur dann kann das Skript den Bildschirm dauerhaft anlassen.

Das Fernseher-Skript schaltet die **automatische Anmeldung** und das **Anlassen des Bildschirms** selbst ein.
Klappt etwas davon nicht, steht am Ende „BITTE VON HAND“ (dann Foto schicken). Den Bildschirm kann man auch selbst einstellen:
bei Xfce unter **Einstellungen → Energieverwaltung → Anzeige** alles auf „Nie“; bei Ubuntu unter **Energie**
„Bildschirm ausschalten“ auf „Nie“.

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

Nach dem Neustart zeigt der Fernseher von selbst die **Turnier-Live-Ansicht** im Vollbild (mit Häkchen „Ligaspiel-Live am Fernseher anbieten“ in der Verwaltung zuerst die Auswahl **„Was soll der Fernseher zeigen?“**).
Die Tastatur kann jetzt abgezogen werden.

Das Skript sorgt außerdem dafür, dass sich der Bildschirm nicht abschaltet und der Pi sich automatisch anmeldet.
Hat der Pi **keinen Desktop** (nur Text am Fernseher), installiert das Skript das Nötigste für den Browser selbst
(dauert beim ersten Mal einige Minuten) und startet den Browser direkt nach der Anmeldung im Vollbild.
Nach einem Stromausfall startet alles von selbst wieder.

> **Server läuft auf einem anderen Pi?** Dann am Fernseher-Pi stattdessen:
> `./deploy/kiosk-pi.sh --url http://<Server-Adresse>/tv`

---

## 4. Verwaltung einrichten (am Handy oder Laptop)

Am Handy stehen alle Bereiche (Spieler, Turniere & Ligen, Boards …) oben rechts unter **Menü**, am Laptop direkt in der Kopfzeile.
Unter **Einstellungen** ist alles zugeklappt: Man sieht, was an oder aus ist, Antippen öffnet die Einstellung.

Das Gerät muss im **Vereins-WLAN** sein.

1. Im Browser `http://<Pi-Adresse>/` öffnen.
2. **Admin-Konto anlegen** (Benutzername + Passwort gut merken).
3. **Boards** → „+ Board anlegen“ → Board 1, Board 2, Board 3 …
4. **Benutzer** → Konto mit Rolle **Schreiber** anlegen, z. B. Name `tablet`.
    Ein gemeinsames Konto reicht für alle Tablets.

5. **Spieler** → alle Spieler anlegen, die mitspielen.
6. Optional: **Einstellungen → Fernseher** → Link für Ligaspiele bei 3K Live eintragen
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

> **Vollbild auch ohne App:** Der Scorer schaltet sich beim ersten Antippen von selbst in den Vollbildmodus, auch im
> normalen Chrome. Abschalten (z. B. am eigenen Handy): im Spiel **Menü** → **„Vollbild ausschalten“**.
>
> Klappt Schritt 1–4 nicht: Die App **„Fully Kiosk Browser“** aus dem Play Store installieren und
> `http://<Pi-Adresse>/scorer` als Startseite eintragen.

---

## 6. Fernseher bedienen (nur mit der Maus)

- **Turnier-Live** – unsere Live-Ansicht: laufende Spiele und „Nächstes Spiel“ an den Boards.
- **Ligaspiel (3K Live)** – die eingetragene 3K-Seite. Unten links mit **−** / **+** vergrößern
  (Standard 225 % = zwei Boards füllen den Fernseher).
- **Auswahl** unten links → zurück zur Auswahl.
- Den Mauszeiger einfach liegen lassen – er verschwindet nach ein paar Sekunden.
- Die Auswahl mit dem Ligaspiel gibt es nur, wenn in der Verwaltung unter **Einstellungen → Fernseher** das Häkchen
  **„Ligaspiel-Live am Fernseher anbieten“** gesetzt ist (standardmäßig aus). Ohne Häkchen zeigt der Fernseher sofort die
  Turnier-Live-Ansicht, ganz ohne Auswahl.

---

## 7. Turnier spielen

1. Verwaltung → **Turniere & Ligen** → neues Turnier, z. B. **Gruppenphase + K.-o.**
    (Startpunktzahl, Best of, Ausbullen nach Wunsch).
    Häkchen **„Spiel um Platz 3“**: Die beiden Verlierer der Halbfinals spielen um Platz 3 – mit demselben Best of
    wie das Finale und vor dem Finale (geht ab 4 Spielern in der K.-o.-Runde).

2. **Teilnehmer** auswählen → **Auslosen & Spielplan erstellen**.
    Dabei kann je Gruppengröße ein eigenes „Best of“ gewählt werden (z. B. 4er-Gruppe Bo3, 3er-Gruppe Bo5).
    **Best of 2** heißt: Nach 1:1 ist das Spiel unentschieden (je 1 Punkt). Das gibt es nur in der Gruppenphase,
    bei Jeder gegen jeden und bei freien Spielen, nicht im K.-o.

3. Am Fernseher **„Turnier-Live“** anklicken.
4. Die Tablets zeigen **von selbst das nächste Spiel** ihres Boards – mit Schreiber.
    **Spiel starten** tippen und loslegen. Wer anfängt, legt man danach vor dem ersten Wurf fest (Anwurf-Balken).
    Beim Spiel steht immer, **wer schreibt** (blau).
    Ab „Spiel starten“ zeigt der Fernseher das Spiel schon mit 501 : 501. Versehentlich gestartet? Ohne Wurf über
    „Menü“ → „Zur Spieleliste“ zurück, dann ist es wieder das nächste Spiel.

5. Ist ein Spiel vorbei, erscheint am Tablet das nächste. Gruppen, Tabellen und K.-o.-Runde füllen sich automatisch.

**Ligaspieltag mit Mannschaften** (Format `EEEEDDEEEEDD`): Verwaltung → Liga → beim Spieltag **„Spielbericht / Aufstellung“**.
Oben steht, wer **Heim** und wer **Gast** ist. Stimmt das nicht mit dem offiziellen Spielplan überein: **„Heim/Gast tauschen“**
(nur bevor das erste Spiel begonnen hat). Danach unter **Spieltagskader** je Mannschaft **Spieler 1 bis 8** auswählen und darunter einmal **„In den Spielbericht übernehmen“** tippen
(gilt für beide Mannschaften): Spieler 1–4 werden zu Einzel 1–4. Alle weiteren Spiele (Doppel, 2. Halbzeit) besetzt ihr direkt in der **Spieleliste**
darunter: bei jedem Spiel die Spieler auswählen, es wird sofort gespeichert. Die Tablets zeigen dann die Spiele mit den
richtigen Spielern: **ungerade Spiele an Board 1, gerade an Board 2** (die ersten beiden der gewählten Boards). Geschrieben wird
nach Liga-Regel: ungerade Spiele schreibt die **Gastmannschaft**, gerade die **Heimmannschaft**; Tablet und Live zeigen das an.
Am Ende **„Als PDF speichern“** tippen: Es öffnet sich der Druckdialog, dort als Drucker **„Als PDF speichern“** wählen.
Das PDF enthält alle Spiele mit Spielern und Legs, den Spieltagskader und die **Highlights** (180er, 171er,
Highfinishes ab 100, Shortlegs bis 18 Darts, je Spieler zusammengezählt) – damit lässt sich alles in 3K übertragen.
Blockiert der Browser das neue Fenster, einmal Pop-ups für die Seite erlauben.

**Nur auf manchen Boards spielen** (z. B. nur 4 Leute, also 2 Boards): Verwaltung → Turnier → **„Bearbeiten“** →
unter **„Gespielt wird auf“** die Boards anhaken, auf denen gespielt wird → **„Speichern“**. Das geht auch, wenn das
Turnier schon läuft. Die anderen Boards zeigen dann keine Spiele dieses Turniers.

**Ergebnis von Hand** (z. B. ein Spiel fällt aus): Verwaltung → Turnier → beim Spiel **„Ergebnis eintragen“**.

**QR-Code am Tablet:** Beim nächsten Spiel zeigt jedes Tablet einen großen QR-Code. Wer ihn mit dem Handy scannt
(Kamera-App), sieht Tabellen, Spiele und Statistik des Turniers. Das Handy muss dafür im Vereins-WLAN sein –
außer Live und Statistiken sind auch über das Internet erreichbar (z. B. per Cloudflare-Tunnel): Dann unter
**Einstellungen → „Von außen erreichbar“** die Internetadresse eintragen (z. B. `https://dart.meinverein.de`). Die QR-Codes
zeigen ab dem nächsten Neuladen der Tablets dorthin und funktionieren auch im Gastnetz und mit mobilen Daten.

**Statistiken auch bei ausgeschaltetem Rechner:** Unter **Einstellungen → „Kopie bei Cloudflare“** einmal den Schlüssel von
Cloudflare einfügen (die Schritte stehen dort). Danach legt der Rechner nach jeder Änderung automatisch eine Kopie der
Tabellen und Statistiken bei Cloudflare ab. Ist der Rechner aus, zeigt die Internetadresse diese Kopie mit dem Hinweis
„Stand vom …“. Live gibt es nur, solange der Rechner läuft.

**Online-Anmeldung zum Training** (statt Umfrage in der Gruppe): Unter **Einstellungen → „Online-Anmeldung zum Training“**
einschalten, den **Trainingstag** (z. B. Mittwoch) festlegen und wählen, von welchem Turnier die Einstellungen
übernommen werden (Modus, Best of, Boards …). Ein **Vereins-Code** ist freiwillig: Leer = jeder mit dem Link kann sich
anmelden; mit Code muss man ihn auf der Seite eingeben. Dann den Link `https://<Internetadresse>/anmeldung` in die Gruppe schicken. Dort trägt jeder seinen Namen ein (auch Gäste) und tippt **„Ich bin dabei“**.
Wer doch nicht kann, trägt sich mit **„Doch nicht dabei? Hier austragen“** wieder aus. Darunter steht, wer schon dabei ist. Das klappt auch, wenn der Rechner im Vereinsheim aus ist.
Am Trainingstag holt der Rechner nach dem Hochfahren die Anmeldungen ab (und danach alle 2 Minuten): Er legt das Turnier
**„Training TT.MM.JJJJ“** an, legt neue Namen als Spieler an und trägt alle Angemeldeten als Teilnehmer ein. Du prüfst nur
noch die Liste und tippst **„Auslosen & Spielplan erstellen“** – danach zeigt die Anmeldeseite schon das nächste Training.
Unter den Einstellungen steht die **Liste, wer dabei ist**. Mit **„Entfernen“** nimmst du einen Eintrag raus
(z. B. Spaß-Namen oder doppelt Angemeldete): Er verschwindet von der Anmeldeseite und aus dem Training.
Voraussetzung: Die **Kopie bei Cloudflare** ist eingerichtet.

**„Schreiber: selbst“** steht da, wenn gerade niemand frei ist (zum Beispiel 6 Spieler auf 3 Boards, alle spielen).
Dann tragen die beiden Spieler die Punkte selbst am Tablet ein.

**Jemand muss früher nach Hause:** Verwaltung → Turnier → oben **„Rückzug“** → beim Namen **„Zieht zurück“**.
Alle seine offenen Spiele gewinnt der Gegner kampflos, und er wird nicht mehr als Schreiber eingeteilt.
Aus Versehen gedrückt? Im selben Fenster **„Rückzug aufheben“**.

**Statistiken** für alle: `http://<Pi-Adresse>/turnier` (auch ohne Anmeldung, z. B. am Handy).
Am Handy wechselt man durch Wischen nach links oder rechts zwischen Spiele, Tabelle, K.O., Statistik und Highlights.
Ein gespieltes Spiel antippen zeigt seine Statistik; unten unter „Legs“ steht zu jedem Leg der Average beider Spieler
(„Ø 98.3 : 75.0“), aufgeklappt mit allen Aufnahmen.

---

## 8. Bedienung am Tablet

| Was | Wie |
|---|---|
| Aufnahme eingeben | Zahl tippen (steht groß in der Aufnahmezeile) → **OK** (große grüne Taste unten rechts), oder eine der Schnelltasten links (26, 41, 45, 60 …) |
| Rest vorab sehen | Schon beim Tippen zeigt das Spielerfeld den Rest nach dieser Eingabe und den Checkout-Weg (z. B. nach 2 Pfeilen: was der 3. noch bringen muss); erst **OK** trägt ein |
| Kästchen unter dem Rest | **100+**, **140+**, **180** = Anzahl solcher Aufnahmen; **Ø** = ganzes Spiel, **Leg-Ø** = nur das laufende Leg (Live-Ansicht zeigt nur „Avg“ fürs ganze Spiel); **Darts** im Leg |
| Checkout | Rest eintippen → OK → Anzahl Darts wählen. Oder: grüne Taste **1/2/3 gedrückt halten** |
| Rest statt Punkte | verbleibenden Rest eintippen → **Rest** (rechts neben der Aufnahmezeile) |
| Fehler korrigieren | **Undo** nimmt die letzte Aufnahme zurück |
| Nach dem Spiel | Das Tablet geht nach 30 Sekunden von selbst zum nächsten Spiel (Antippen verlängert). Bei freien Spielen gibt es „Revanche“ mit getauschtem Anwurf |
| Ältere Aufnahme korrigieren | **Menü**, „Aufnahme korrigieren“: Aufnahme antippen, richtige Punktzahl eintippen, „Speichern“ (nur im laufenden Leg) |
| Anwurf tauschen | vor dem ersten Wurf: **Anwurf tauschen** oder auf den anderen Spieler tippen |
| Jeden Pfeil einzeln | oben **Menü** → **Eingabe: jeden Pfeil einzeln**. Dann ggf. **Double/Triple**, danach die Zahl. Nach 3 Pfeilen, bei Checkout oder Überworfen wird automatisch eingetragen |
| Vollbild | schaltet sich beim ersten Antippen ein; oben **Menü** → **Vollbild ausschalten** bzw. **einschalten** (gilt für dieses Gerät) |
| Partie abbrechen | oben **Menü** → **Partie abbrechen** (Turnierspiel wird wieder offen, freies Spiel gelöscht) |
| Andere Partie, Spieleliste | oben **Menü** → **Zur Spieleliste** (ein freies Spiel ohne Wurf wird dabei gelöscht) |
| Viele alte offene freie Spiele | Verwaltung → **Boards** → **Spielaufruf** → **Offene freie Spiele löschen** |
| Bullfinish | Nach einem Checkout, bei dem der letzte Dart ins Bull gegangen sein kann, fragt das Tablet „Bullfinish?“ → **Ja** oder **Nein** |
| Highlight im Doppel | bei 180, 171er, Highfinish und Bullfinish fragt das Tablet „Wer hat geworfen?“ → den richtigen Partner antippen |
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
| **Neue Version holen** (sichert vorher die Daten) | passiert **automatisch beim Hochfahren**; sofort: `./deploy/update.sh` |
| Automatisches Update einrichten (einmalig) | `sudo ./deploy/autoupdate-setup.sh` |
| Sicherung sofort | `sudo dartscorer-backup` |
| Läuft der Server? | `systemctl status dartscorer` |
| Server neu starten | `sudo systemctl restart dartscorer` |
| Pi neu starten | `sudo reboot` |

- Die Daten liegen in `/var/lib/dartscorer/dartscorer.db`.
- **Sicherungen** entstehen stündlich (nur bei Änderungen) in `/var/lib/dartscorer/backups`; die letzten 60 bleiben.
- Der Server startet nach Stromausfall oder Neustart **von selbst**.
- Am Ende zeigt das Update die **Version** an, z. B. `Version v1.0` oder `v1.0-3-g83ff28a` (= 3 Änderungen nach 1.0).

**Automatisches Update:** Bei jedem Einschalten schaut der Pi, ob es eine neue Version gibt, und spielt sie ein
(vorher wird gesichert). Das Hochfahren dauert dadurch höchstens etwa eine Minute länger. Ohne Internet startet einfach
die bisherige Version. Startet eine neue Version nicht richtig, nimmt der Pi von selbst wieder die vorherige.
In der Verwaltung unter **Einstellungen → Updates** steht, welche Version läuft und was beim letzten Hochfahren passiert ist;
dort lässt sich das automatische Update auch aus- und einschalten.

**Neue Version macht Probleme? Zurück auf die letzte gute Version:**

```bash
git fetch --tags
git tag
git checkout v1.0
sudo systemctl restart dartscorer
```

`git tag` listet alle Versionen; statt `v1.0` die gewünschte eintragen. Die Daten bleiben dabei erhalten.
Später holt `./deploy/update.sh` wieder den neuesten Stand.

Weitere Einzelheiten stehen in der `README.md`.
