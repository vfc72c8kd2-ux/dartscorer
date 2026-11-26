#!/usr/bin/env bash
#
# Dart Manager – Fernseher-Pi: Beim Hochfahren automatisch die Fernseher-Startseite (/tv) im Vollbild öffnen.
# Läuft mit Raspberry Pi OS **mit Desktop** und auch **ohne Desktop** (Lite bzw. Start in die Textkonsole):
# Ohne Desktop wird nur das Nötigste für die Grafik installiert (X-Server), und nach der automatischen
# Anmeldung auf der Konsole startet der Browser direkt im Vollbild.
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
#   3. Autostart: wartet, bis der Server antwortet, dann Chromium im Kiosk-Modus (ganzer Bildschirm)
#      mit Desktop: ~/.config/autostart/dartscorer-tv.desktop
#      ohne Desktop: ~/.xinitrc und ein Block in ~/.bash_profile bzw. ~/.profile (startx auf tty1)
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
XINITRC="$HOME/.xinitrc"
# Anmeldeskript der Konsole: ~/.bash_profile, falls vorhanden (dann liest bash ~/.profile nicht mehr), sonst ~/.profile
PROFILE_FILE="$HOME/.profile"; [[ -f "$HOME/.bash_profile" ]] && PROFILE_FILE="$HOME/.bash_profile"
PROFILE_BEGIN="# >>> dartscorer-tv (angelegt von deploy/kiosk-pi.sh) >>>"
PROFILE_END="# <<< dartscorer-tv <<<"
# Desktop vorhanden? (Raspberry Pi OS mit Desktop bringt Sitzungen und den Anmeldemanager lightdm mit)
has_desktop() {
  compgen -G "/usr/share/xsessions/*.desktop" >/dev/null || compgen -G "/usr/share/wayland-sessions/*.desktop" >/dev/null \
    || command -v lightdm >/dev/null 2>&1
}
remove_console_kiosk() {
  local f
  for f in "$HOME/.bash_profile" "$HOME/.profile"; do
    if [[ -f "$f" ]] && grep -qF "$PROFILE_BEGIN" "$f"; then sed -i '/^# >>> dartscorer-tv/,/^# <<< dartscorer-tv <<</d' "$f"; fi
  done
  if [[ -f "$XINITRC" ]] && grep -q "dartscorer" "$XINITRC"; then
    rm -f "$XINITRC"
    if [[ -f "$XINITRC.vor-dartscorer-tv" ]]; then mv "$XINITRC.vor-dartscorer-tv" "$XINITRC"; fi
  fi
  return 0
}

step() { echo; echo "==> $*"; }

