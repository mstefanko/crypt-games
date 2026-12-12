#!/bin/sh
# Repack the original paintings for delivery without changing their dimensions.
set -eu
cd "$(dirname "$0")/../../apps/cryptball"
mkdir -p public/assets/diorama
for plate in hall winter roster; do
  cwebp -quiet -m 6 -q 92 -alpha_q 100 "art-src/diorama/$plate.png" -o "public/assets/diorama/$plate.webp"
done
