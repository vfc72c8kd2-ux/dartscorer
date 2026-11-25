#!/usr/bin/env bash
#
# Dart Manager – Fernseher-Pi: Beim Hochfahren automatisch die Fernseher-Startseite (/tv) im Vollbild öffnen.
# Voraussetzung: Raspberry Pi OS **mit Desktop** (der Pi am Fernseher), Anmeldung ohne Passwort (Standard im Imager).
#
# Aufruf (im geklonten Repository, als normaler Benutzer – NICHT mit sudo):
#   ./deploy/kiosk-pi.sh                              # Server läuft auf demselben Pi → http://localhost/tv
#   ./deploy/kiosk-pi.sh --url http://192.168.1.10/tv # Server läuft auf einem anderen Pi
#   ./deploy/kiosk-pi.sh --remove                     # Autostart wieder entfernen
#   ./deploy/kiosk-pi.sh --check                      # nur nachsehen: welche Autostarts gibt es schon? (ändert nichts)
#   ./deploy/kiosk-pi.sh --disable-other              # andere Browser-/Kiosk-Autostarts abschalten (mit Sicherung)
#   ./deploy/kiosk-pi.sh --restore-other              # abgeschaltete Autostarts zurückholen
#
# Was passiert:
#   1. Chromium wird installiert, falls nötig
#   2. Bildschirmschoner / Abschalten des Bildschirms wird ausgeschaltet
#   3. Autostart-Eintrag: wartet, bis der Server antwortet, dann Chromium im Kiosk-Modus (ganzer Bildschirm)
#
# Beenden des Vollbilds (nur mit Tastatur): Alt+F4. Neu starten: Pi neu starten oder ~/.local/bin/dartscorer-tv
#
# Das Skript kann gefahrlos mehrfach ausgeführt werden.

set -euo pipefail

URL="http://localhost/tv"
REMOVE=0
MODE=install
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --remove) REMOVE=1; shift ;;
    --check) MODE=check; shift ;;
    --disable-other) MODE=disable; shift ;;
    --restore-other) MODE=restore; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 1 ;;
  esac
done

if [[ $EUID -eq 0 ]]; then
  echo "Bitte OHNE sudo als der Benutzer ausführen, der am Fernseher angemeldet ist:  ./deploy/kiosk-pi.sh" >&2
  exit 1
fi

AUTOSTART_DIR="$HOME/.config/autostart"
DESKTOP_FILE="$AUTOSTART_DIR/dartscorer-tv.desktop"
LAUNCHER="$HOME/.local/bin/dartscorer-tv"

step() { echo; echo "==> $*"; }

# ---------------------------------------------------------------------------
# Andere Autostarts (z. B. ein älterer Kiosk-Browser) finden, abschalten, zurückholen
# ---------------------------------------------------------------------------
BROWSER_RE='chromium|chrome|firefox|epiphany|midori|kiosk|https?://'
BACKUP_DIR="$HOME/.config/autostart-vor-dartscorer"
USER_SESSION_FILES=("$HOME/.config/lxsession/LXDE-pi/autostart" "$HOME/.config/labwc/autostart" "$HOME/.config/wayfire.ini")
SYSTEM_SESSION_FILES=(/etc/xdg/lxsession/LXDE-pi/autostart /etc/xdg/labwc/autostart /etc/rc.local)
FOUND=0

found() { FOUND=$((FOUND + 1)); echo "  • $*"; }

