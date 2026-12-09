"""Extract the six final-size Snowball yard sprites from an ImageGen sheet."""

import argparse
import importlib.util
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "apps/cryptball/art-src/snowball"
PROPS = (
    ("mound", 69),
    ("snowman", 25),
    ("crib", 62),
    ("spruce", 56),
    ("birch", 60),
    ("cabin", 70),
)


def cut_piece(source, outline):
    mask = Image.new("L", source.size)
    ImageDraw.Draw(mask).polygon(outline, fill=255)
    piece = source.copy()
    piece.putalpha(ImageChops.multiply(mask, source.getchannel("A")))
    return piece.crop(piece.getbbox())


def low_crib(source):
    # Trace the original split log ends, roof snow and sled at 62 px wide.
    # Lower the snow onto the log pile and rest the sled diagonally beside it.
    logs = cut_piece(source, [
        (7, 40), (7, 32), (9, 30), (11, 27), (16, 27), (18, 25),
        (23, 24), (25, 26), (29, 26), (33, 26), (35, 28), (38, 29),
        (40, 33), (40, 39), (37, 42), (30, 44), (10, 44),
    ]).resize((40, 24), Image.Resampling.NEAREST)
    snow = cut_piece(source, [
        (2, 21), (6, 13), (11, 9), (18, 6), (27, 5), (36, 3), (43, 0),
        (51, 0), (56, 3), (58, 7), (55, 9), (51, 12), (44, 14), (38, 16),
        (29, 18), (21, 20), (13, 20), (7, 21),
    ]).resize((42, 10), Image.Resampling.NEAREST)
    sled = cut_piece(source, [
        (45, 21), (48, 19), (53, 18), (56, 19), (56, 21), (55, 23),
        (57, 25), (58, 28), (59, 32), (59, 35), (60, 40), (61, 41),
        (61, 46), (59, 47), (56, 47), (55, 48), (54, 47), (51, 47),
        (49, 45), (49, 41), (48, 37), (48, 34), (47, 31), (47, 28), (45, 27),
    ]).rotate(48, resample=Image.Resampling.NEAREST, expand=True)
    sled = sled.resize((25, 26), Image.Resampling.NEAREST)
    crib = Image.new("RGBA", (60, 38))
    crib.alpha_composite(logs, (3, 9))
    crib.alpha_composite(snow, (1, 6))
    crib.alpha_composite(sled, (34, 11))
    return crib


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path, help="Transparent three-column, two-row yard prop sheet")
    args = parser.parse_args()

    spec = importlib.util.spec_from_file_location(
        "sprite_tools", Path(__file__).with_name("cryptball-sprite-tools.py")
    )
    sprites = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sprites)

    with Image.open(args.sheet) as source:
        sheet = source.convert("RGBA")
    cells = sprites.extract_grid(sprites.clean_alpha(sheet), 3, 2)

    # The fine birch twigs have lower source opacity than the other props.
    birch_sheet = sheet.copy()
    birch_sheet.putalpha(sheet.getchannel("A").point(lambda alpha: 255 if alpha >= 175 else 0))
    cells[4] = sprites.extract_grid(birch_sheet, 3, 2)[4]

    for (name, width), (silhouette, _, _) in zip(PROPS, cells):
        height = round(silhouette.height * width / silhouette.width)
        if name == "mound":
            height = 30
        pixels = silhouette.resize((width, height), Image.Resampling.NEAREST)
        pixels = pixels.crop(pixels.getbbox())
        if name == "crib":
            pixels = low_crib(pixels)
            pixels = pixels.crop(pixels.getbbox())
        trimmed = Image.new("RGBA", pixels.size)
        trimmed.alpha_composite(pixels)
        trimmed.save(OUTPUT / f"yard-{name}.png")


if __name__ == "__main__":
    main()
