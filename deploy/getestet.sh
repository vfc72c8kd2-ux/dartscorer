#!/usr/bin/env bash
#
# Dart Manager – neuesten Stand suchen, dessen Tests auf GitHub bestanden sind.
#   getestet.sh <Programmordner> <jetziger Stand> <neuester Stand>
# Wird von auto-update.sh (beim Hochfahren) und update.sh (von Hand) benutzt.
#
# Fragt GitHub nach den letzten Läufen von .github/workflows/tests.yml. Das geht ohne Anmeldung, solange das
# Repository öffentlich ist. Ein Stand gilt als getestet, wenn für genau diesen Stand ein ganzer Lauf grün ist
# (egal auf welchem Zweig) und keiner rot. Laufende Tests zählen noch nicht.
#
# Ausgabe: der Stand (leer = noch keiner getestet). Fehlercode, wenn GitHub nicht gefragt werden konnte.
# Umgebungsvariable (für Tests): AU_RUNS_URL
set -euo pipefail

APP_DIR="$1"; OLD="$2"; NEW="$3"

if [ -z "${AU_RUNS_URL:-}" ]; then
  REPO="$(git -C "$APP_DIR" remote get-url origin | sed -nE 's#^.*github\.com[:/]+([^/]+/[^/]+)$#\1#p' | sed -E 's#\.git$##')"
  [ -n "$REPO" ] || { echo "origin ist kein GitHub-Repository." >&2; exit 1; }
  # nur „push“: Läufe fremder Pull Requests zählen nicht
  AU_RUNS_URL="https://api.github.com/repos/$REPO/actions/workflows/tests.yml/runs?event=push&per_page=50"
fi

RUNS="$(curl -fsSL --compressed --max-time 30 --retry 2 "$AU_RUNS_URL")"
# Nur Stände, die auf dem jetzigen aufbauen, neueste zuerst
COMMITS="$(git -C "$APP_DIR" rev-list --topo-order --ancestry-path "$OLD..$NEW")"

printf '%s' "$RUNS" | node -e '
  const runs = JSON.parse(require("node:fs").readFileSync(0, "utf8")).workflow_runs;
  if (!Array.isArray(runs)) throw new Error("Unerwartete Antwort von GitHub");
  const results = (sha) => runs.filter((r) => r.head_sha === sha).map((r) => r.conclusion);
  const ok = process.argv[1].split("\n").find((sha) => {
    const all = results(sha);
    return all.includes("success") && !all.includes("failure") && !all.includes("timed_out");
  });
  console.log(ok || "");
' "$COMMITS"
