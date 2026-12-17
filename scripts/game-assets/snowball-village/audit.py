#!/usr/bin/env python3
"""Verify the fixture payload and summarize exported triangle winding."""
import argparse
import json
import math
from pathlib import Path
import struct
import subprocess

from convert import OUTPUT, owned_files, sha


def load_mesh(path):
    data = path.read_bytes()
    magic, version, size, length, json_type = struct.unpack_from("<4sIII4s", data)
    assert (magic, version, size, json_type) == (b"glTF", 2, len(data), b"JSON")
    doc = json.loads(data[20:20 + length])
    binary = data[28 + length:]
    return doc, binary


def read_accessor(doc, binary, index):
    spec = doc["accessors"][index]
    view = doc["bufferViews"][spec["bufferView"]]
    component = {5121: "B", 5123: "H", 5125: "I", 5126: "f"}[spec["componentType"]]
    fields = {"SCALAR": 1, "VEC3": 3}[spec["type"]]
    fmt = struct.Struct("<" + component * fields)
    start = view.get("byteOffset", 0) + spec.get("byteOffset", 0)
    stride = view.get("byteStride", fmt.size)
    return [fmt.unpack_from(binary, start + i * stride) for i in range(spec["count"])]


def winding(doc, binary):
    faces = {"agree": 0, "opposed": 0, "flatOrIndeterminate": 0}
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            assert primitive.get("mode", 4) == 4
            attrs = primitive["attributes"]
            positions = read_accessor(doc, binary, attrs["POSITION"])
            normals = read_accessor(doc, binary, attrs["NORMAL"])
            indices = (tuple(i for (i,) in read_accessor(doc, binary, primitive["indices"]))
                       if "indices" in primitive else range(len(positions)))
            for a, b, c in zip(indices[::3], indices[1::3], indices[2::3]):
                u = [x - y for x, y in zip(positions[b], positions[a])]
                v = [x - y for x, y in zip(positions[c], positions[a])]
                face = [u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]
                        for i in range(3)]
                normal = [sum(normals[j][i] for j in (a, b, c)) for i in range(3)]
                area = math.hypot(*face)
                dot = sum(x * y for x, y in zip(face, normal))
                label = "flatOrIndeterminate" if area <= 1e-10 or abs(dot) / area <= 1e-5 else (
                    "agree" if dot > 0 else "opposed")
                faces[label] += 1
    return faces


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    output = parser.parse_args().output
    manifest = json.loads((output / "manifest.json").read_text())
    for uri, entry in owned_files(manifest).items():
        if not entry:
            continue
        data = (output / uri).read_bytes()
        assert sha(data) == entry["sha256"] and len(data) == entry["bytes"], uri
        if uri.endswith(".webp"):
            dimensions = subprocess.check_output(
                ["magick", "identify", "-format", "%w %h", str(output / uri)], text=True)
            assert dimensions == f'{entry["width"]} {entry["height"]}', uri
    classic = json.loads((output / "classic.json").read_text())
    classic_hash = sha((output / classic["image"]).read_bytes())
    assert classic_hash == classic["sha256"]
    result = {"winding": {}, "classicSha256": classic_hash, "unusedSourceImages": manifest["unusedSourceImages"]}
    used = set()
    for name, entry in manifest["assets"].items():
        path = output / entry["uri"]
        doc, data = load_mesh(path)
        images = {image["uri"].removeprefix("../full/") for image in doc.get("images", [])}
        assert images == set(entry["textures"])
        assert len(doc.get("images", [])) == len({
            texture["extensions"]["EXT_texture_webp"]["source"] for texture in doc.get("textures", [])
        })
        used |= images
        counts = winding(doc, data)
        assert entry["triangles"] == sum(counts.values())
        result["winding"][name] = counts
    assert used == {entry["uri"] for entry in manifest["textures"].values()}
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
