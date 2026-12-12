"""Extract the final-size Snowball yard sprites from ImageGen artwork."""

import argparse
import importlib.util
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "apps/cryptball/art-src/snowball"
PROPS = (
    ("cabin", (130, 114)),
    ("spruce", (72, 104)),
    ("birch", (77, 98)),
    ("mound", None),
    ("crib", None),
)


def resize(im, size):
    return im.resize(size, Image.Resampling.NEAREST)


def read_art(path):
    with Image.open(path) as source:
        art = source.convert("RGBA")
    art.putalpha(art.getchannel("A").point(lambda alpha: 255 if alpha >= 180 else 0))
    return art


def save_prop(name, pixels):
    trimmed = pixels.crop(pixels.getbbox())
    output = Image.new("RGBA", trimmed.size)
    output.alpha_composite(trimmed)
    output.save(OUTPUT / f"yard-{name}.png")


def shovel_and_bank(source):
    # The blade shares the bank's foot line. Scale the two silhouettes
    # independently so the handle stays at chest height beside the low bank.
    shovel_src = source.crop((0, 0, 128, source.height))
    bank_src = source.crop((128, 0, source.width, source.height))
    shovel = resize(shovel_src.crop(shovel_src.getbbox()), (10, 29))
    bank = resize(bank_src.crop(bank_src.getbbox()), (63, 23))
    mound = Image.new("RGBA", (63, 29))
    mound.alpha_composite(bank, (0, 6))
    mound.alpha_composite(shovel, (4, 0))
    return mound


def crib_and_sled(source):
    logs_src = source.crop((0, 0, 280, source.height))
    sled_src = source.crop((280, 0, source.width, source.height))
    logs = resize(logs_src.crop(logs_src.getbbox()), (45, 24))
    sled = resize(sled_src.crop(sled_src.getbbox()), (32, 13))
    crib = Image.new("RGBA", (76, 24))
    crib.alpha_composite(logs)
    crib.alpha_composite(sled, (44, 11))
    return crib


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path, nargs="?", default=OUTPUT / "yard-sheet.png", help="Transparent three-column, two-row yard prop sheet")
    args = parser.parse_args()

    spec = importlib.util.spec_from_file_location(
        "sprite_tools", Path(__file__).with_name("cryptball-sprite-tools.py")
    )
    sprites = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sprites)

    cells = sprites.extract_grid(read_art(args.sheet), 3, 2)
    for (name, size), (silhouette, _, _) in zip(PROPS, cells):
        if name == "mound":
            pixels = shovel_and_bank(silhouette)
        elif name == "crib":
            pixels = crib_and_sled(silhouette)
        else:
            pixels = resize(silhouette, size)
        save_prop(name, pixels)

    shed = read_art(OUTPUT / "yard-shed-source.png")
    save_prop("shed", resize(shed.crop(shed.getbbox()), (34, 32)))

    snowman = read_art(OUTPUT / "snowman-source.png")
    snowman = snowman.crop(snowman.getbbox()).resize((39, 49), Image.Resampling.LANCZOS)
    snowman.putalpha(snowman.getchannel("A").point(lambda alpha: 255 if alpha >= 128 else 0))
    save_prop("snowman", snowman)

    for species, height in (("scots-pine", 129), ("birch", 124), ("balsam-fir", 137)):
        name = f"woodland-{species}"
        tree = read_art(OUTPUT / f"{name}-source.png")
        tree = tree.crop(tree.getbbox())
        pixels = resize(tree, (round(tree.width * height / tree.height), height))
        output = Image.new("RGBA", pixels.size)
        output.alpha_composite(pixels)
        output.save(OUTPUT / f"{name}.png", optimize=True)


if __name__ == "__main__":
    main()
