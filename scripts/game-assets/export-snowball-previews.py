"""Export the three-quarter idle poses for the Snowball character selector."""
import json
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parents[2] / "apps/cryptball/public/assets/snowball"
atlas = json.loads((root / "manifest.json").read_text())
destination = root / "select"
destination.mkdir(exist_ok=True)
pages = {key: Image.open(root / filename) for key, filename in atlas["pages"].items()}
for clip, frame_ids in atlas["clips"].items():
    if not clip.endswith(".idle.SE"):
        continue
    _, skin, palette, _, _ = clip.split(".")
    frame = atlas["frames"][frame_ids[0]]
    x, y = frame["x"], frame["y"]
    image = pages[frame["pageId"]].crop((x, y, x + frame["width"], y + frame["height"]))
    image.save(destination / f"{skin}-{palette}.png", optimize=True)
