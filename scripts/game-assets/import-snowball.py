"""Pack the winter prototype scenery and eight-direction Crypt athlete poses."""
import importlib.util
import json
from colorsys import rgb_to_hsv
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
winter_palettes = {**materials.PALETTES, "rose": .93, "silver": .60}
sprites = load_tool("cryptball-sprite-tools")
assets = []
wardrobe_assets = []
additional_uniforms = []
dive_assets = []
motion_assets = []
combo_assets = []
effect_assets = []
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


def powder_frames():
    with Image.open(SRC / "powder-fx.png") as source:
        sheet = source.convert("RGBA")
    for row, (name, size) in enumerate((("burst", 32), ("spray", 32), ("chip", 32), ("steam", 20))):
        cells = []
        for col in range(4):
            cell = sheet.crop((col * sheet.width // 4, row * sheet.height // 4,
                               (col + 1) * sheet.width // 4, (row + 1) * sheet.height // 4))
            cell.putalpha(cell.getchannel("A").point(lambda a: a if a >= 80 else 0))
            cells.append(cell.crop(cell.getbbox()))
        # Preserve the relative size of the expanding and dispersing particles.
        scale = (size - 2) / max(max(cell.size) for cell in cells)
        for index, cell in enumerate(cells, 1):
            pixels = cell.resize(tuple(round(length * scale) for length in cell.size), Image.Resampling.BOX)
            pixels.putalpha(pixels.getchannel("A").point(lambda a: a if a >= 48 else 0))
            frame = Image.new("RGBA", (size, size))
            frame.paste(pixels, ((size - pixels.width) // 2, (size - pixels.height) // 2))
            yield (f"winter.{name}-{index}", frame, (size // 2, size // 2), 1 / 12)


effect_assets.extend(powder_frames())

# The dive sheets render some coats in darker or warmer teal. Keep the
# alternate masks below the Pilot's lenses and outside the Captain's trim.
dive_material_ranges = {
    "captain": (.32, .48, .11, .16, .54),
    "groundskeeper": (.46, .58, .12, .17, .50),
    "keeper": (.46, .60, .12, .10, .52),
    "pilot": (.46, .58, .12, .17, .50),
    "witch": (.46, .58, .12, .17, .50),
}


def material_mask(ranges, skin):
    if skin not in ranges:
        return materials.material_pixel
    hue_low, hue_high, saturation_min, value_low, value_high = ranges[skin]

    def mask(r, g, b, a):
        h, s, v = rgb_to_hsv(r / 255, g / 255, b / 255)
        return bool(a and hue_low <= h <= hue_high and s >= saturation_min and value_low <= v <= value_high)

    return mask


north_cells = sheet_cells("north-actions.png", 3, 8)
run_rows = [1, 12, 13, 2, 14, 15]
action_clips = {
    "idle": [0], "run": run_rows, "carry": [11],
    "carry-run": run_rows, "duck": [4, 8], "gather": [4, 3, 3, 4],
    "throw-coil": [16], "low-release": [17], "low-follow": [8, 4],
    "throw-windup": [5], "throw-release": [6], "throw-follow": [10, 0],
    "charged-release": [6], "charged-follow": [10, 4, 0],
    "hit-recoil": [9, 4], "knockdown-fall": [9, 7], "knockdown": [7], "get-up": [7, 4],
}
motion_heights = (41, 42, 41, 42, 43, 32)
# The new sheets have shaded, low-saturation coat fabric. Keep the warm
# leather and skin outside these ranges, and leave the Pilot's lenses alone.
motion_material_ranges = {
    "captain": (.31, .48, .13, .13, .40),
    "cowboy": (.42, .54, .12, .12, .42),
    "gentleman": (.43, .58, .15, .14, .50),
    "groundskeeper": (.44, .57, .16, .12, .43),
    "keeper": (.46, .59, .15, .12, .46),
    "knight": (.45, .61, .23, .14, .58),
    "pilot": (.35, .53, .09, .14, .40),
    "witch": (.48, .62, .11, .14, .46),
}
# Leading mitten in the four jogs, retracted mitten in the coil, and
# the extended mitten in the low throw. Values refer to the trimmed pose.
motion_sockets = (
    ((.77, .50), (.76, .50), (.72, .52), (.78, .51), (.77, .54)),
    ((.86, .46), (.81, .48), (.70, .50), (.79, .49), (.77, .53)),
    ((.76, .48), (.78, .50), (.74, .51), (.77, .50), (.77, .54)),
    ((.85, .43), (.80, .47), (.70, .50), (.79, .48), (.77, .54)),
    ((.20, .43), (.17, .41), (.14, .39), (.86, .35), (.86, .34)),
    ((.93, .51), (.92, .54), (.82, .61), (.91, .54), (.91, .44)),
)
stride_sockets = ((.85, .53), (.82, .53), (.76, .53), (.82, .53), (.76, .55))


def run_pivot(pixels):
    # Register the torso over the ground position. Using the lowest boot
    # pulls the entire sprite back when the rear leg is the only planted leg.
    alpha = pixels.getchannel("A")
    band = alpha.crop((0, round(pixels.height * .35), pixels.width, round(pixels.height * .62)))
    xs = sorted(x for y in range(band.height) for x in range(band.width) if band.getpixel((x, y)))
    return round((xs[(len(xs) - 1) // 2] + xs[len(xs) // 2] + 1) / 2)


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
wardrobe_skins = ("cowboy", "pilot", "gentleman", "witch", "captain")
# The five costume sheets share the Pilot's build and action layout.
wardrobe_heights = (44, 42, 42, 30, 35, 44, 43, 23, 32, 43, 38, 44)
# Mitten positions in the trimmed E, SE, S, NE and N source poses.
wardrobe_sockets = {
    5: [(.23, .30), (.18, .29), (.16, .29), (.87, .29), (.87, .28)],
    6: [(.92, .40), (.92, .40), (.85, .40), (.92, .35), (.91, .37)],
    8: [(.79, .69), (.68, .69), (.50, .75), (.88, .70), (.90, .67)],
    11: [(.82, .54), (.79, .54), (.50, .56), (.84, .55), (.88, .56)],
}
legacy_skins = ("keeper", "groundskeeper", "knight")
dive_clips = ("dive-launch", "dive-extend", "dive-land", "dive-kneel")
combo_clips = ("slide-glide", "slide-release", "dive-release", "jump-coil", "jump-release")
combo_material_ranges = {
    **motion_material_ranges,
    "captain": (.21, .49, .075, .10, .42),
    "knight": (.45, .60, .32, .20, .58),
}
# E, SE, S, NE, N. The ball stays on the drawn-back mitten through the tell.
combo_sockets = (
    ((.17, .39), (.16, .39), (.16, .42), (.79, .42), (.84, .42)),
    ((.94, .53), (.90, .56), (.63, .56), (.91, .40), (.72, .35)),
    ((.94, .45), (.92, .63), (.72, .71), (.90, .34), (.77, .30)),
    ((.17, .24), (.17, .24), (.14, .27), (.82, .25), (.85, .26)),
    ((.94, .39), (.92, .43), (.75, .46), (.90, .31), (.79, .35)),
)
# Some rear views wind up with the other arm. Register the ball to the
# raised glove in the drawing, independently of the direction of travel.
rear_gloves = {
    "keeper": ((.16, .29), (.23, .30), (.19, .18), (.86, .12)),
    "groundskeeper": ((.18, .36), (.19, .38), (.85, .24), (.83, .23)),
    "knight": ((.16, .36), (.19, .36), (.14, .22), (.16, .23)),
    "cowboy": ((.25, .42), (.81, .40), (.84, .23), (.86, .22)),
    "pilot": ((.13, .40), (.13, .40), (.85, .22), (.85, .23)),
    "gentleman": ((.22, .47), (.84, .45), (.85, .28), (.84, .29)),
    "witch": ((.79, .39), (.85, .41), (.87, .31), (.85, .32)),
    "captain": ((.84, .49), (.83, .48), (.86, .31), (.85, .33)),
}
# Positions of the mitten drawn in against the torso, in trimmed coordinates.
# The facing columns are E, SE, S, NE and N.
dive_sockets = (
    ((.80, .54), (.82, .56), (.67, .54), (.84, .53), (.17, .55)),
    ((.44, .66), (.36, .68), (.24, .67), (.29, .53), (.20, .52)),
    ((.52, .77), (.46, .80), (.31, .79), (.82, .70), (.20, .68)),
    ((.39, .57), (.31, .57), (.75, .56), (.28, .51), (.22, .46)),
)
for skin_index, skin in enumerate((*legacy_skins, *wardrobe_skins)):
    dives = sheet_cells(f"{skin}-dive.png", 5, len(dive_clips))
    motion = sheet_cells(f"{skin}-motion.png", 5, len(motion_heights))
    combos = sheet_cells(f"{skin}-combos.png", 5, len(combo_clips))
    # Fit the tallest launch to the crouched takeoff height; all twenty cells
    # share that scale so the athlete keeps the same build through the dive.
    dive_scale = 37 / max(pose.height for pose in dives[:5])
    dive_mask = material_mask(dive_material_ranges, skin)
    motion_mask = material_mask(motion_material_ranges, skin)
    combo_mask = material_mask(combo_material_ranges, skin)
    if skin in wardrobe_skins:
        skin_assets = wardrobe_assets
        poses = sheet_cells(f"{skin}-poses.png", 5, 12)
        heights = wardrobe_heights
        sockets = wardrobe_sockets
    else:
        skin_assets = assets
        cells = sheet_cells(f"{skin}-actions.png", 4, 8)
        defense = sheet_cells(f"{skin}-defense.png", 5, 4)
        heights = legacy_heights
        sockets = throw_sockets[skin]
    for direction, col in zip(directions, (0, 1, 2, 1, 0, 3, None, 3)):
        flipped = direction in ("SW", "W", "NW")
        source_col = 4 if col is None else col
        for row, height in enumerate((*heights, *motion_heights)):
            motion_row = row - len(heights)
            if motion_row >= 0:
                pose = motion[motion_row * 5 + source_col]
                if motion_row == 5 and source_col == 3:
                    # The rear three-quarter sidearm was drawn toward the left.
                    pose = pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            elif skin in wardrobe_skins:
                pose = poses[row * 5 + source_col]
            elif row >= 8:
                pose = defense[(row - 8) * 5 + source_col]
            elif col is None:
                pose = north_cells[row * 3 + skin_index]
            else:
                pose = cells[row * 4 + col]
            width_scale = 1.07 if 0 <= motion_row < 4 else 1
            pixels = pose.resize((round(height * pose.width / pose.height * width_scale), height), Image.Resampling.NEAREST)
            width = pixels.width
            if motion_row >= 0:
                hand_x, hand_y = motion_sockets[motion_row][source_col]
            elif row in run_rows:
                hand_x, hand_y = stride_sockets[source_col]
            else:
                hand_x = (.28 if row == 5 else .85) if col in (0, 1, 3) else .53
                hand_y = (.64, .60, .60, .84, .52, .13, .46, .74, .43, .52, .67, .60)[row]
                if row in (8, 11):
                    hand_x = (.68, .56, .32, .78, .77)[source_col]
                if row in sockets:
                    hand_x, hand_y = sockets[row][source_col]
            hand_x = round(width * hand_x)
            pivot_x = (run_pivot(pixels) if row in run_rows else
                       round(sprites.foot_anchor(pixels)[0] + (.5 if motion_row >= 0 else 0)))
            if flipped:
                pixels = pixels.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                hand_x = width - hand_x
                pivot_x = (width - pivot_x if row in run_rows or motion_row >= 0 else
                           round(sprites.foot_anchor(pixels)[0]))
            socket = {"x": hand_x, "y": round(height * hand_y)}
            for palette in winter_palettes:
                prefix = f"winter.{skin}.{palette}"
                key = f"{prefix}.pose{row}.{direction}"
                if motion_row >= 0:
                    sheet, mask = motion_assets, motion_mask
                else:
                    sheet = skin_assets if palette in materials.PALETTES else additional_uniforms
                    mask = materials.material_pixel
                sheet.append((key, materials.team_variant(pixels, palette, winter_palettes, material_mask=mask),
                              (pivot_x, height), 1 / 12))
                anchors[key] = {"hand": socket, "heldProjectile": {**socket, "y": max(0, socket["y"] - 2)}}
        for palette in winter_palettes:
            prefix = f"winter.{skin}.{palette}"
            for clip, rows in action_clips.items():
                clips[f"{prefix}.{clip}.{direction}"] = [f"{prefix}.pose{row}.{direction}" for row in rows]
        for row, clip in enumerate(dive_clips):
            pose = dives[row * 5 + source_col]
            pixels = pose.resize((round(pose.width * dive_scale), round(pose.height * dive_scale)),
                                 Image.Resampling.NEAREST)
            hand_x, hand_y = dive_sockets[row][source_col]
            if flipped:
                pixels = pixels.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                hand_x = 1 - hand_x
            width, height = pixels.size
            # Anchor a prone body by its center, since ground contact can
            # move from the feet to the chest between different facings.
            pivot_x = width / 2 if row in (1, 2) else sprites.foot_anchor(pixels)[0]
            socket = {"x": round(width * hand_x), "y": round(height * hand_y)}
            for palette in winter_palettes:
                key = f"winter.{skin}.{palette}.{clip}.{direction}"
                dive_assets.append((key, materials.team_variant(pixels, palette, winter_palettes, material_mask=dive_mask),
                                    (round(pivot_x), height), 1 / 12))
                anchors[key] = {"hand": socket, "heldProjectile": socket}
                clips[key] = [key]
        for row, clip in enumerate(combo_clips):
            pose = combos[row * 5 + source_col]
            height = (30, 30, 23, 40, 40)[row]
            width = round(pose.width * height / pose.height)
            pixels = pose.resize((width, height), Image.Resampling.NEAREST)
            # Register the body, not the extended throwing arm or leading boot.
            pivot_x = round(width * (.5 if source_col in (2, 4) else (.42, .42, .5, .5, .4)[row]))
            hx, hy = combo_sockets[row][source_col]
            if row in (0, 3) and source_col >= 3:
                hx, hy = rear_gloves[skin][(0 if row == 0 else 2) + source_col - 3]
            hand_x = round(width * hx)
            if flipped:
                pixels = pixels.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                pivot_x, hand_x = width - pivot_x, width - hand_x
            socket = {"x": hand_x, "y": round(height * hy)}
            for palette in winter_palettes:
                key = f"winter.{skin}.{palette}.{clip}.{direction}"
                uniform = materials.team_variant(pixels, palette, winter_palettes, material_mask=combo_mask)
                combo_assets.append((key, uniform, (pivot_x, height), 1 / 12))
                anchors[key] = {"hand": socket, "heldProjectile": socket}
                clips[key] = [key]

# Match the front edge of the footprint to the sprite's ground contact.
# Measure cover across the packed bases, logs, trunks and cabin foundation.
# The sled and the trees' boughs and snow skirts extend beyond these bounds.
yard_contacts = {
    "shed": (17, 2, 32),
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
    "shed": [(5, 2, 24, 7), (3, 9, 28, 22)],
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
    # Keep existing frames in place by adding the small shed to the final shelf.
    target = effect_assets if name == "shed" else assets
    target.append((key, im, (pivot_x, im.height), 1 / 12))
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
additional_uniforms.sort(key=lambda entry: -entry[1].height)
dive_assets.sort(key=lambda entry: -entry[1].height)
motion_assets.sort(key=lambda entry: -entry[1].height)
combo_assets.sort(key=lambda entry: -entry[1].height)
frames, pages = sprites.pack_atlas(assets + wardrobe_assets + additional_uniforms + dive_assets + motion_assets + effect_assets + combo_assets,
                                 OUT, trim_last_page=True)
for key, sockets in anchors.items():
    frames[key]["anchors"] = sockets
for name, rects in yard_occlusion.items():
    frames[f"winter.yard-{name}"]["occlusion"] = rects
(OUT / "manifest.json").write_text(json.dumps(dict(version=2, recipeId="snowball-v5",
    sampling="nearest", pages=pages, frames=frames, clips=clips), separators=(",", ":")) + "\n")
