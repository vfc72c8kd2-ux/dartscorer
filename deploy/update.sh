#!/usr/bin/env bash
#
# Dart Manager – auf die neueste Version aktualisieren.
#   ./deploy/update.sh
# Sichert vorher die Datenbank, holt den neuesten Stand des aktuellen Branches,
# installiert Abhängigkeiten und startet den Dienst neu.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

echo "==> Sicherung vor dem Update"
sudo DB_FILE=/var/lib/dartscorer/dartscorer.db BACKUP_DIR=/var/lib/dartscorer/backups /usr/local/bin/dartscorer-backup || true

echo "==> Neueste Version holen ($(git rev-parse --abbrev-ref HEAD))"
OLD="$(git rev-parse --short HEAD)"
git pull --ff-only
NEW="$(git rev-parse --short HEAD)"

echo "==> Abhängigkeiten"
npm ci --omit=dev --no-audit --no-fund --loglevel=error

# Skripte könnten sich geändert haben
sudo install -m 755 deploy/backup.sh /usr/local/bin/dartscorer-backup

echo "==> Dienst neu starten"
sudo systemctl restart dartscorer
sleep 2
if systemctl is-active --quiet dartscorer; then
  echo "Fertig: $OLD → $NEW. Die Tablets laden die neue Version beim nächsten Seitenwechsel bzw. nach dem Neuladen."
else
  echo "Dienst läuft nicht – Protokoll:" >&2
  journalctl -u dartscorer -n 30 --no-pager >&2
  exit 1
fi
