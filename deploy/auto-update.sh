#!/usr/bin/env bash
#
# Dart Manager – beim Hochfahren automatisch auf die neueste Version aktualisieren.
#
# Läuft als Dienst „dartscorer-autoupdate“ (eingerichtet von deploy/autoupdate-setup.sh) einmal beim Start des
# Rechners, bevor der Dart Manager selbst startet:
#   1. bis zu 90 Sekunden aufs Internet warten (kein Internet → bisherige Version startet)
#   2. gibt es auf dem Zweig (normalerweise main) etwas Neues: bei GitHub nachsehen, ob die Tests bestanden sind
#      (deploy/getestet.sh); genommen wird der neueste getestete Stand, sonst bleibt die bisherige Version
#   3. Datenbank sichern, neue Version holen, Abhängigkeiten nur bei Bedarf neu installieren
#   4. Probelauf: neue Version mit einer Kopie der Datenbank auf einem Nebenport starten
#   5. startet sie nicht → zurück auf die vorherige Version (diese Version wird beim nächsten Mal übersprungen)
# Ergebnis steht in /var/lib/dartscorer/update-status.json (Verwaltung → Einstellungen → „Updates“).
# Ausschalten: Datei /var/lib/dartscorer/auto-update-aus (macht der Knopf in der Verwaltung).
# Eine fest eingestellte ältere Version (git checkout v1.0) wird nie automatisch ersetzt.
#
# Umgebungsvariablen (für Tests): APP_DIR, APP_USER, DATA_DIR, DB_FILE, AU_WAIT, AU_PORT, AU_BACKUP, AU_RUNS_URL
set -uo pipefail

main() {
  APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
  APP_USER="${APP_USER:-$(stat -c %U "$APP_DIR")}"
  DATA_DIR="${DATA_DIR:-/var/lib/dartscorer}"
  DB_FILE="${DB_FILE:-$DATA_DIR/dartscorer.db}"
  STATUS="$DATA_DIR/update-status.json"
  OFF="$DATA_DIR/auto-update-aus"
  BAD="$DATA_DIR/update-uebersprungen"
  WAIT="${AU_WAIT:-90}"
  PORT="${AU_PORT:-39123}"
  BACKUP="${AU_BACKUP:-/usr/local/bin/dartscorer-backup}"

  if [ -f "$OFF" ]; then status aus "Automatisches Update ist ausgeschaltet."; return 0; fi

  BRANCH="$(git_ rev-parse --abbrev-ref HEAD)"
  if [ "$BRANCH" = "HEAD" ]; then
    status fest "Eine ältere Version ist fest eingestellt und wird nicht automatisch ersetzt. Zurück zur neuesten: ./deploy/update.sh"
    return 0
  fi

  echo "Suche nach Updates ($BRANCH) …"
  local end=$((SECONDS + WAIT)) online=""
  while :; do
    if as_app timeout 60 git -C "$APP_DIR" fetch --quiet origin "$BRANCH"; then online=1; break; fi
    [ "$SECONDS" -ge "$end" ] && break
    sleep 5
  done
  if [ -z "$online" ]; then
    status offline "Kein Internet beim Hochfahren – die bisherige Version läuft weiter."
    return 0
  fi
  as_app timeout 60 git -C "$APP_DIR" fetch --quiet --tags origin >/dev/null 2>&1 || true

  OLD="$(git_ rev-parse HEAD)"
  NEW="$(git_ rev-parse "origin/$BRANCH")"
  if [ "$OLD" = "$NEW" ]; then status aktuell "Neueste Version."; rm -f "$BAD"; return 0; fi
  if ! git_ merge-base --is-ancestor "$OLD" "$NEW"; then
    status fehler "Der Stand auf dem Rechner weicht ab (eigene Änderungen?). Bitte einmal von Hand ./deploy/update.sh ausführen."
    return 0
  fi
  local tested
  if ! tested="$(as_app bash "$(dirname "${BASH_SOURCE[0]}")/getestet.sh" "$APP_DIR" "$OLD" "$NEW")"; then
    status fehler "Es gibt eine neue Version, aber GitHub hat nicht verraten, ob ihre Tests bestanden sind. Die bisherige Version läuft weiter, neuer Versuch beim nächsten Hochfahren."
    return 0
  fi
  if [ -z "$tested" ]; then
    status wartet "Es gibt eine neue Version ($(short "$NEW")), aber ihre Tests sind noch nicht bestanden. Die bisherige Version läuft weiter, neuer Versuch beim nächsten Hochfahren."
    return 0
  fi
  NEW="$tested"
  if [ -f "$BAD" ] && [ "$(cat "$BAD")" = "$NEW" ]; then
    status fehler "Die neue Version ($(short "$NEW")) ist beim letzten Versuch nicht gestartet, die bisherige läuft weiter. Neuer Versuch, sobald es eine neuere Version gibt."
    return 0
  fi

  echo "Update $(short "$OLD") → $(short "$NEW")"
  if [ -x "$BACKUP" ]; then DB_FILE="$DB_FILE" BACKUP_DIR="$DATA_DIR/backups" "$BACKUP" || true; fi
  if ! git_ merge --ff-only --quiet "$NEW"; then
    status fehler "Die neue Version ließ sich nicht einspielen (geänderte Dateien auf dem Rechner?). Bitte einmal von Hand ./deploy/update.sh ausführen."
    return 0
  fi
  local deps=""
  git_ diff --quiet "$OLD" "$NEW" -- package.json package-lock.json || deps=1
  if [ -n "$deps" ] && ! npm_ci; then
    rollback "Die Abhängigkeiten der neuen Version ließen sich nicht installieren."
    return 0
  fi
  if ! probe; then
    rollback "Die neue Version ($(short "$NEW")) ist im Probelauf nicht gestartet."
    return 0
  fi
  # Skripte könnten sich geändert haben (nur als root möglich)
  if [ "$(id -u)" = 0 ] && [ -f "$APP_DIR/deploy/backup.sh" ]; then install -m 755 "$APP_DIR/deploy/backup.sh" /usr/local/bin/dartscorer-backup || true; fi
  rm -f "$BAD"
  status aktualisiert "Aktualisiert von $(short "$OLD") auf $(short "$NEW")." "$OLD"
}

