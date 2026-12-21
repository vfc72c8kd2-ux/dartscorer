#!/usr/bin/env bash
#
# Dart Manager – automatisches Update beim Hochfahren einrichten (einmalig, wird auch von install-pi.sh
# und update.sh aufgerufen; kann gefahrlos mehrfach laufen).
#   sudo ./deploy/autoupdate-setup.sh
# Danach schaut der Rechner bei jedem Hochfahren nach einer neuen Version (siehe deploy/auto-update.sh).
# Ein- und ausschalten in der Verwaltung unter Einstellungen → „Updates“.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen:  sudo $0" >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="$(stat -c %U "$APP_DIR")"
chmod 755 "$APP_DIR/deploy/auto-update.sh"

cat > /etc/systemd/system/dartscorer-autoupdate.service <<EOF
[Unit]
Description=Dart Manager – beim Hochfahren nach einer neuen Version schauen
Wants=network-online.target
After=network-online.target
Before=dartscorer.service

[Service]
Type=oneshot
Environment=APP_USER=$APP_USER
ExecStart=/bin/bash $APP_DIR/deploy/auto-update.sh
TimeoutStartSec=20min

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable dartscorer-autoupdate.service >/dev/null 2>&1
echo "Automatisches Update beim Hochfahren ist eingerichtet."
