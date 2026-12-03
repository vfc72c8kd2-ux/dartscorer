#!/usr/bin/env bash
#
# Dart Manager – Installation auf einem Raspberry Pi (Raspberry Pi OS) oder einem Mini-PC mit Debian/Ubuntu
# (braucht nur apt und systemd; 32 und 64 Bit)
#
# Aufruf (im geklonten Repository):
#   sudo ./deploy/install-pi.sh                 # Standard: Port 80
#   sudo ./deploy/install-pi.sh --port 3000     # anderer Port
#   sudo ./deploy/install-pi.sh --hostname dartpi   # Pi zusätzlich als http://dartpi.local erreichbar
#
# Was passiert:
#   1. Systempakete (git, curl, sqlite3) und Node.js 22 installieren
#   2. Abhängigkeiten der Software installieren
#   3. Datenordner /var/lib/dartscorer anlegen (Datenbank + Sicherungen)
#   4. Autostart-Dienst "dartscorer" einrichten (startet nach Neustart/Stromausfall von selbst)
#   5. Stündliche Sicherung einrichten (nur bei Änderungen; zusätzlich auf USB-Stick, falls eingesteckt)
#   6. Automatisches Update beim Hochfahren einrichten (abschaltbar in der Verwaltung)
#
# Das Skript kann gefahrlos mehrfach ausgeführt werden.

set -euo pipefail

PORT=80
NEW_HOSTNAME=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --hostname) NEW_HOSTNAME="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen:  sudo $0 $*" >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-$(stat -c %U "$APP_DIR")}"
DATA_DIR=/var/lib/dartscorer
SERVICE=/etc/systemd/system/dartscorer.service

step() { echo; echo "==> $*"; }

if [[ ! -f "$APP_DIR/package.json" || ! -f "$APP_DIR/server/index.js" ]]; then
  echo "Skript muss im Ordner deploy/ des Dartscorer-Repositorys liegen." >&2
  exit 1
fi
if [[ "$APP_USER" == "root" ]]; then
  echo "Hinweis: Die Software läuft als root. Besser als normaler Benutzer klonen und mit sudo starten." >&2
fi

# ---------------------------------------------------------------------------
step "Systempakete installieren"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates sqlite3 >/dev/null

# ---------------------------------------------------------------------------
step "Node.js prüfen"
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local v major minor
  v="$(node -v | sed 's/^v//')"
  major="${v%%.*}"; minor="$(echo "$v" | cut -d. -f2)"
  (( major > 22 || (major == 22 && minor >= 5) ))
}
if node_ok; then
  echo "Node.js $(node -v) ist vorhanden."
else
  echo "Installiere Node.js 22 (NodeSource) …"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
  node_ok || { echo "Node.js 22.5 oder neuer konnte nicht installiert werden." >&2; exit 1; }
  echo "Node.js $(node -v) installiert."
fi
NODE_BIN="$(command -v node)"

# ---------------------------------------------------------------------------
step "Abhängigkeiten installieren"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund --loglevel=error"

# ---------------------------------------------------------------------------
step "Datenordner $DATA_DIR einrichten"
mkdir -p "$DATA_DIR/backups"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
# Bestehende Datenbank aus dem Repository-Ordner übernehmen (z. B. nach manuellem Testlauf)
if [[ -f "$APP_DIR/data/dartscorer.db" && ! -f "$DATA_DIR/dartscorer.db" ]]; then
  echo "Übernehme vorhandene Datenbank aus $APP_DIR/data/"
  sqlite3 "$APP_DIR/data/dartscorer.db" ".backup '$DATA_DIR/dartscorer.db'"
  chown "$APP_USER:$APP_USER" "$DATA_DIR/dartscorer.db"
fi

# ---------------------------------------------------------------------------
step "Autostart-Dienst einrichten"
cat > "$SERVICE" <<EOF
[Unit]
Description=Dart Manager (Turniere, Scorer, Live)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=DB_FILE=$DATA_DIR/dartscorer.db
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning server/index.js
Restart=always
RestartSec=3
# Erlaubt Port 80 ohne root-Rechte
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

# ---------------------------------------------------------------------------
step "Sicherung einrichten (stündlich, nur bei Änderungen)"
install -m 755 "$APP_DIR/deploy/backup.sh" /usr/local/bin/dartscorer-backup
cat > /etc/systemd/system/dartscorer-backup.service <<EOF
[Unit]
Description=Dart Manager – Datenbank sichern

[Service]
Type=oneshot
Environment=DB_FILE=$DATA_DIR/dartscorer.db
Environment=BACKUP_DIR=$DATA_DIR/backups
ExecStart=/usr/local/bin/dartscorer-backup
EOF
cat > /etc/systemd/system/dartscorer-backup.timer <<'EOF'
[Unit]
Description=Dart Manager – stündliche Sicherung

[Timer]
OnBootSec=10min
OnUnitActiveSec=1h
Persistent=true

[Install]
WantedBy=timers.target
EOF

# ---------------------------------------------------------------------------
step "Automatisches Update beim Hochfahren einrichten"
bash "$APP_DIR/deploy/autoupdate-setup.sh"

# ---------------------------------------------------------------------------
if [[ -n "$NEW_HOSTNAME" ]]; then
  step "Hostname auf '$NEW_HOSTNAME' setzen"
  hostnamectl set-hostname "$NEW_HOSTNAME"
  sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$NEW_HOSTNAME/" /etc/hosts
  grep -q "^127\.0\.1\.1" /etc/hosts || echo -e "127.0.1.1\t$NEW_HOSTNAME" >> /etc/hosts
  apt-get install -y -qq avahi-daemon >/dev/null
  systemctl restart avahi-daemon || true
fi

# ---------------------------------------------------------------------------
step "Dienste starten"
systemctl daemon-reload
systemctl enable --now dartscorer.service >/dev/null
systemctl enable --now dartscorer-backup.timer >/dev/null
systemctl restart dartscorer.service
sleep 2

if ! systemctl is-active --quiet dartscorer.service; then
  echo "Der Dienst ist nicht gestartet. Letzte Meldungen:" >&2
  journalctl -u dartscorer -n 30 --no-pager >&2
  exit 1
fi

SUFFIX=""; [[ "$PORT" != "80" ]] && SUFFIX=":$PORT"
IPS="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' || true)"
echo
echo "=================================================================="
echo " Dart Manager läuft."
echo
for ip in $IPS; do
  echo "   Verwaltung:  http://$ip$SUFFIX/"
  echo "   Scorer:      http://$ip$SUFFIX/scorer   (auf den Tablets öffnen)"
  echo "   Live:        http://$ip$SUFFIX/live"
  echo
done
if [[ -n "$NEW_HOSTNAME" ]]; then
  echo "   Alternativ:  http://$NEW_HOSTNAME.local$SUFFIX/  (iPad/PC; manche Android-Geräte nur per IP)"
  echo
fi
echo " Erster Aufruf der Verwaltung: Admin-Konto anlegen."
echo " Tipp: Im Router dem Pi eine feste IP zuweisen (DHCP-Reservierung)."
echo
echo " Daten:        $DATA_DIR/dartscorer.db"
echo " Sicherungen:  $DATA_DIR/backups  (+ USB-Stick, falls eingesteckt)"
echo " Status:       systemctl status dartscorer"
echo " Protokoll:    journalctl -u dartscorer -f"
echo " Update:       automatisch beim Hochfahren, sofort: ./deploy/update.sh"
echo " Sicherung jetzt: sudo dartscorer-backup"
echo "=================================================================="
