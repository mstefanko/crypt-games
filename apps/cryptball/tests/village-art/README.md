# Lantern Lodge art calibration

Lantern Lodge is a standalone fixture with the existing eight Alpine rigs and Classic sprites. Use **Crossing phase** to scrub the Knight and Keeper through the west or south exit. **Footprints** displays the 7-unit simulation body radius over the fixture layout. **Winter treatment** toggles the snow, window warmth, cool fill, contact shadows and ball edge. Switch the roof between cutaway, fade and closed. The rig GLBs contain an idle clip. The fixture poses a jog on both crossing rigs and uses the existing run frames in Classic.

The walls, doorway, trim and window share a uniform 24 game units per source metre. The door halves shift outward by five units each, with five 2-unit tiles of the middle header strip filling the seam. The fixture overlay uses a conservative 36-unit opening and a jamb depth of 11.03, offset .632 along the door normal. The mesh and jog probes sample the actual triangles and skinned vertex bounds. The roof and scenery have their own display dimensions. The original tile mesh sets the fitted gable and eave profile. Timber posts cover each corner seam. In the closed view, use `?roof=closed&exterior=nw` (or `ne`, `sw`, `se`) to inspect each corner in daylight with `&light=day`. The east stair and landing are dressing.

## Generate and verify the assets

Run from the repository root with Node 24, Three from the lockfile, Python 3, cwebp and ImageMagick. The generated manifests record the converter versions, settings, resolutions, sources, licenses and output hashes.

```sh
export TMPDIR="$HOME/Developer/scratch"
export PYTHONDONTWRITEBYTECODE=1
python3 scripts/game-assets/snowball-village/convert.py \
  --source-dir "$HOME/Documents/GameAssets/Quaternius"
python3 scripts/game-assets/snowball-village/classic.py
python3 scripts/game-assets/snowball-village/audit.py
npm run test:cryptball:village-art
```

Both converters write to this fixture's `assets/` directory. For a clean rebuild, pass the same new scratch directory to both via `--output`, run the audit against it, and compare the file trees. The kit converter reconciles only paths owned by the previous manifest. The Quaternius source archive and its source-member lock stay separate. The Classic manifest pins the existing Snowball atlas and its [art credits](../../public/assets/snowball/LICENSES.txt).

Village and Fantasy mesh exports retain their glTF pivots and index order. The FBX pass applies the loader's world transform, rebases Y to the contact plane and outputs metres in Y-up. WebP textures are deduplicated by content and color space. Full uses up to 480 px per source, mobile up to 256 px, and auto selects mobile below 900 CSS px. Classic has one lossless native-resolution sheet. The presentation owns the decoded bitmaps and scene resources for each view and releases them on switches or exit.

## Stage the fixture and Yard

Run from the repository root. The game build provides the existing rigs and vista to the scratch fixture and supports a separate Yard capture.

```sh
export TMPDIR="$HOME/Developer/scratch"
repo="$PWD"
work=$(mktemp -d "$TMPDIR/village-art.XXXXXX")
mkdir -p "$work/checkout"
rsync -a --exclude=.git --exclude=node_modules --exclude=.local-game-tests --exclude=dist \
  --exclude=.venv-assets "$repo/" "$work/checkout/"
ln -s "$repo/node_modules" "$work/checkout/node_modules"
revision=$(git rev-parse --short HEAD)
cd "$work/checkout"
GITHUB_SHA="$revision-village-snapshot" ./node_modules/.bin/vite build --config vite.cryptball.config.ts \
  --outDir "$work/site/games/cryptball"
test ! -e "$work/site/games/cryptball/assets/snowball-village"
node apps/cryptball/tests/village-art/stage.mjs "$work/site"
node apps/cryptball/tests/village-art/serve.mjs "$work/site" "$work/http.jsonl"
```

Open `http://127.0.0.1:48202/village/`. The staging tool places precompressed copies of the eight original rigs under the scratch site's `village/rigs/` directory. The fixture decompresses these payloads with `DecompressionStream` and loads the shared raw GLBs when gzip streaming is unavailable or a packed response fails to load or decompress. Use `?rigs=raw` to measure that transfer path directly. The cold probe serves every response with identity HTTP encoding.

Run the probes from the scratch checkout in another shell. Set `work` and `evidence` to the staged root and evidence output paths.

```sh
export TMPDIR="$HOME/Developer/scratch"
node apps/cryptball/tests/village-art/lifecycle.mjs
node apps/cryptball/tests/village-art/capture.mjs "$work/site" "$evidence" "$work/http.jsonl"
```

The lifecycle probe checks both apertures, pose sweeps, roof and corner fit, fallback transport, and live texture allocations across five switch cycles. Its silhouette probe compares actual frame pixels with each actor omitted, masks pixels outside the browser viewport or behind fixture labels, and includes hidden and offscreen controls. The closed roof intentionally obscures interior silhouettes. The capture harness takes five cold measurements in each viewport for packed 3D, raw-GLB 3D and Classic, with a fresh Chrome context for each repetition. It measures the first full-quality frame before pixel readbacks. `VILLAGE_CAPTURE_FILTER` selects scenario names. CDP `loadingFinished` gives page-timeline transfer results. The separate server trace includes Yard worker fetches that can be missing from page CDP. In the texture probe, RGB8 contributes three bytes per texel, and drivers may pad it to four. Allocation estimates exclude render targets, driver copies and overhead. Phone profiles use desktop Chrome mobile emulation.
