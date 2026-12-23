#!/bin/sh
# Records the 0.9-dev-changes-*.json and 0.9-dev-context-pack*.md fixtures with a real exporter. See README.md.
# Usage: sh fixtures/record-0.9-dev.sh <etat-major executable> [workspace to keep]
# It copies proven-workspace/ into a new Git repository with fixed dates, so the commit ids are the same every time.
set -eu
exe=$1
here=$(cd "$(dirname "$0")" && pwd)
root=${2:-$(mktemp -d)}
ws=$root/ws
out=$here/exports
mkdir -p "$ws"
cp -R "$here/proven-workspace/." "$ws"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.org GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.org
commit() {
  git -C "$ws" add "$2"
  GIT_AUTHOR_DATE="$1T10:00:00Z" GIT_COMMITTER_DATE="$1T10:00:00Z" git -C "$ws" commit -q -m "$3"
}
edit() { sed -i "$2" "$ws/$1"; }

# No repository: every reviewed record reads `unverified` with reason `no-repository`.
"$exe" export discover --json --workspace="$ws" --project=harbor > "$out/0.9-dev-changes-no-history.json"

git -C "$ws" init -q -b main
# Decision 0004 stays out of every commit, so it reads `not-committed`.
mv "$ws/decisions/0004-map-view.md" "$root/held.md"
# A person accepted the feature. Only this recording has that.
edit features/harbor/0001-silent-sensor-flag.md 's/^priority: 1$/priority: 1\naccepted_by: maintainer\naccepted_on: 2026-12-02/'
commit 2026-12-03 . "record reviews"
mv "$root/held.md" "$ws/decisions/0004-map-view.md"
# Edits after the review: research and feature committed, task and decision 0002 only in the working copy.
edit research/0001-sensor-dashboards.md 's/^    text: Teams look first for sensors that stopped reporting\.$/    text: Teams look first for sensors with a low battery./'
commit 2026-12-04 research "edit a reviewed finding"
edit features/harbor/0001-silent-sensor-flag.md 's/without a reading for 24 hours/without a reading for 48 hours/'
commit 2026-12-05 features "edit an accepted feature"
edit tasks/harbor/0001-store-readings.md 's/^title: .*/title: Store each reading with its sensor id and unit/'
edit decisions/0002-text-message-alerts.md 's/^decided_on: \(.*\)$/decided_on: \1\nchosen: Send no text messages./'

"$exe" export discover --json --workspace="$ws" --project=harbor > "$out/0.9-dev-changes-discover.json"
"$exe" export planning --json --workspace="$ws" --project=harbor > "$out/0.9-dev-changes-planning.json"
"$exe" task context task:harbor/0001 --workspace="$ws" > "$out/0.9-dev-context-pack.md"
[ -n "${2:-}" ] || rm -rf "$root"
