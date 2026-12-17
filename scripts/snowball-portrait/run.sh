#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo 'Usage: bash scripts/snowball-portrait/run.sh /absolute/evidence-dir [Playwright arguments]' >&2
  exit 2
fi
mkdir -p "$1"
evidence=$(cd "$1" && pwd)
shift
export TMPDIR="$HOME/Developer/scratch"
mkdir -p "$TMPDIR"
scratch=$(cd "$TMPDIR" && pwd -P)
if [[ -n ${PORTRAIT_SOURCE:-} ]]; then
  root=$(cd "$PORTRAIT_SOURCE" && pwd -P)
  if [[ "$root" != "$scratch"/mst-203-source.* || "${root%/*}" != "$scratch" || -e "$root/.git" ]]; then
    echo 'PORTRAIT_SOURCE must be a Git-free mst-203-source.* directory directly under Developer/scratch' >&2
    exit 2
  fi
  head=$(cat "$root/.portrait-head")
  cp "$root/.portrait-status" "$evidence/checkout-status.txt"
else
  root=$(git rev-parse --show-toplevel)
  head=$(git -C "$root" rev-parse HEAD)
  git --no-optional-locks -C "$root" status --porcelain=v1 --untracked-files=all > "$evidence/checkout-status.txt"
fi
work=$(mktemp -d "$TMPDIR/mst-203.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/repo"
echo "Isolated checkout: $work/repo"
export PORTRAIT_ISOLATED=1 PORTRAIT_EVIDENCE="$evidence"
export GITHUB_SHA="$head"
if [[ -s "$evidence/checkout-status.txt" ]]; then
  export GITHUB_SHA="$head-dirty"
fi
rsync -a --exclude='/.git' --exclude='/.portrait-*' --exclude='/.local-game-tests' --exclude='/dist*' \
  --exclude='/.venv*' --exclude='/apps/cryptball/art-src' --exclude='.DS_Store' \
  --exclude='.vite' --exclude='.vite-temp' "$root/" "$work/repo/"

cd "$work/repo"
{
  printf 'Source HEAD %s\nRuntime revision %s\n' "$head" "$GITHUB_SHA"
  printf 'Node '; node --version
  printf 'Playwright '; ./node_modules/.bin/playwright --version
  uname -sm
  if command -v sw_vers >/dev/null; then sw_vers -productVersion; fi
  find apps/cryptball/src apps/cryptball/sim packages/game-runtime/src \
    packages/game-runtime-three/src packages/game-simulation/src \
    scripts/snowball-portrait -type f -exec shasum -a 256 {} + | LC_ALL=C sort -k2
  shasum -a 256 vite.cryptball.config.ts apps/cryptball/index.html package-lock.json \
    apps/cryptball/build-identity.ts apps/cryptball/protocol.ts apps/cryptball/tests/snowball-portrait*.ts
} > "$evidence/source-manifest.txt"

# Playwright uses a fresh temporary Chromium profile per worker and a new
# context per case. Vite serves only the scratch copy on localhost.
status=0
./node_modules/.bin/playwright test -c scripts/snowball-portrait/playwright.config.ts "$@" 2>&1 | tee "$evidence/playwright.txt" || status=$?
if [[ ${PORTRAIT_VERIFY:-0} == 1 && $status == 0 ]]; then
  status=0
  { npm run typecheck && npm run test:cryptball; } 2>&1 | tee "$evidence/unit-and-types.txt" || status=$?
fi
exit "$status"
