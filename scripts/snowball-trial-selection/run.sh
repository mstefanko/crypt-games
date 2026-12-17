#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $1 != /* ]]; then
  echo 'Usage: bash scripts/snowball-trial-selection/run.sh /absolute/evidence-dir [Playwright arguments]' >&2
  exit 2
fi

export TMPDIR="$HOME/Developer/scratch"
mkdir -p "$TMPDIR" "$1"
scratch=$(cd "$TMPDIR" && pwd -P)
evidence=$(cd "$1" && pwd -P)
shift
root=$(cd "$(dirname "$0")/../.." && pwd -P)
git_root=$(git --no-optional-locks -C "$root" rev-parse --show-toplevel)
[[ "$git_root" == "$root" ]] || { echo "Expected the repository root at $root" >&2; exit 1; }
revision=$(git --no-optional-locks -C "$root" rev-parse --verify HEAD)
git --no-optional-locks -C "$root" status --porcelain=v1 --untracked-files=all > "$evidence/checkout-status.txt"
export GITHUB_SHA="$revision"
if [[ -s "$evidence/checkout-status.txt" ]]; then
  export GITHUB_SHA="${revision}-dirty"
fi

export SNOWBALL_TRIAL_SELECTION_PORT="${SNOWBALL_TRIAL_SELECTION_PORT:-48218}"
if [[ ! $SNOWBALL_TRIAL_SELECTION_PORT =~ ^[1-9][0-9]{3,4}$ ]] ||
   (( SNOWBALL_TRIAL_SELECTION_PORT >= 65535 )); then
  echo "Choose a valid selection port with room for the next port" >&2
  exit 2
fi
export VITE_CRYPTBALL_SERVER="ws://127.0.0.1:$(( SNOWBALL_TRIAL_SELECTION_PORT + 1 ))"
export CRYPTBALL_BASE_PATH=/games/cryptball/
export SNOWBALL_TRIAL_SELECTION_EVIDENCE="$evidence"
playwright=(./node_modules/.bin/playwright test -c scripts/snowball-trial-selection/playwright.config.ts "$@")
{
  printf 'cd %q\n' "$root"
  printf '%q ' env "SNOWBALL_TRIAL_SELECTION_PORT=$SNOWBALL_TRIAL_SELECTION_PORT" bash scripts/snowball-trial-selection/run.sh "$evidence" "$@"
  printf '\n'
} > "$evidence/replay.sh"

work=$(mktemp -d "$scratch/mst-208-selection.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/repo"

rsync -a --exclude='/.git' --exclude='/.local-game-tests' --exclude='/dist*' \
  --exclude='/.venv*' --exclude='/apps/cryptball/art-src' --exclude='.DS_Store' \
  --exclude='.vite' --exclude='.vite-temp' --exclude='/scripts/snowball-trial-selection/results' "$root/" "$work/repo/"
cd "$work/repo"
{
  printf 'Git base %s\n' "$revision"
  printf 'Runtime revision %s\n' "$GITHUB_SHA"
  node -p 'JSON.stringify({ node: process.version, os: process.platform, arch: process.arch, v8: process.versions.v8 })'
  uname -sr
  npm --version
  ./node_modules/.bin/playwright --version
  printf 'Browser endpoint http://127.0.0.1:%s%s\n' "$SNOWBALL_TRIAL_SELECTION_PORT" "$CRYPTBALL_BASE_PATH"
  printf 'Server endpoint %s\n' "$VITE_CRYPTBALL_SERVER"
  printf 'Command '
  printf '%q ' "${playwright[@]}"
  printf '\n'
} > "$evidence/source-manifest.txt"
npm ls --all --json > "$evidence/installed-packages.json"
{
  find apps/cryptball/src apps/cryptball/sim apps/cryptball/public/assets/snowball-village \
    apps/cryptball-server/src packages scripts/snowball-trial-selection \
    -type f -not -path '*/node_modules/*' -exec shasum -a 256 {} +
  shasum -a 256 vite.cryptball.config.ts apps/cryptball/{index.html,styles.css,build-identity.ts,protocol.ts} \
    apps/cryptball/tests/snowball-trial-selection*.ts package.json package-lock.json
} | LC_ALL=C sort -k2 > "$evidence/source.sha256"

"${playwright[@]}" 2>&1 | tee "$evidence/playwright.txt"
