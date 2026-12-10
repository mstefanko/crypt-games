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
wardrobe_assets = []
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
def sheet_cells(filename, columns, rows):
    sheet = Image.open(SRC / filename).convert("RGBA")
    clean = sprites.clean_alpha(sheet)
    return [pose for pose, _, _ in sprites.extract_grid(clean, columns, rows)]


north_cells = sheet_cells("north-actions.png", 3, 8)
action_clips = {
    "idle": [0], "run": [1, 2], "carry": [11],
    "carry-run": [1, 2], "duck": [4, 8], "gather": [0, 3, 3, 4],
    "throw-windup": [5], "throw-release": [6], "throw-follow": [10, 0],
    "hit-recoil": [9], "knockdown-fall": [9, 7], "knockdown": [7], "get-up": [7, 4],
    "dodge-low": [3], "dodge-travel": [4], "dodge-recover": [4, 11, 11],
}
legacy_heights = [44, 42, 42, 30, 39, 46, 43, 29, 30, 43, 42, 44]
# Measured from the unmirrored key poses, from the upper left. Facing
# columns are E, SE, S, NE, N. Sockets position the held snowball on the
# mitten. Once airborne, the projectile follows the authoritative shot.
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
# Fit the new character silhouettes to the existing athlete scale, including
# the hats in standing poses and preserving the lower profile of prone poses.
wardrobe_heights = {
    "cowboy": (43, 42, 42, 33, 39, 43, 43, 26, 32, 42, 39, 40),
    "pilot": (42, 40, 40, 34, 35, 40, 41, 24, 29, 37, 32, 36),
    "gentleman": (44, 43, 42, 34, 39, 42, 42, 24, 34, 43, 37, 41),
    "witch": (44, 43, 43, 36, 40, 44, 43, 26, 35, 43, 41, 42),
    "captain": (44, 43, 43, 36, 40, 44, 43, 26, 35, 43, 41, 42),
}
# Centers of the visible mittens in the trimmed key poses. The animations
# with two mittens use the forward one, or the midpoint for a two-handed hold.
# Use the near silhouette edge where the rear view conceals a mitten.
wardrobe_sockets = {
    "cowboy": {
        5: [(.19, .49), (.20, .43), (.18, .48), (.17, .51), (.19, .50)],
        6: [(.91, .49), (.90, .52), (.85, .56), (.88, .52), (.88, .56)],
        8: [(.55, .62), (.57, .78), (.52, .82), (.87, .61), (.86, .68)],
        11: [(.72, .66), (.69, .70), (.50, .77), (.86, .57), (.87, .62)],
    },
    "pilot": {
        5: [(.15, .42), (.17, .38), (.16, .38), (.87, .39), (.88, .40)],
        6: [(.89, .53), (.87, .51), (.21, .62), (.85, .47), (.88, .49)],
        8: [(.31, .73), (.31, .76), (.84, .76), (.86, .57), (.89, .72)],
        11: [(.82, .57), (.78, .64), (.52, .65), (.87, .57), (.89, .67)],
    },
    "gentleman": {
        5: [(.12, .49), (.16, .41), (.16, .39), (.87, .33), (.86, .33)],
        6: [(.90, .55), (.90, .55), (.15, .65), (.87, .46), (.87, .46)],
        8: [(.81, .67), (.56, .75), (.51, .79), (.89, .57), (.89, .67)],
        11: [(.74, .66), (.66, .69), (.52, .67), (.80, .64), (.85, .62)],
    },
    "witch": {
        5: [(.17, .60), (.13, .56), (.12, .56), (.07, .44), (.10, .60)],
        6: [(.88, .59), (.85, .58), (.85, .59), (.88, .51), (.82, .60)],
        8: [(.58, .70), (.66, .74), (.50, .77), (.84, .68), (.82, .71)],
        11: [(.68, .72), (.65, .72), (.52, .73), (.78, .68), (.82, .69)],
    },
    "captain": {
        5: [(.12, .49), (.14, .48), (.14, .53), (.07, .50), (.09, .46)],
        6: [(.88, .56), (.88, .52), (.85, .57), (.89, .52), (.87, .54)],
        8: [(.57, .65), (.66, .73), (.50, .75), (.87, .51), (.86, .68)],
        11: [(.72, .63), (.69, .66), (.51, .71), (.82, .63), (.85, .65)],
    },
}
legacy_skins = ("keeper", "groundskeeper", "knight")
for skin_index, skin in enumerate((*legacy_skins, *wardrobe_heights)):
    if skin in wardrobe_heights:
        skin_assets = wardrobe_assets
        poses = sheet_cells(f"{skin}-poses.png", 5, 12)
        heights = wardrobe_heights[skin]
        sockets = wardrobe_sockets[skin]
    else:
        skin_assets = assets
        cells = sheet_cells(f"{skin}-actions.png", 4, 8)
        defense = sheet_cells(f"{skin}-defense.png", 5, 4)
        heights = legacy_heights
        sockets = throw_sockets[skin]
    for direction, col in zip(directions, (0, 1, 2, 1, 0, 3, None, 3)):
        flipped = direction in ("SW", "W", "NW")
        for row, height in enumerate(heights):
            source_col = 4 if col is None else col
            if skin in wardrobe_heights:
                pose = poses[row * 5 + source_col]
            elif row >= 8:
                pose = defense[(row - 8) * 5 + source_col]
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
            if row in sockets:
                hand_x, hand_y = sockets[row][source_col]
            if flipped:
                hand_x = 1 - hand_x
            socket = {"x": round(width * hand_x), "y": round(height * hand_y)}
            for palette in materials.PALETTES:
                prefix = f"winter.{skin}.{palette}"
                key = f"{prefix}.pose{row}.{direction}"
                skin_assets.append((key, materials.team_variant(pixels, palette), (round(pivot[0]), height), 1 / 12))
                anchors[key] = {"hand": socket, "heldProjectile": {**socket, "y": max(0, socket["y"] - 2)}}
        for palette in materials.PALETTES:
            prefix = f"winter.{skin}.{palette}"
            for clip, rows in action_clips.items():
                clips[f"{prefix}.{clip}.{direction}"] = [f"{prefix}.pose{row}.{direction}" for row in rows]

