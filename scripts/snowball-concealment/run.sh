#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $1 != /* ]]; then
  echo 'Usage: bash scripts/snowball-concealment/run.sh /absolute/evidence-directory [Playwright arguments]' >&2
  exit 2
fi

export TMPDIR="$HOME/Developer/scratch"
mkdir -p "$TMPDIR" "$1"
scratch=$(cd "$TMPDIR" && pwd -P)
evidence=$(cd "$1" && pwd -P)
shift
root=$(cd "$(dirname "$0")/../.." && pwd -P)
work=$(mktemp -d "$scratch/mst-209-presentation.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/repo"
revision=$(git --no-optional-locks -C "$root" rev-parse --verify HEAD)
git --no-optional-locks -C "$root" status --porcelain=v1 --untracked-files=all > "$evidence/checkout-status.txt"
export GITHUB_SHA="${revision}-mst-209-local"
export CRYPTBALL_BASE_PATH=/games/cryptball/
export VITE_CRYPTBALL_SERVER=ws://127.0.0.1:48250
export SNOWBALL_CONCEALMENT_EVIDENCE="$evidence"
rsync -a --exclude='/.git' --exclude='/.local-game-tests' --exclude='/dist*' --exclude='/.venv*' \
  --exclude='/apps/cryptball/art-src' --exclude='.DS_Store' --exclude='.vite' --exclude='.vite-temp' "$root/" "$work/repo/"
cd "$work/repo"
{
  printf 'Revision %s\n' "$GITHUB_SHA"
  node -p 'JSON.stringify({ node: process.version, os: process.platform, arch: process.arch, v8: process.versions.v8 })'
  ./node_modules/.bin/playwright --version
  printf 'Loopback endpoints %s %s\n' 'http://127.0.0.1:48249/games/cryptball/' "$VITE_CRYPTBALL_SERVER"
  printf 'cd %q\n' "$root"
  printf '%q ' bash scripts/snowball-concealment/run.sh "$evidence" "$@"
  printf '\n'
} > "$evidence/replay.txt"
find apps/cryptball/src apps/cryptball/sim apps/cryptball/public/assets/snowball-village \
  apps/cryptball-server/src packages scripts/snowball-concealment -type f -print0 |
  sort -z | xargs -0 shasum -a 256 > "$evidence/source-sha256.txt"
shasum -a 256 apps/cryptball/tests/snowball-concealment*.ts apps/cryptball/{protocol,build-identity}.ts vite.cryptball.config.ts >> "$evidence/source-sha256.txt"
./node_modules/.bin/playwright test -c scripts/snowball-concealment/playwright.config.ts "$@"
