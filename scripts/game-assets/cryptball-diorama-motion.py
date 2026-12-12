#!/usr/bin/env python3
"""Draw the Crypt Games diorama effects atlas with integer pixels and stdlib PNG.

Run from any directory with:
    python3 scripts/game-assets/cryptball-diorama-motion.py

Rows are six-frame animations. Pivots use top-left pixel coordinates. The
diorama uses the PNG at runtime and selects frames using the JSON manifest.
"""
import json
import struct
import zlib
from pathlib import Path


CELL = 24
FRAMES = 6
CLIPS = {
    "charge": {"frameTicks": 3, "pivot": [12, 12], "size": 23},
    "release": {"frameTicks": 1, "pivot": [12, 12], "size": 29},
    "breath": {"frameTicks": 4, "pivot": [5, 15], "size": 17},
    "fire": {"frameTicks": 3, "pivot": [12, 17], "size": 23},
}
WIDTH, HEIGHT = CELL * FRAMES, CELL * len(CLIPS)
pixels = bytearray(4 * WIDTH * HEIGHT)


def pixel(frame, row, x, y, color):
    if 0 <= x < CELL and 0 <= y < CELL:
        offset = ((row * CELL + y) * WIDTH + frame * CELL + x) * 4
        pixels[offset:offset + 4] = bytes(color)


def lozenge(frame, row, x, y, width, height, color):
    for dy in range(-height, height + 1):
        for dx in range(-width, width + 1):
            if abs(dx) * height + abs(dy) * width <= width * height:
                pixel(frame, row, x + dx, y + dy, color)


def spark(frame, row, x, y, w, h, core, edge):
    lozenge(frame, row, x, y, w, h, edge)
    lozenge(frame, row, x, y, max(1, w - 1), max(1, h - 2), core)
    pixel(frame, row, x, y, (255, 254, 227, core[3]))


for f in range(FRAMES):
    # Orbiting gilt pinpoints around a sharply outlined charge star.
    gold = (255, 213, 102, 245)
    gold_edge = (169, 83, 55, 236)
    spark(f, 0, 12, 12, 4 + f % 3, 6 + (f + 1) % 3, gold, gold_edge)
    for k, (x, y) in enumerate(((5, 14), (6, 7), (13, 4), (18, 8), (19, 15), (12, 20))):
        if (f + k) % 3 != 0:
            spark(f, 0, x, y, 1, 1 + (f + k) % 2, gold, gold_edge)

    # Electric ice shards expand and disappear after the confirmed release.
    ice = (226, 252, 255, 255 - f * 36)
    ultramarine = (94, 192, 243, 237 - f * 31)
    if f < 4:
        spark(f, 1, 12, 12, 6 - f, 8 - f, ice, ultramarine)
    for sx, sy, bias in ((-1, -1, 1), (1, -1, 0), (-1, 1, 0), (1, 1, 2)):
        x, y = 12 + sx * (4 + f + bias), 12 + sy * (3 + f)
        spark(f, 1, x, y, 1 if f > 2 else 2, 1 + (f < 3), ice, ultramarine)

    # Breath emerges from the portrait-aligned socket and dissolves into curls.
    for i, (x, y) in enumerate(((3, 15), (7, 13), (10, 11), (13, 12))):
        x += f + (f * i) // 2
        y -= f // 2 + (i > 1)
        lozenge(f, 2, x, y, 2 + (f + i) % 2, 1 + (i % 2),
                (204 + i * 9, 238 + i * 3, 253, max(0, 177 - f * 26 - i * 8)))
        pixel(f, 2, x, y - 1, (245, 252, 255, max(0, 193 - f * 31)))

    # Fire Return gets an unmistakable orange silhouette and cream-hot core.
    for j in range(6):
        x = 6 + j * 2 + ((f + j) % 3 - 1)
        y = 15 - (f + j * 2) % 6
        spark(f, 3, x, y, 3, 4 + (f + j * 3) % 5, (251, 133 + j * 12, 61, 207),
              (169, 57, 61, 214))
    lozenge(f, 3, 12, 17, 5, 3, (255, 201, 97, 240))
    lozenge(f, 3, 12, 17, 3, 2, (255, 244, 188, 255))


def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


out = Path(__file__).resolve().parents[2] / "apps/cryptball/public/assets/diorama"
out.mkdir(parents=True, exist_ok=True)
raster = b"".join(b"\0" + pixels[y * WIDTH * 4:(y + 1) * WIDTH * 4] for y in range(HEIGHT))
(out / "motion.png").write_bytes(
    b"\x89PNG\r\n\x1a\n"
    + chunk(b"IHDR", struct.pack(">IIBBBBB", WIDTH, HEIGHT, 8, 6, 0, 0, 0))
    + chunk(b"IDAT", zlib.compress(raster, 9))
    + chunk(b"IEND", b"")
)
manifest = {
    "texture": "motion.png", "width": WIDTH, "height": HEIGHT, "cell": CELL,
    "clips": {name: {"row": row, "frames": FRAMES, **clip} for row, (name, clip) in enumerate(CLIPS.items())},
}
(out / "motion.json").write_text(json.dumps(manifest, indent=2) + "\n")
