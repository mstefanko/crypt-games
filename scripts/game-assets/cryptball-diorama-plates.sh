#!/bin/sh
# Run from the repository root. ImageMagick packs the portrait cells, cwebp
# encodes the court paintings. Keep the original alpha at every resolution.
set -eu
cd "$(dirname "$0")/../../apps/cryptball"
src=art-src/diorama
out=public/assets/diorama
mkdir -p "$out"
pack() {
  name="$1"
  quality="$2"
  shift 2
  cwebp -quiet -m 6 -q "$quality" -alpha_q 100 "$@" "$src/$name.png" -o "$out/$name.webp"
}

pack alpenglow 94 -resize 1344 448
pack vault 92 -resize 1440 960
pack ice 92 -resize 1152 768
pack slate 92 -resize 1152 768
pack wood 92 -resize 1152 768
pack turf 92 -resize 1152 768
pack snow 92 -resize 1344 896
pack grove 92 -exact -resize 768 512
pack lodge 92 -exact -resize 576 384
pack gallery 92 -exact -crop 0 144 2172 432 -resize 768 152

# Pack the two rows in SNOWBALL_SKINS order, trimming the narrow gutters.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
i=0
for rect in 441x440+0+0 440x440+445+0 440x440+889+0 440x440+1334+0 \
            441x440+0+447 440x440+445+447 440x440+889+447 440x440+1334+447; do
  magick "$src/portraits.png" -crop "$rect" +repage -resize 241x242 -background none \
    -gravity center -extent 256x256 "$tmp/$i.png"
  i=$((i+1))
done
magick montage "$tmp"/[0-7].png -tile 4x2 -geometry +0+0 -background none "$tmp/sheet.png"
cwebp -quiet -m 6 -q 92 -alpha_q 100 "$tmp/sheet.png" -o "$out/portraits.webp"
