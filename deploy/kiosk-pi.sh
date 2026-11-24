#!/usr/bin/env bash
#
# Dart Manager – Fernseher-Pi: Beim Hochfahren automatisch die Fernseher-Startseite (/tv) im Vollbild öffnen.
# Voraussetzung: Raspberry Pi OS **mit Desktop** (der Pi am Fernseher), Anmeldung ohne Passwort (Standard im Imager).
#
# Aufruf (im geklonten Repository, als normaler Benutzer – NICHT mit sudo):
#   ./deploy/kiosk-pi.sh                              # Server läuft auf demselben Pi → http://localhost/tv
#   ./deploy/kiosk-pi.sh --url http://192.168.1.10/tv # Server läuft auf einem anderen Pi
#   ./deploy/kiosk-pi.sh --remove                     # Autostart wieder entfernen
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
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --remove) REMOVE=1; shift ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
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

if [[ $REMOVE -eq 1 ]]; then
  rm -f "$DESKTOP_FILE" "$LAUNCHER"
  echo "Autostart der Fernseher-Seite entfernt."
  exit 0
fi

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
echo "=================================================================="
