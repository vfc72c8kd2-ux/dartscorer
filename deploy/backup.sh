#!/usr/bin/env bash
#
# Dart Manager – Datenbank sichern.
#   - konsistente Kopie per SQLite-Backup (auch während des Spielbetriebs)
#   - nur wenn sich seit der letzten Sicherung etwas geändert hat
#   - die neuesten 60 Sicherungen bleiben erhalten
#   - zusätzlich Kopie auf jeden eingesteckten, beschreibbaren USB-Stick (Ordner dartscorer-backups)
#
# Umgebungsvariablen: DB_FILE, BACKUP_DIR, KEEP
set -euo pipefail

DB_FILE="${DB_FILE:-/var/lib/dartscorer/dartscorer.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/lib/dartscorer/backups}"
KEEP="${KEEP:-60}"

if [[ ! -f "$DB_FILE" ]]; then
  echo "Keine Datenbank unter $DB_FILE – nichts zu sichern."
  exit 0
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
TMP="$(mktemp "$BACKUP_DIR/.tmp.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

sqlite3 "$DB_FILE" ".timeout 5000" ".backup '$TMP'"

# Inhalt vergleichen (ohne Sitzungen, die sich bei jedem Login ändern)
fingerprint() { sqlite3 "$1" ".dump" | grep -v -E "^INSERT INTO (\"?sessions\"?)" | sha256sum | cut -d' ' -f1; }
NEW_SUM="$(fingerprint "$TMP")"
LAST="$(ls -1t "$BACKUP_DIR"/dartscorer-*.db 2>/dev/null | head -n1 || true)"
if [[ -n "$LAST" && "$(fingerprint "$LAST")" == "$NEW_SUM" ]]; then
  echo "Keine Änderungen seit $(basename "$LAST") – keine neue Sicherung."
  exit 0
fi

TARGET="$BACKUP_DIR/dartscorer-$STAMP.db"
mv "$TMP" "$TARGET"
chmod 640 "$TARGET"
echo "Gesichert: $TARGET"

# Alte Sicherungen aufräumen
ls -1t "$BACKUP_DIR"/dartscorer-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

# USB-Sticks (automatisch eingehängt unter /media/<benutzer>/<stick> oder /media/<stick>, /mnt/<stick>)
shopt -s nullglob
for mnt in /media/*/* /media/* /mnt/*; do
  [[ -d "$mnt" ]] || continue
  mountpoint -q "$mnt" || continue
  dest="$mnt/dartscorer-backups"
  if mkdir -p "$dest" 2>/dev/null && cp "$TARGET" "$dest/" 2>/dev/null; then
    ls -1t "$dest"/dartscorer-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
    sync
    echo "Kopie auf USB: $dest/$(basename "$TARGET")"
  fi
done
