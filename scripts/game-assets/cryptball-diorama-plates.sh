#!/bin/sh
# Pack the original paintings into court-specific runtime textures.
set -eu
cd "$(dirname "$0")/../../apps/cryptball"
mkdir -p public/assets/diorama
for plate in hall roster; do
  cwebp -quiet -m 6 -q 92 -alpha_q 100 "art-src/diorama/$plate.png" -o "public/assets/diorama/$plate.webp"
done
# Two texels per art unit at the highest court resolution.
cwebp -quiet -m 6 -q 94 -resize 1344 448 art-src/diorama/alpenglow.png -o public/assets/diorama/alpenglow.webp
