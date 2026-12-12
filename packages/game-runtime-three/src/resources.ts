import { BatchedMesh, BufferGeometry, Material, Scene, ShaderMaterial, SkinnedMesh, Texture, Uniform } from "three";
import type { Object3D } from "three";

/** Release resources owned by the tree. Shared resources within it are released once. */
export function disposeTree(root: Object3D): void {
  const resources = new Set<{ dispose(): void }>();
  const visitedUniforms = new Set<object>();

  function collectUniformTextures(value: unknown): void {
    if (value instanceof Texture) {
      resources.add(value);
      return;
    }
    if (typeof value !== "object" || value === null || visitedUniforms.has(value)) return;
    if (!(value instanceof Uniform) && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null) return;
    visitedUniforms.add(value);
    for (const child of Object.values(value)) collectUniformTextures(child);
  }

  function collectMaterial(material: Material): void {
    if (resources.has(material)) return;
    resources.add(material);
    for (const value of Object.values(material)) {
      if (value instanceof Texture) resources.add(value);
    }
    if (material instanceof ShaderMaterial) {
      collectUniformTextures(material.uniforms);
      for (const group of material.uniformsGroups) resources.add(group);
    }
  }

  root.traverse(object => {
    resources.add(object);
    // BatchedMesh owns and disposes its merged geometry.
    if (!(object instanceof BatchedMesh) && "geometry" in object && object.geometry instanceof BufferGeometry) {
      resources.add(object.geometry);
    }
    if ("material" in object) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof Material) collectMaterial(material);
      }
    }
    if (object.customDepthMaterial) collectMaterial(object.customDepthMaterial);
    if (object.customDistanceMaterial) collectMaterial(object.customDistanceMaterial);
    if (object instanceof SkinnedMesh && object.skeleton) resources.add(object.skeleton);
    if (object instanceof Scene) {
      if (object.background instanceof Texture) resources.add(object.background);
      if (object.environment) resources.add(object.environment);
      if (object.overrideMaterial) collectMaterial(object.overrideMaterial);
    }
  });
  for (const resource of resources) resource.dispose();
}