# Befehle als Besitzer des Programmordners (der Dienst läuft als root)
as_app() {
  if [ "$(id -un)" = "$APP_USER" ]; then GIT_TERMINAL_PROMPT=0 "$@"
  else sudo -u "$APP_USER" -H env GIT_TERMINAL_PROMPT=0 "$@"; fi
}
git_() { as_app git -C "$APP_DIR" "$@"; }
short() { git_ rev-parse --short "$1"; }
npm_ci() { as_app bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund --loglevel=error"; }

# Zurück auf die vorherige Version, diese neue Version beim nächsten Hochfahren überspringen
rollback() {
  echo "$1 Zurück auf $(short "$OLD")." >&2
  git_ reset --hard --quiet "$OLD"
  [ -n "${deps:-}" ] && npm_ci
  as_app bash -c "echo '$NEW' > '$BAD'"
  status fehler "$1 Die bisherige Version ($(short "$OLD")) läuft weiter."
}

# Probelauf: neue Version mit einer Kopie der Datenbank auf einem Nebenport starten und eine Seite abrufen
probe() {
  local dir pid ok=1 i
  dir="$(as_app mktemp -d)"
  if [ -f "$DB_FILE" ]; then
    as_app node --disable-warning=ExperimentalWarning -e \
      'const { DatabaseSync } = require("node:sqlite"); new DatabaseSync(process.argv[1]).prepare("VACUUM INTO ?").run(process.argv[2]);' \
      "$DB_FILE" "$dir/probe.db" || { as_app rm -rf "$dir"; return 1; }
  fi
  # Port muss frei sein, sonst würde ein anderes Programm antworten
  if curl -fs -o /dev/null --noproxy "*" --max-time 2 "http://127.0.0.1:$PORT/"; then
    echo "Port $PORT ist belegt, Probelauf nicht möglich." >&2; as_app rm -rf "$dir"; return 1
  fi
  # nicht über as_app (Shell-Funktion im Hintergrund = eigene Shell, kill würde den Server nicht treffen)
  local run=(env PORT="$PORT" DB_FILE="$dir/probe.db" DM_PROBELAUF=1 node --disable-warning=ExperimentalWarning "$APP_DIR/server/index.js")
  if [ "$(id -un)" = "$APP_USER" ]; then "${run[@]}" >"$dir.log" 2>&1 &
  else sudo -u "$APP_USER" -H "${run[@]}" >"$dir.log" 2>&1 & fi
  pid=$!
  for i in $(seq 1 60); do
    if curl -fs -o /dev/null --noproxy "*" --max-time 2 "http://127.0.0.1:$PORT/api/public/competitions"; then ok=0; break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  [ "$ok" = 0 ] || { echo "Probelauf gescheitert:" >&2; tail -n 20 "$dir.log" >&2; }
  as_app rm -rf "$dir"; rm -f "$dir.log"
  return "$ok"
}

# Ergebnis für die Verwaltung festhalten: status <ergebnis> <text> [vorherige Version]
status() {
  echo "$2"
  local version
  version="$(git_ describe --tags --always 2>/dev/null || true)"
  as_app node -e '
    const [file, result, message, version, from] = process.argv.slice(1);
    require("node:fs").writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), result, message, version, from: from || null }, null, 1));
  ' "$STATUS" "$1" "$2" "$version" "${3:-}" || true
}

main "$@"
exit 0