# Mini-PC (Ubuntu/Debian) statt Raspberry Pi: dort gibt es kein raspi-config.
# Automatische Anmeldung am Desktop über den Anmeldemanager einschalten (gdm3 bei Ubuntu/GNOME, lightdm bei Xfce u. a.).
desktop_autologin() {
  local f done=0
  for f in /etc/gdm3/custom.conf /etc/gdm3/daemon.conf; do
    [[ -f "$f" ]] || continue
    sudo cp -n "$f" "$f.vor-dartscorer" 2>/dev/null || true
    if grep -qE '^#?[[:space:]]*AutomaticLoginEnable[[:space:]]*=' "$f"; then
      sudo sed -i -E "s/^#?[[:space:]]*AutomaticLoginEnable[[:space:]]*=.*/AutomaticLoginEnable = true/; s/^#?[[:space:]]*AutomaticLogin[[:space:]]*=.*/AutomaticLogin = $USER/" "$f"
    else
      sudo sed -i -E "s/^\[daemon\]$/[daemon]\nAutomaticLoginEnable = true\nAutomaticLogin = $USER/" "$f"
    fi
    grep -q "^AutomaticLogin = $USER" "$f" && done=1
    break
  done
  if [[ $done -eq 0 && -f /etc/lightdm/lightdm.conf ]]; then
    sudo cp -n /etc/lightdm/lightdm.conf /etc/lightdm/lightdm.conf.vor-dartscorer 2>/dev/null || true
    if grep -qE '^#?autologin-user=' /etc/lightdm/lightdm.conf; then
      sudo sed -i -E "s/^#?autologin-user=.*/autologin-user=$USER/" /etc/lightdm/lightdm.conf
    else
      sudo sed -i -E "s/^\[Seat:\*\]$/[Seat:*]\nautologin-user=$USER/" /etc/lightdm/lightdm.conf
    fi
    grep -q "^autologin-user=$USER" /etc/lightdm/lightdm.conf && done=1
  fi
  if [[ $done -eq 1 ]]; then echo "Automatische Anmeldung für $USER eingeschaltet."
  else echo "BITTE VON HAND: In den Systemeinstellungen unter Benutzer die automatische Anmeldung für $USER einschalten."; fi
}
# Bildschirm nicht abschalten und nicht sperren (GNOME/Ubuntu); wirkt nur in der Desktop-Sitzung, nicht per SSH
desktop_no_blanking() {
  local ok=0
  # Xfce (z. B. Debian mit Xfce auf einem kleinen Mini-PC): Energieverwaltung soll den Bildschirm nie abschalten
  if command -v xfconf-query >/dev/null 2>&1 \
    && xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/dpms-enabled -n -t bool -s false 2>/dev/null; then
    xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/blank-on-ac -n -t int -s 0 2>/dev/null || true
    xfconf-query -c xfce4-power-manager -p /xfce4-power-manager/lock-screen-suspend-hibernate -n -t bool -s false 2>/dev/null || true
    ok=1
  fi
  # GNOME (Ubuntu)
  if command -v gsettings >/dev/null 2>&1 \
    && gsettings set org.gnome.desktop.session idle-delay 0 2>/dev/null \
    && gsettings set org.gnome.desktop.screensaver lock-enabled false 2>/dev/null; then
    gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing' 2>/dev/null || true
    ok=1
  fi
  if [[ $ok -eq 1 ]]; then
    echo "Bildschirm-Abschaltung und Sperre ausgeschaltet."
  else
    echo "BITTE VON HAND: In den Einstellungen unter Energie bzw. Energieverwaltung „Bildschirm ausschalten“ auf „Nie“ stellen"
    echo "                und die automatische Bildschirmsperre ausschalten."
  fi
}

# ---------------------------------------------------------------------------
# Andere Autostarts (z. B. ein älterer Kiosk-Browser) finden, abschalten, zurückholen
# ---------------------------------------------------------------------------
BROWSER_RE='chromium|chrome|firefox|epiphany|midori|kiosk|https?://|startx|xinit '
BACKUP_DIR="$HOME/.config/autostart-vor-dartscorer"
USER_SESSION_FILES=("$HOME/.config/lxsession/LXDE-pi/autostart" "$HOME/.config/labwc/autostart" "$HOME/.config/wayfire.ini"
  "$HOME/.bash_profile" "$HOME/.profile" "$HOME/.bashrc" "$HOME/.xinitrc")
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
  remove_console_kiosk
  echo "Autostart der Fernseher-Seite entfernt."
  exit 0
fi

# ---------------------------------------------------------------------------
step "Vorhandene Autostarts prüfen"
check_autostarts
OTHER=$FOUND

# ---------------------------------------------------------------------------
if has_desktop; then
  DESKTOP=1; echo; echo "Desktop gefunden: Autostart über den Desktop."
else
  DESKTOP=0; echo; echo "Kein Desktop gefunden (Start in die Textkonsole): Der Browser startet direkt nach der Anmeldung."
  step "Grafik für den Browser installieren (X-Server, ohne Desktop)"
  if ! command -v startx >/dev/null 2>&1 || ! command -v xset >/dev/null 2>&1; then
    sudo apt-get update -qq
    sudo apt-get install -y -qq --no-install-recommends xserver-xorg xinit x11-xserver-utils >/dev/null
  fi
  command -v startx >/dev/null 2>&1 || { echo "X-Server konnte nicht installiert werden." >&2; exit 1; }
  echo "X-Server ist vorhanden."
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
elif has_desktop; then
  desktop_no_blanking