check_autostarts() {
  FOUND=0
  echo "Gefundene Autostarts mit Browser oder Webseite (außer dem des Dart Managers):"
  local f line
  for f in "$AUTOSTART_DIR"/*.desktop; do
    [[ -e "$f" && "$f" != "$DESKTOP_FILE" ]] || continue
    line="$(grep -E '^Exec=' "$f" | head -1 || true)"
    if grep -qiE "$BROWSER_RE" <<<"$line"; then found "$f  ($line)  [abschaltbar]"; fi
  done
  for f in /etc/xdg/autostart/*.desktop; do
    [[ -e "$f" ]] || continue
    line="$(grep -E '^Exec=' "$f" | head -1 || true)"
    if grep -qiE "$BROWSER_RE" <<<"$line"; then found "$f  ($line)  [Systemdatei, nur von Hand: sudo mv \"$f\" ~/]"; fi
  done
  for f in "${USER_SESSION_FILES[@]}"; do
    [[ -f "$f" ]] || continue
    while IFS= read -r line; do found "$f: $line  [abschaltbar]"; done < <(grep -vE '^\s*#' "$f" | grep -iE "$BROWSER_RE" | grep -v dartscorer || true)
  done
  for f in "${SYSTEM_SESSION_FILES[@]}"; do
    [[ -f "$f" ]] || continue
    while IFS= read -r line; do found "$f: $line  [Systemdatei, nur von Hand mit sudo bearbeiten]"; done < <(grep -vE '^\s*#' "$f" | grep -iE "$BROWSER_RE" || true)
  done
  if command -v crontab >/dev/null 2>&1; then
    while IFS= read -r line; do found "crontab: $line  [abschaltbar]"; done < <(crontab -l 2>/dev/null | grep -E '^\s*@reboot' | grep -iE "$BROWSER_RE" || true)
  fi
  for f in "$HOME"/.config/systemd/user/*.service; do
    [[ -e "$f" ]] || continue
    if grep -qiE "$BROWSER_RE" "$f"; then found "Benutzer-Dienst $(basename "$f")  [abschaltbar]"; fi
  done
  for f in /etc/systemd/system/*.service; do
    [[ -e "$f" ]] || continue
    [[ "$(basename "$f")" == dartscorer* ]] && continue
    if grep -qiE "ExecStart=.*($BROWSER_RE)" "$f"; then found "Systemdienst $(basename "$f")  [nur von Hand: sudo systemctl disable --now $(basename "$f")]"; fi
  done
  [[ $FOUND -eq 0 ]] && echo "  (keine)"
  return 0
}

disable_other() {
  mkdir -p "$BACKUP_DIR"
  local f line n=0
  for f in "$AUTOSTART_DIR"/*.desktop; do
    [[ -e "$f" && "$f" != "$DESKTOP_FILE" ]] || continue
    line="$(grep -E '^Exec=' "$f" | head -1 || true)"
    if grep -qiE "$BROWSER_RE" <<<"$line"; then mv "$f" "$BACKUP_DIR/"; echo "  abgeschaltet: $f"; n=$((n + 1)); fi
  done
  for f in "${USER_SESSION_FILES[@]}"; do
    [[ -f "$f" ]] || continue
    if grep -vE '^\s*#' "$f" | grep -iE "$BROWSER_RE" | grep -qv dartscorer; then
      [[ -f "$f.vor-dartscorer" ]] || cp "$f" "$f.vor-dartscorer"
      # Zeilen mit Browser/Webseite auskommentieren (Sicherung: <Datei>.vor-dartscorer)
      awk -v re="$BROWSER_RE" '!/^[[:space:]]*#/ && tolower($0) ~ re && $0 !~ /dartscorer/ {print "# deaktiviert für den Dart Manager: " $0; next} {print}' "$f.vor-dartscorer" > "$f"
      echo "  abgeschaltet (Zeilen auskommentiert): $f"; n=$((n + 1))
    fi
  done
  if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -E '^\s*@reboot' | grep -qiE "$BROWSER_RE"; then
    crontab -l > "$BACKUP_DIR/crontab"
    awk -v re="$BROWSER_RE" '/^[[:space:]]*@reboot/ && tolower($0) ~ re {print "# deaktiviert für den Dart Manager: " $0; next} {print}' "$BACKUP_DIR/crontab" | crontab -
    echo "  abgeschaltet: @reboot-Einträge in der crontab"; n=$((n + 1))
  fi
  for f in "$HOME"/.config/systemd/user/*.service; do
    [[ -e "$f" ]] || continue
    if grep -qiE "$BROWSER_RE" "$f"; then
      systemctl --user disable --now "$(basename "$f")" >/dev/null 2>&1 || true
      basename "$f" >> "$BACKUP_DIR/benutzer-dienste.txt"
      echo "  abgeschaltet: Benutzer-Dienst $(basename "$f")"; n=$((n + 1))
    fi
  done
  echo "  $n Autostart(s) abgeschaltet. Sicherung: $BACKUP_DIR, zurückholen: ./deploy/kiosk-pi.sh --restore-other"
}

restore_other() {
  local f n=0
  if [[ -d "$BACKUP_DIR" ]]; then
    for f in "$BACKUP_DIR"/*.desktop; do
      [[ -e "$f" ]] || continue
      mkdir -p "$AUTOSTART_DIR"; mv "$f" "$AUTOSTART_DIR/"; echo "  zurück: $AUTOSTART_DIR/$(basename "$f")"; n=$((n + 1))
    done
    if [[ -f "$BACKUP_DIR/crontab" ]]; then crontab "$BACKUP_DIR/crontab"; rm -f "$BACKUP_DIR/crontab"; echo "  zurück: crontab"; n=$((n + 1)); fi
    if [[ -f "$BACKUP_DIR/benutzer-dienste.txt" ]]; then
      while IFS= read -r f; do systemctl --user enable "$f" >/dev/null 2>&1 || true; echo "  wieder an: Benutzer-Dienst $f"; n=$((n + 1)); done < "$BACKUP_DIR/benutzer-dienste.txt"
      rm -f "$BACKUP_DIR/benutzer-dienste.txt"
    fi
  fi
  for f in "${USER_SESSION_FILES[@]}"; do
    if [[ -f "$f.vor-dartscorer" ]]; then mv "$f.vor-dartscorer" "$f"; echo "  zurück: $f"; n=$((n + 1)); fi
  done
  echo "  $n Autostart(s) zurückgeholt. Wirksam nach dem nächsten Neustart."
}

if [[ "$MODE" == check ]]; then check_autostarts; exit 0; fi
if [[ "$MODE" == disable ]]; then step "Andere Autostarts abschalten"; disable_other; echo; check_autostarts; exit 0; fi
if [[ "$MODE" == restore ]]; then step "Abgeschaltete Autostarts zurückholen"; restore_other; exit 0; fi

if [[ $REMOVE -eq 1 ]]; then
  rm -f "$DESKTOP_FILE" "$LAUNCHER"
  echo "Autostart der Fernseher-Seite entfernt."
  exit 0
fi

# ---------------------------------------------------------------------------
step "Vorhandene Autostarts prüfen"
check_autostarts
OTHER=$FOUND

# ---------------------------------------------------------------------------
step "Chromium prüfen"
BROWSER="$(command -v chromium || command -v chromium-browser || true)"
if [[ -z "$BROWSER" ]]; then
  echo "Installiere Chromium …"
  sudo apt-get update -qq
  sudo apt-get install -y -qq chromium >/dev/null 2>&1 || sudo apt-get install -y -qq chromium-browser >/dev/null
  BROWSER="$(command -v chromium || command -v chromium-browser || true)"
  [[ -n "$BROWSER" ]] || { echo "Chromium konnte nicht installiert werden." >&2; exit 1; }
fi
echo "Browser: $BROWSER"
command -v curl >/dev/null 2>&1 || { sudo apt-get install -y -qq curl >/dev/null; }

# ---------------------------------------------------------------------------
step "Bildschirm nicht mehr automatisch abschalten"
if command -v raspi-config >/dev/null 2>&1; then
  sudo raspi-config nonint do_blanking 1 || true   # 1 = Abschalten deaktiviert
  echo "Bildschirm-Abschaltung ausgeschaltet."
else
  echo "raspi-config nicht gefunden – bitte in den Einstellungen „Screen Blanking“ ausschalten."
fi

# ---------------------------------------------------------------------------
step "Startskript anlegen ($LAUNCHER)"
mkdir -p "$(dirname "$LAUNCHER")" "$AUTOSTART_DIR"
cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
# Fernseher-Startseite des Dart Managers im Vollbild öffnen (angelegt von deploy/kiosk-pi.sh)
URL="$URL"
# Warten, bis der Server antwortet (nach Stromausfall startet der Pi schneller als der Dienst)
for i in \$(seq 1 90); do
  curl -fs -o /dev/null --max-time 2 "\$URL" && break
  sleep 2
done
# Meldung „Chromium wurde nicht korrekt beendet“ nach Stromausfall unterdrücken
PREFS="\$HOME/.config/chromium/Default/Preferences"
[[ -f "\$PREFS" ]] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "\$PREFS"
exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \\
  --disable-features=Translate --check-for-update-interval=31536000 --password-store=basic \\
  --autoplay-policy=no-user-gesture-required "\$URL"
EOF
chmod +x "$LAUNCHER"

# ---------------------------------------------------------------------------
step "Autostart einrichten ($DESKTOP_FILE)"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Dart Manager – Fernseher
Comment=Öffnet die Fernseher-Startseite des Dart Managers im Vollbild
Exec=$LAUNCHER
X-GNOME-Autostart-enabled=true
EOF

# Automatische Anmeldung am Desktop (falls verfügbar), damit nach dem Einschalten keine Eingabe nötig ist
if command -v raspi-config >/dev/null 2>&1; then
  sudo raspi-config nonint do_boot_behaviour B4 || true   # B4 = Desktop, automatisch angemeldet
fi

echo
echo "=================================================================="
echo " Fertig. Nach dem nächsten Neustart öffnet der Pi automatisch:"
echo "   $URL"
echo
echo " Jetzt testen ohne Neustart:   $LAUNCHER &"
echo " Neu starten:                  sudo reboot"
echo " Vollbild beenden (Tastatur):  Alt+F4"
echo " Autostart entfernen:          ./deploy/kiosk-pi.sh --remove"
if [[ $OTHER -gt 0 ]]; then
  echo
  echo " ACHTUNG: Es gibt noch $OTHER andere(n) Autostart(s) mit Browser (siehe oben, „Vorhandene Autostarts prüfen“)."
  echo " Sonst öffnen sich am Fernseher zwei Fenster. Abschalten (mit Sicherung):  ./deploy/kiosk-pi.sh --disable-other"
fi
echo "=================================================================="
