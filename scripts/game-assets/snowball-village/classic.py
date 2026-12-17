#!/usr/bin/env python3
"""Extract the fixture's existing Classic frames at native resolution."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import tempfile

from convert import OUTPUT, replace_file, version

ROOT = Path(__file__).resolve().parents[3] / "apps/cryptball/public/assets"
APPEARANCES = {
    "knight": "silver", "keeper": "ember", "groundskeeper": "ivory", "cowboy": "ember",
    "pilot": "silver", "gentleman": "ivory", "witch": "rose", "captain": "ember",
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atlas", type=Path, default=ROOT / "snowball")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    upstream = args.atlas / "manifest.json"
    src = json.loads(upstream.read_text())
    extracted = {"version": 2, "clips": {}, "frames": {}, "image": "classic.webp",
                 "source": {"recipe": src["recipeId"], "manifestSha256": digest(upstream),
                            "licenseFileSha256": digest(args.atlas / "LICENSES.txt"), "pages": {}}}
    extracted["tools"] = {"python": platform.python_version(), "magick": version("magick", "-version"),
                          "cwebp": version("cwebp", "-version")}
    extracted["settings"] = {"cell": [64, 64], "columns": 5, "cwebp": ["-lossless", "-z", "6", "-metadata", "none"]}
    extracted["source"]["license"] = "apps/cryptball/public/assets/snowball/LICENSES.txt"
    manifest = args.output / "classic.json"
    image = args.output / "classic.webp"
    if any(path.is_symlink() for path in (manifest, image)):
        raise ValueError("Refusing symlinked Classic outputs")
    if manifest.exists() or image.exists():
        old = json.loads(manifest.read_text())
        if old["image"] != image.name or old["sha256"] != digest(image):
            raise ValueError("Classic outputs differ from their previous manifest")
    args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="village-classic-") as tmp:
        work = Path(tmp)
        files = []
        for skin, uniform in APPEARANCES.items():
            actions = ("idle", "run") if skin in ("knight", "keeper") else ("idle",)
            for action in actions:
                clip = f"winter.{skin}.{uniform}.{action}.E"
                extracted["clips"][clip] = src["clips"][clip]
                for key in src["clips"][clip]:
                    if key in extracted["frames"]:
                        continue
                    frame = src["frames"][key]
                    page = src["pages"][frame["pageId"]]
                    path = args.atlas / page
                    if page not in extracted["source"]["pages"]:
                        extracted["source"]["pages"][page] = digest(path)
                    x, y, w, h = (frame[field] for field in ("x", "y", "width", "height"))
                    if w > 64 or h > 64:
                        raise ValueError(f"Classic frame too large for 64px cell: {key}")
                    cell = work / f"{len(files):02d}.png"
                    subprocess.run(["magick", str(path), "-crop", f"{w}x{h}+{x}+{y}", "+repage",
                                    "-background", "none", "-gravity", "northwest", "-extent", "64x64",
                                    str(cell)], check=True)
                    extracted["frames"][key] = {**frame, "x": len(files) % 5 * 64,
                                                  "y": len(files) // 5 * 64, "pageId": "0"}
                    files.append(cell)
        composite = work / "classic.png"
        subprocess.run(["magick", "montage", *map(str, files), "-tile", "5x", "-geometry", "+0+0",
                        "-background", "none", str(composite)], check=True)
        subprocess.run(["cwebp", "-quiet", "-lossless", "-z", "6", "-metadata", "none", "-o",
                        str(work / image.name), str(composite)], check=True)
        extracted["sha256"] = digest(work / image.name)
        (work / manifest.name).write_text(json.dumps(extracted, indent=2, sort_keys=True) + "\n")
        replace_file(work / image.name, image)
        replace_file(work / manifest.name, manifest)
    print(f"{len(files)} native Classic frames")


if __name__ == "__main__":
    main()