else
  echo "Kein raspi-config: Der Bildschirm bleibt durch die Einstellungen beim Start des Browsers an."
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
# Bildschirmschoner und Energiesparen des Bildschirms aus (X-Desktop; unter Wayland ohne Wirkung)
command -v xset >/dev/null 2>&1 && xset s off s noblank -dpms 2>/dev/null
# Meldung „Chromium wurde nicht korrekt beendet“ nach Stromausfall unterdrücken
PREFS="\$HOME/.config/chromium/Default/Preferences"
[[ -f "\$PREFS" ]] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "\$PREFS"
exec "$BROWSER" "\$@" --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \\
  --disable-features=Translate --check-for-update-interval=31536000 --password-store=basic \\
  --autoplay-policy=no-user-gesture-required "\$URL"
EOF
chmod +x "$LAUNCHER"

# ---------------------------------------------------------------------------
if [[ $DESKTOP -eq 0 ]]; then
  step "Autostart ohne Desktop einrichten ($XINITRC, $PROFILE_FILE)"
  remove_console_kiosk
  # Vorhandene fremde ~/.xinitrc sichern
  if [[ -f "$XINITRC" ]]; then mv "$XINITRC" "$XINITRC.vor-dartscorer-tv"; fi
  cat > "$XINITRC" <<XEOF
#!/bin/sh
# Fernseher des Dart Managers (angelegt von deploy/kiosk-pi.sh, dartscorer)
xset s off; xset s noblank; xset -dpms
# Ohne Fenstermanager: Fenstergröße = Bildschirmgröße
SIZE=\$(xrandr 2>/dev/null | awk '/\*/ {print \$1; exit}' | tr x ,)
exec "$LAUNCHER" \${SIZE:+--window-size=\$SIZE} --window-position=0,0
XEOF
  touch "$PROFILE_FILE"
  {
    echo "$PROFILE_BEGIN"
    echo "# Nur am Bildschirm (tty1), nicht bei SSH: Grafik und Browser starten"
    echo 'if [ -z "$DISPLAY" ] && [ "$(tty)" = "/dev/tty1" ]; then startx >/dev/null 2>&1; fi  # dartscorer-tv'
    echo "$PROFILE_END"
  } >> "$PROFILE_FILE"
  # Automatische Anmeldung auf der Konsole (B2)
  if command -v raspi-config >/dev/null 2>&1; then sudo raspi-config nonint do_boot_behaviour B2 || true
  else echo "BITTE VON HAND (Mini-PC ohne Desktop): automatische Anmeldung auf der Konsole einrichten, oder besser Ubuntu mit Desktop verwenden."; fi
  echo "Eingerichtet: Nach dem Einschalten meldet sich der Pi an und öffnet den Browser im Vollbild."
else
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
else
  desktop_autologin   # Mini-PC: Anmeldemanager direkt einstellen
fi
fi

echo
echo "=================================================================="
echo " Fertig. Nach dem nächsten Neustart öffnet der Rechner automatisch:"
echo "   $URL"
echo
if [[ $DESKTOP -eq 1 ]]; then echo " Jetzt testen ohne Neustart:   $LAUNCHER &"; else echo " Jetzt testen:                 sudo reboot"; fi
echo " Neu starten:                  sudo reboot"
echo " Vollbild beenden (Tastatur):  Alt+F4"
echo " Autostart entfernen:          ./deploy/kiosk-pi.sh --remove"
if [[ $OTHER -gt 0 ]]; then
  echo
  echo " ACHTUNG: Es gibt noch $OTHER andere(n) Autostart(s) mit Browser (siehe oben, „Vorhandene Autostarts prüfen“)."
  echo " Sonst öffnen sich am Fernseher zwei Fenster. Abschalten (mit Sicherung):  ./deploy/kiosk-pi.sh --disable-other"
fi
echo "=================================================================="
