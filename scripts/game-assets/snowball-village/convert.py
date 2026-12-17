#!/usr/bin/env python3
"""Convert an allowlisted selection of the owned Quaternius archive."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
LOCK = HERE / "sources.lock.json"
VILLAGE = "Medieval/Medieval Village MegaKit[Standard] - Jan 2025"
PROPS = "Medieval/Fantasy Props MegaKit[Standard] - June 2025"
NATURE = "Nature/Ultimate Nature Pack - Jun 2019"
PACKS = {
    VILLAGE: "License_Standard.txt",
    PROPS: "License_Standard.txt",
    NATURE: "License.txt",
}
SELECTION = {
    VILLAGE: ("glTF", {
        "wall": "Wall_Plaster_Straight", "doorway": "Wall_Plaster_Door_Flat",
        "door-trim": "DoorFrame_Flat_WoodDark", "window-wall": "Wall_Plaster_Window_Wide_Flat",
        "window": "Window_Wide_Flat1", "floor": "Floor_WoodDark", "roof": "Roof_RoundTiles_8x8",
        "gable": "Roof_Front_Brick8", "stair": "Stairs_Exterior_Straight", "balcony": "Balcony_Cross_Straight",
        "chimney": "Prop_Chimney",
    }),
    PROPS: ("Exports/glTF", {
        "stall": "Stall_Empty", "barrel": "Barrel", "lantern": "Lantern_Wall", "stool": "Stool",
    }),
    NATURE: ("FBX", {"pine": "PineTree_Snow_1", "rock": "Rock_Snow_1", "log": "WoodLog_Snow"}),
}
PROFILES = {"full": 480, "mobile": 256}
OUTPUT = REPO / "apps/cryptball/tests/village-art/assets"
ENCODING = {
    "sRGB": ["-q", "83", "-sharp_yuv"],
    "linear": ["-lossless", "-z", "6"],
}


def version(*command):
    return subprocess.check_output(command, text=True, cwd=HERE).splitlines()[0]


def owned_files(manifest):
    paths = {"manifest.json": {}}
    for key, entry in manifest["assets"].items():
        uri = f"models/{key}.glb"
        if not re.fullmatch(r"models/[a-z][a-z-]*\.glb", uri) or entry["uri"] != uri:
            raise ValueError(f"Unexpected model output: {uri}")
        paths[uri] = entry
    for key, entry in manifest["textures"].items():
        uri = f"textures/{key}.webp"
        if not re.fullmatch(r"textures/(sRGB|linear)-[0-9a-f]{16}\.webp", uri) or entry["uri"] != uri:
            raise ValueError(f"Unexpected texture output: {uri}")
        for profile, metadata in entry["profiles"].items():
            if profile not in PROFILES:
                raise ValueError(f"Unexpected output profile: {profile}")
            paths[f"{profile}/{uri}"] = metadata
    return paths


def replace_file(source, target):
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        path = Path(temp.name)
        try:
            with source.open("rb") as original:
                shutil.copyfileobj(original, temp)
            temp.close()
            path.chmod(0o644)
            path.replace(target)
        finally:
            path.unlink(missing_ok=True)


def install(work, output):
    manifest = output / "manifest.json"
    old = owned_files(json.loads(manifest.read_text())) if manifest.exists() else {}
    new = owned_files(json.loads((work / "manifest.json").read_text()))
    for uri in old.keys() | new.keys():
        target = output / uri
        if target.resolve() != output.resolve() / uri:
            raise ValueError(f"Refusing symlinked output: {target}")
        if not target.exists() or uri == "manifest.json":
            continue
        if uri in new and sha(target.read_bytes()) == new[uri].get("sha256"):
            continue
        prior = old.get(uri)
        # Version 1 texture records had sizes only. Their filenames include
        # the source content hash and the converter can safely migrate them.
        if not prior or target.stat().st_size != prior["bytes"] or (
                prior.get("sha256") and sha(target.read_bytes()) != prior["sha256"]):
            raise ValueError(f"Refusing to replace or remove an unverified file: {target}")
    for uri in sorted(new.keys() - {"manifest.json"}):
        target = output / uri
        target.parent.mkdir(parents=True, exist_ok=True)
        replace_file(work / uri, target)
    for uri in old.keys() - new.keys():
        (output / uri).unlink(missing_ok=True)
    replace_file(work / "manifest.json", manifest)



def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")


def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Texture source must be PNG")
    return struct.unpack_from(">II", data, 16)


class Conversion:
    def __init__(self, archive, output):
        self.archive = archive
        self.output = output
        self.inputs = {}
        self.textures = {}
        self.assets = {}
        self.unused_images = {}

    def read(self, path):
        data = self.archive.read(path)
        self.inputs[path] = sha(data)
        return data

    def texture(self, source, color_space):
        data = self.read(source)
        identity = f"{color_space}-{sha(data)[:16]}"
        if identity in self.textures:
            return self.textures[identity]
        texture = {"uri": f"textures/{identity}.webp", "colorSpace": color_space, "profiles": {}}
        self.textures[identity] = texture
        w, h = png_size(data)
        for profile, limit in PROFILES.items():
            ratio = min(1, limit / max(w, h))
            width, height = max(1, round(w * ratio)), max(1, round(h * ratio))
            target = self.output / profile / texture["uri"]
            target.parent.mkdir(parents=True, exist_ok=True)
            # Keep data maps in their numeric channels. Lossless WebP avoids
            # chroma subsampling and normal seams. Color maps may be lossy.
            compression = ENCODING[color_space]
            subprocess.run(["cwebp", "-quiet", "-metadata", "none", "-resize",
                            str(width), str(height), *compression, "-o", str(target), "--", "-"],
                           input=data, check=True)
            texture["profiles"][profile] = {
                "width": width, "height": height, "bytes": target.stat().st_size,
                "sha256": sha(target.read_bytes()),
            }
        return texture

    def gltf(self, key, source):
        raw = self.read(source)
        doc = json.loads(raw)
        parent = PurePosixPath(source).parent
        buffers = doc["buffers"]
        if len(buffers) != 1 or len(doc["nodes"]) != 1 or set(doc["nodes"][0]) != {"name", "mesh"}:
            raise ValueError(f"Unsupported source layout: {source}")
        binary = self.read(str(parent / buffers[0].pop("uri")))
        uses = {}
        used_texture_indices = set()

        def use(field, color_space):
            if field is not None:
                used_texture_indices.add(field["index"])
                image = doc["textures"][field["index"]]["source"]
                earlier = uses.setdefault(image, color_space)
                if earlier != color_space:
                    raise ValueError(f"Image has conflicting color spaces: {source}")

        for material in doc["materials"]:
            pbr = material.get("pbrMetallicRoughness", {})
            use(pbr.get("baseColorTexture"), "sRGB")
            use(pbr.get("metallicRoughnessTexture"), "linear")
            use(material.get("normalTexture"), "linear")
            use(material.get("occlusionTexture"), "linear")
            use(material.get("emissiveTexture"), "sRGB")
        textures = []
        images = []
        image_indices = {}
        # The locked exports use every texture descriptor. Fail if a source
        # revision adds an unreferenced descriptor before converting it.
        if used_texture_indices != set(range(len(doc["textures"]))):
            raise ValueError(f"Unexpected unreferenced texture descriptor: {source}")
        for index, image in enumerate(doc["images"]):
            uri = image["uri"]
            if PurePosixPath(uri).name != uri:
                raise ValueError(f"Unexpected linked texture: {uri}")
            if index not in uses:
                self.unused_images.setdefault(key, []).append(uri)
                continue
            image_indices[index] = len(images)
            images.append(image)
            texture = self.texture(str(parent / uri), uses[index])
            image["uri"] = "../full/" + texture["uri"]
            textures.append(texture["uri"])
        doc["images"] = images
        for texture in doc["textures"]:
            texture.setdefault("extensions", {})["EXT_texture_webp"] = {
                "source": image_indices[texture.pop("source")],
            }
        for field in ("extensionsUsed", "extensionsRequired"):
            doc.setdefault(field, []).append("EXT_texture_webp")

        positions = [doc["accessors"][p["attributes"]["POSITION"]]
                     for mesh in doc["meshes"] for p in mesh["primitives"]]
        bounds = [[fn(a[label][axis] for a in positions) for axis in range(3)]
                  for label, fn in (("min", min), ("max", max))]
        triangles = sum(doc["accessors"][p["indices"]]["count"] // 3
                        for mesh in doc["meshes"] for p in mesh["primitives"])
        self.emit(key, source, doc, binary, bounds, triangles, textures, "authored node origin")

    def fbx(self, key, source):
        with tempfile.TemporaryDirectory(prefix="village-fbx-") as work:
            path = Path(work) / PurePosixPath(source).name
            path.write_bytes(self.read(source))
            parsed = json.loads(subprocess.check_output(["node", str(HERE / "nature.mjs"), str(path)]))
        binary = io.BytesIO()
        views, accessors, primitives, materials = [], [], [], []
        total = 0
        for item in parsed["primitives"]:
            fields = {}
            for label, attr in (("POSITION", "positions"), ("NORMAL", "normals")):
                values = item[attr]
                views.append({"buffer": 0, "byteOffset": binary.tell(), "byteLength": len(values) * 4,
                              "target": 34962})
                binary.write(struct.pack(f"<{len(values)}f", *values))
                accessor = {"bufferView": len(views) - 1, "componentType": 5126,
                            "type": "VEC3", "count": len(values) // 3}
                if label == "POSITION":
                    accessor.update({name: [fn(values[i::3]) for i in range(3)]
                                     for name, fn in (("min", min), ("max", max))})
                    total += len(values) // 9
                fields[label] = len(accessors)
                accessors.append(accessor)
            color = item["color"]
            materials.append({"name": item["name"], "pbrMetallicRoughness": {
                "baseColorFactor": [color["r"], color["g"], color["b"], 1],
                "metallicFactor": 0, "roughnessFactor": .91,
            }})
            primitives.append({"attributes": fields, "material": len(materials) - 1})
        doc = {
            "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
            "nodes": [{"name": key, "mesh": 0}], "meshes": [{"primitives": primitives}],
            "materials": materials, "accessors": accessors, "bufferViews": views,
            "buffers": [{"byteLength": binary.tell()}],
        }
        self.emit(key, source, doc, binary.getvalue(), parsed["bounds"], total, [], "Y rebased to ground")

    def emit(self, key, source, doc, binary, bounds, triangles, textures, pivot):
        doc["asset"]["generator"] = "Cryptball Snowball Village converter"
        encoded = json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()
        encoded += b" " * (-len(encoded) % 4)
        binary += b"\0" * (-len(binary) % 4)
        glb = struct.pack("<4sII", b"glTF", 2, 28 + len(encoded) + len(binary))
        glb += struct.pack("<I4s", len(encoded), b"JSON") + encoded
        glb += struct.pack("<I4s", len(binary), b"BIN\0") + binary
        path = self.output / "models" / f"{key}.glb"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(glb)
        self.assets[key] = {
            "uri": f"models/{key}.glb", "sha256": sha(glb), "bytes": len(glb),
            "source": source, "sourceSha256": self.inputs[source], "pivot": {
                "origin": [0, 0, 0], "policy": pivot,
            }, "bounds": bounds, "triangles": triangles, "textures": textures,
            "author": "Quaternius", "license": "CC0-1.0", "upAxis": "+Y", "unit": "metre",
        }

    def run(self):
        archive_license = self.read("License.txt")
        if b"CC0 1.0" not in archive_license:
            raise ValueError("Expected CC0 archive declaration")
        licenses = {"archive": {"source": "License.txt", "sha256": sha(archive_license), "identifier": "CC0-1.0"}}
        for pack, (directory, assets) in SELECTION.items():
            license_path = f"{pack}/{PACKS[pack]}"
            data = self.read(license_path)
            if b"CC0 1.0" not in data:
                raise ValueError(f"Expected CC0 license in {license_path}")
            licenses[pack] = {"source": license_path, "sha256": sha(data), "identifier": "CC0-1.0"}
            for key, name in assets.items():
                root = f"{pack}/{directory}/{name}"
                if directory == "FBX":
                    self.fbx(key, root + ".fbx")
                else:
                    self.gltf(key, root + ".gltf")
        write_json(self.output / "manifest.json", {
            "version": 2,
            "tools": {"python": platform.python_version(), "node": version("node", "--version"),
                      "three": version("node", "--input-type=module", "-e",
                                       'import { REVISION } from "three"; console.log(REVISION)'),
                      "cwebp": version("cwebp", "-version")},
            "settings": {"cwebp": ENCODING, "metadata": "none", "resize": "fit without enlargement",
                         "nature": "FBXLoader, world transform, ground rebase, centimetres to metres",
                         "winding": "Preserve glTF indices and FBX loader order; reject reflected FBX transforms"},
            "unusedSourceImages": self.unused_images, "assets": self.assets, "licenses": licenses,
            "textures": self.textures, "profiles": PROFILES,
            "ownership": "One presentation owner per scene. Shared by clones/instances and disposed once.",
        })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--record-source-lock", action="store_true", help="Intentional source selection update")
    args = parser.parse_args()
    source = args.source_dir / "All in One - Quaternius[Patreon].zip"
    with zipfile.ZipFile(source) as archive, tempfile.TemporaryDirectory(prefix="village-convert-") as work:
        work = Path(work)
        converter = Conversion(archive, work)
        converter.run()
        lock = {"archive": source.name, "files": converter.inputs}
        if args.record_source_lock:
            write_json(LOCK, lock)
        elif lock != json.loads(LOCK.read_text()):
            raise ValueError("Quaternius inputs differ from sources.lock.json")
        install(work, args.output)
    print(f"{len(converter.assets)} models and {len(converter.textures)} unique textures per profile")


if __name__ == "__main__":
    main()
