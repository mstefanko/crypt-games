"""Export the three-quarter idle poses for the Snowball character selector."""
import json
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parents[2] / "apps/cryptball/public/assets/snowball"
atlas = json.loads((root / "manifest.json").read_text())
destination = root / "select"
destination.mkdir(exist_ok=True)
pages = {key: Image.open(root / filename) for key, filename in atlas["pages"].items()}
poses = {}
for clip, frame_ids in atlas["clips"].items():
    if not clip.endswith(".idle.SE"):
        continue
    _, skin, palette, _, _ = clip.split(".")
    frame = atlas["frames"][frame_ids[0]]
    x, y = frame["x"], frame["y"]
    image = pages[frame["pageId"]].crop((x, y, x + frame["width"], y + frame["height"]))
    pivot_x = frame["pivot"]["x"] - frame["trim"]["x"]
    pivot_y = frame["pivot"]["y"] - frame["trim"]["y"]
    poses[f"{skin}-{palette}.png"] = (image, pivot_x, pivot_y)

# Pad each pose so the atlas foot pivot is at the same point in every preview.
half_width = max(max(x, image.width - x) for image, x, _ in poses.values())
above_feet = max(y for _, _, y in poses.values())
below_feet = max(image.height - y for image, _, y in poses.values())
for filename, (image, pivot_x, pivot_y) in poses.items():
    preview = Image.new("RGBA", (2 * half_width, above_feet + below_feet))
    preview.paste(image, (half_width - pivot_x, above_feet - pivot_y))
    preview.save(destination / filename, optimize=True)