# Match the front edge of the footprint to the sprite's ground contact.
# Measure cover across the packed bases, logs, trunks and cabin foundation.
# The sled and the trees' boughs and snow skirts extend beyond these bounds.
yard_contacts = {
    "mound": (30, 0, 60),
    "snowman": (18, 9, 27),
    "crib": (22, 1, 43),
    "spruce": (36, 29, 44),
    "birch": (35, 29, 41),
    "cabin": (61, 4, 118),
}
# Tight screen rectangles around the opaque parts that can hide an athlete.
# Branch tips and isolated snow fringes are outside the occluders.
yard_occlusion = {
    "cabin": [(95, 3, 20, 25), (51, 21, 33, 16), (19, 37, 94, 19), (5, 56, 118, 58)],
    "spruce": [(32, 12, 10, 20), (24, 32, 24, 19), (16, 51, 41, 20),
               (8, 71, 55, 24), (30, 95, 13, 9)],
    "birch": [(29, 48, 17, 22), (30, 70, 10, 28)],
    "mound": [(3, 12, 53, 17)],
    "crib": [(1, 3, 43, 21)],
    "snowman": [(14, 1, 9, 8), (10, 9, 17, 5), (12, 14, 14, 7),
                (10, 21, 18, 13), (6, 34, 24, 12), (10, 46, 17, 3)],
}
for name, (pivot_x, left, right) in yard_contacts.items():
    with Image.open(SRC / f"yard-{name}.png") as source:
        im = source.convert("RGBA")
    alpha = im.getchannel("A")
    for edge in (left, right):
        if not alpha.crop((edge - 3, im.height - 3, edge + 4, im.height)).getbbox():
            raise ValueError(f"{name}: ground contact at x={edge} misses the sprite")
    for x, y, width, height in yard_occlusion[name]:
        pixels = alpha.crop((x, y, x + width, y + height))
        # Sparse upper birch branches still obscure an athlete at half coverage.
        minimum = .5 if name == "birch" and y == 48 else .8
        if pixels.histogram()[255] < width * height * minimum:
            raise ValueError(f"{name}: occlusion rectangle at ({x}, {y}) misses the sprite")
    key = f"winter.yard-{name}"
    assets.append((key, im, (pivot_x, im.height), 1 / 12))
    anchors[key] = {"coverLeft": {"x": left, "y": im.height}, "coverRight": {"x": right, "y": im.height}}
    if name == "cabin":
        anchors[key]["door"] = {"x": 64, "y": im.height}
        anchors[key]["doorTopLeft"] = {"x": 49, "y": 65}
        anchors[key]["doorBottomRight"] = {"x": 78, "y": 109}
    if name == "crib":
        anchors[key]["sled"] = {"x": 69, "y": im.height}

# Horizontal pivots follow the roots of the asymmetrical silhouettes.
for name, root_x in (("scots-pine", 34), ("birch", 25), ("balsam-fir", 45)):
    key = "woodland-" + name
    with Image.open(SRC / f"{key}.png") as source:
        im = source.convert("RGBA")
    assets.append(("winter." + key, im, (root_x, im.height), 1 / 12))

# Group similar heights on packing shelves to avoid uploading empty rows.
wardrobe_assets.sort(key=lambda entry: -entry[1].height)
frames, pages = sprites.pack_atlas(assets + wardrobe_assets, OUT, trim_last_page=True)
for key, sockets in anchors.items():
    frames[key]["anchors"] = sockets
for name, rects in yard_occlusion.items():
    frames[f"winter.yard-{name}"]["occlusion"] = rects
(OUT / "manifest.json").write_text(json.dumps(dict(version=2, recipeId="snowball-v3",
    sampling="nearest", pages=pages, frames=frames, clips=clips), separators=(",", ":")) + "\n")
