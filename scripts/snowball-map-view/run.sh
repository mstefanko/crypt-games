#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo 'Usage: bash scripts/snowball-map-view/run.sh /absolute/evidence-dir [Playwright arguments]' >&2
  exit 2
fi
mkdir -p "$1"
evidence=$(cd "$1" && pwd -P)
shift

export TMPDIR="$HOME/Developer/scratch"
mkdir -p "$TMPDIR"
root=$(cd "$(dirname "$0")/../.." && pwd -P)
work=$(mktemp -d "$TMPDIR/mst-207.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/repo"
GITHUB_SHA=$(git --no-optional-locks -C "$root" rev-parse HEAD)
git --no-optional-locks -C "$root" status --porcelain=v1 --untracked-files=all > "$evidence/checkout-status.txt"
if [[ -s "$evidence/checkout-status.txt" ]]; then GITHUB_SHA="$GITHUB_SHA-dirty"; fi
export GITHUB_SHA
export MAP_VIEW_EVIDENCE="$evidence"
rsync -a --exclude='/.git' --exclude='/.local-game-tests' --exclude='/dist*' \
  --exclude='/.venv*' --exclude='/apps/cryptball/art-src' --exclude='.DS_Store' \
  --exclude='.vite' --exclude='.vite-temp' "$root/" "$work/repo/"
cd "$work/repo"
{
  printf 'Runtime revision %s\n' "$GITHUB_SHA"
  node --version
  ./node_modules/.bin/playwright --version
  uname -sm
  find apps/cryptball/src apps/cryptball/sim apps/cryptball/tests packages/game-runtime/src \
    packages/game-runtime-three/src packages/game-simulation/src scripts/snowball-map-view \
    -type f -exec shasum -a 256 {} + | LC_ALL=C sort -k2
  shasum -a 256 vite.cryptball.config.ts apps/cryptball/build-identity.ts apps/cryptball/protocol.ts package-lock.json
} > "$evidence/source-manifest.txt"

./node_modules/.bin/playwright test -c scripts/snowball-map-view/playwright.config.ts "$@" 2>&1 | tee "$evidence/playwright.txt"
