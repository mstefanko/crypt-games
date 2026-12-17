import { readFileSync } from "node:fs";
import { Box3, SRGBColorSpace, Vector3 } from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

// FBXLoader resolves the source axis transform and centimetres. Rebase Y
// to the contact plane, preserving the authored lateral pivot and winding.
const src = readFileSync(process.argv[2]);
const scene = new FBXLoader().parse(Uint8Array.from(src).buffer, "");
scene.updateMatrixWorld(true);
const bottom = new Box3().setFromObject(scene).min.y;
const meshes = [];
scene.traverse(mesh => {
  if (!mesh.isMesh) return;
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
    .translate(0, -bottom, 0).scale(.01, .01, .01);
  const { normal, position } = geometry.attributes;
  if (geometry.index || mesh.matrixWorld.determinant() <= 0) throw Error("Unexpected Nature topology");
  const materials = [mesh.material].flat();
  const point = new Vector3();
  const bounds = new Box3().setFromBufferAttribute(position);
  const primitives = materials.flatMap((material, index) => {
    const partitions = geometry.groups.filter(group => group.materialIndex === index);
    if (!partitions.length) return [];
    const positions = [], normals = [];
    for (const { start, count } of partitions) {
      for (let i = start; i < start + count; i++) {
        positions.push(...point.fromBufferAttribute(position, i).toArray());
        normals.push(...point.fromBufferAttribute(normal, i).normalize().toArray());
      }
    }
    // FBXLoader treats FBX diffuse RGB as sRGB. These exports authored the
    // channels as linear Blender diffuse, so preserve that linear intent.
    return [{ positions, normals, color: material.color.getRGB({}, SRGBColorSpace),
      name: material.name }];
  });
  meshes.push({ primitives, bounds: [bounds.min.toArray(), bounds.max.toArray()] });
});
if (meshes.length !== 1) throw Error("Expected one Nature mesh");
process.stdout.write(JSON.stringify(meshes[0]));
