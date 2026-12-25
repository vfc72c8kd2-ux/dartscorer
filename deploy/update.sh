#!/usr/bin/env bash
#
# Dart Manager – auf die neueste Version aktualisieren.
#   ./deploy/update.sh
#   ./deploy/update.sh --ungetestet   # Notfall: neuesten Stand nehmen, auch ohne bestandene Tests
# Sichert vorher die Datenbank, holt den neuesten Stand des aktuellen Branches, dessen Tests auf GitHub
# bestanden sind (deploy/getestet.sh), installiert Abhängigkeiten und startet den Dienst neu.
set -euo pipefail

UNTESTED=""
case "${1:-}" in
  "") ;;
  --ungetestet) UNTESTED=1 ;;
  *) echo "Unbekannte Option: $1" >&2; exit 1 ;;
esac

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
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
echo "==> Neueste Version holen ($BRANCH)"
git fetch --quiet --tags origin
TARGET="$(git rev-parse "origin/$BRANCH")"
if [ -z "$UNTESTED" ] && [ "$TARGET" != "$(git rev-parse HEAD)" ] && git merge-base --is-ancestor HEAD "$TARGET"; then
  if ! TESTED="$(bash deploy/getestet.sh "$APP_DIR" "$(git rev-parse HEAD)" "$TARGET")"; then
    echo "GitHub hat nicht verraten, ob die Tests der neuen Version bestanden sind. Bitte später noch einmal versuchen." >&2
    exit 1
  fi
  if [ -z "$TESTED" ]; then
    echo "Die Tests der neuen Version ($(git rev-parse --short "$TARGET")) sind noch nicht bestanden, die bisherige bleibt."
    TESTED="$(git rev-parse HEAD)"
  fi
  TARGET="$TESTED"
fi
git merge --ff-only "$TARGET"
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
