"""Build all eight Blender sources, or pass one or more skin names.
uv run --no-project --python 3.13 --with bpy==5.2.4 --with pillow==13.0.0 scripts/game-assets/alpine/build.py
Then run node scripts/game-assets/export-uniforms.mjs
Use --output-root DIR to build into a separate tree with the same paths.
"""
import argparse
import subprocess
import sys
from pathlib import Path

skins = ("knight", "keeper", "groundskeeper", "cowboy", "pilot", "gentleman", "witch", "captain")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--output-root', type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument('skins', nargs='*', metavar='SKIN')
    args = parser.parse_args()
    names = args.skins or skins
    for name in names:
        if name not in skins:
            parser.error(f'unknown Alpine character: {name}')
    # Each source gets a fresh Blender database and paint palette.
    for name in names:
        subprocess.run([sys.executable, Path(__file__).with_name('export.py'), name,
                        args.output_root.resolve()], check=True)
