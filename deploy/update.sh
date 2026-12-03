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

OLD="$(git rev-parse --short HEAD)"
# Nach einem Zurückgehen auf eine ältere Version (git checkout v1.0) steht kein Zweig aktiv → zurück auf main
if [ "$(git rev-parse --abbrev-ref HEAD)" = "HEAD" ]; then
  echo "==> Ältere Version war aktiv, wechsle zurück auf main"
  git checkout main
fi
echo "==> Neueste Version holen ($(git rev-parse --abbrev-ref HEAD))"
git pull --ff-only --tags
NEW="$(git rev-parse --short HEAD)"

echo "==> Abhängigkeiten"
npm ci --omit=dev --no-audit --no-fund --loglevel=error

# Skripte könnten sich geändert haben
sudo install -m 755 deploy/backup.sh /usr/local/bin/dartscorer-backup
# Automatisches Update beim Hochfahren (einrichten bzw. auf dem neuesten Stand halten)
sudo bash deploy/autoupdate-setup.sh

echo "==> Dienst neu starten"
sudo systemctl restart dartscorer
sleep 2
if systemctl is-active --quiet dartscorer; then
  VERSION="$(git describe --tags --always 2>/dev/null || echo "$NEW")"
  echo "Fertig: $OLD → $NEW (Version $VERSION). Die Tablets laden die neue Version beim nächsten Seitenwechsel bzw. nach dem Neuladen."
else
  echo "Dienst läuft nicht – Protokoll:" >&2
  journalctl -u dartscorer -n 30 --no-pager >&2
  exit 1
fi
