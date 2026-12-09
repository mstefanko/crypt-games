"""Pack the winter prototype scenery and eight-direction Crypt athlete poses."""
import importlib.util
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "apps/cryptball/art-src/snowball"
OUT = ROOT / "apps/cryptball/public/assets/snowball"
OUT.mkdir(parents=True, exist_ok=True)


def load_tool(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


materials = load_tool("cryptball-team-palettes")
sprites = load_tool("cryptball-sprite-tools")
assets = []
clips = {}
anchors = {}
scenery = (
    "ground.webp", "hills.webp", "cabin.png", "cabin-lights.png", "drift-1.png",
    "fence.png", "fort.png", "pine-1.png", "pine-2.png", "pine-3.png", "shrub.png",
    "snowball.png", "snowball-2.png", "splat-1.png", "splat-2.png", "splat-3.png",
    "splat-4.png", "woodpile.png",
)
for filename in scenery:
    path = SRC / filename
    im = Image.open(path).convert("RGBA")
    if path.stem == "shrub":
        im = sprites.clean_alpha(im)
        im = im.crop(im.getbbox())
        im.thumbnail((48, 24), Image.Resampling.NEAREST)
    pivot = (im.width // 2, im.height // 2 if path.stem.startswith("snowball") else im.height - 1)
    assets.append(("winter." + path.stem, im, pivot, 1 / 12))

directions = ("E", "SE", "S", "SW", "W", "NW", "N", "NE")
# Each generated sheet contains four unique facings per action. Three
# reflected facings and the dedicated rear-view sheet complete the compass.
def sheet_cells(filename, columns, rows):
    sheet = Image.open(SRC / filename).convert("RGBA")
    clean = sprites.clean_alpha(sheet)
    return [pose for pose, _, _ in sprites.extract_grid(clean, columns, rows)]


north_cells = sheet_cells("north-actions.png", 3, 8)
action_clips = {
    "idle": [0], "run": [1, 2], "dash": [1, 2], "carry": [11],
    "carry-run": [1, 2], "duck": [4, 8], "gather": [0, 3, 3, 4],
    "throw-windup": [5], "throw-release": [6], "throw-follow": [10, 0],
    "hit-recoil": [9], "knockdown-fall": [9, 7], "knockdown": [7], "get-up": [7, 4],
}
heights = [44, 42, 42, 30, 39, 46, 43, 29, 30, 43, 42, 44]
# Measured from the unmirrored key poses, from the upper left. Facing
# columns are E, SE, S, NE, N. The release pose shares its terminal aim
# socket with the first airborne sample on the following tick.
throw_sockets = {
    "keeper": {
        5: [(0.28, .12), (.22, .12), (.17, .18), (.22, .12), (.20, .12)],
        6: [(0.96, .34), (.94, .41), (.88, .52), (.91, .34), (.91, .44)],
    },
    "groundskeeper": {
        5: [(.22, .16), (.20, .16), (.18, .14), (.19, .14), (.21, .13)],
        6: [(.93, .38), (.94, .46), (.90, .49), (.95, .34), (.93, .42)],
    },
    "knight": {
        5: [(.18, .13), (.21, .11), (.18, .12), (.20, .12), (.25, .11)],
        6: [(.96, .44), (.94, .45), (.83, .52), (.93, .40), (.93, .41)],
    },
}
for skin_index, skin in enumerate(("keeper", "groundskeeper", "knight")):
    cells = sheet_cells(f"{skin}-actions.png", 4, 8)
    defense = sheet_cells(f"{skin}-defense.png", 5, 4)
    for direction, col in zip(directions, (0, 1, 2, 1, 0, 3, None, 3)):
        flipped = direction in ("SW", "W", "NW")
        for row, height in enumerate(heights):
            if row >= 8:
                pose = defense[(row - 8) * 5 + (4 if col is None else col)]
            elif col is None:
                pose = north_cells[row * 3 + skin_index]
            else:
                pose = cells[row * 4 + col]
            pixels = pose.resize((round(height * pose.width / pose.height), height), Image.Resampling.NEAREST)
            if flipped:
                pixels = pixels.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            width = pixels.width
            pivot = sprites.foot_anchor(pixels)
            hand_x = (.28 if row == 5 else .85) if col in (0, 1, 3) else .53
            hand_y = (.64, .60, .60, .84, .52, .13, .46, .74, .43, .52, .67, .60)[row]
            if row in (8, 11):
                hand_x = (.68, .56, .32, .78, .77)[4 if col is None else col]
            if row in throw_sockets[skin]:
                hand_x, hand_y = throw_sockets[skin][row][4 if col is None else col]
            if flipped:
                hand_x = 1 - hand_x
            socket = {"x": round(width * hand_x), "y": round(height * hand_y)}
            for palette in materials.PALETTES:
                prefix = f"winter.{skin}.{palette}"
                key = f"{prefix}.pose{row}.{direction}"
                assets.append((key, materials.team_variant(pixels, palette), (round(pivot[0]), height), 1 / 12))
                anchors[key] = {"hand": socket, "heldProjectile": {**socket, "y": max(0, socket["y"] - 2)}}
        for palette in materials.PALETTES:
            prefix = f"winter.{skin}.{palette}"
            for clip, rows in action_clips.items():
                clips[f"{prefix}.{clip}.{direction}"] = [f"{prefix}.pose{row}.{direction}" for row in rows]

# Match the front edge of the footprint to the sprite's ground contact.
# Measure cover across the packed bases, logs, trunks and cabin foundation.
# The sled and the trees' boughs and snow skirts extend beyond these bounds.
yard_contacts = {
    "mound": (30, 1, 59),
    "snowman": (12, 3, 21),
    "crib": (20, 2, 39),
    "spruce": (25, 20, 31),
    "birch": (24, 18, 31),
    "cabin": (35, 3, 66),
}
for name, (pivot_x, left, right) in yard_contacts.items():
    with Image.open(SRC / f"yard-{name}.png") as source:
        im = source.convert("RGBA")
    key = f"winter.yard-{name}"
    assets.append((key, im, (pivot_x, im.height), 1 / 12))
    anchors[key] = {"coverLeft": {"x": left, "y": im.height}, "coverRight": {"x": right, "y": im.height}}

frames, pages = sprites.pack_atlas(assets, OUT)
for key, sockets in anchors.items():
    frames[key]["anchors"] = sockets
(OUT / "manifest.json").write_text(json.dumps(dict(version=2, recipeId="snowball-v2",
    sampling="nearest", pages=pages, frames=frames, clips=clips), indent=2) + "\n")
