import { disposeTree } from "@onepage/game-runtime-three";
import { DoubleSide, Group, Loader, LoadingManager, Mesh, Texture, Vector3, type MeshStandardMaterial } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { lodgeAsset } from "../snowball-lodge-layout";
import type { Point } from "./winter-mesh";

type Vec = readonly [number, number, number];
const modelIds = ["wall", "window", "door-trim", "floor", "roof", "chimney", "log"] as const;
const timberModelIds = ["stall", "rock", "pine", "barrel"] as const;
type ModelId = typeof modelIds[number] | typeof timberModelIds[number];
type Model = { uri: string; bounds: readonly [Vec, Vec] };
type Manifest = { models: Record<ModelId, Model>; textures: Record<string, unknown>; textureProfile: string };

class KitTextures extends Loader<Texture<ImageBitmap>> {
  constructor(private readonly bitmaps: ReadonlyMap<string, ImageBitmap>) { super(); }

  override load(url: string, onLoad?: (texture: Texture<ImageBitmap>) => void, _onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void) {
    const bitmap = this.bitmaps.get(url.split("/").at(-1)!);
    if (!bitmap) {
      onError?.(Error(`Missing lodge texture ${url}`));
      return;
    }
    const texture = new Texture(bitmap);
    texture.needsUpdate = true;
    onLoad?.(texture);
  }
}

export type KitPlacement = {
  x: number; y: number; width: number; depth: number; height: number; base?: number; angle?: number;
};

export class LodgeKit {
  private readonly source = new Group();
  private readonly models = new Map<ModelId, Group>();
  private attached = false;

  private constructor(private readonly manifest: Manifest, private readonly bitmaps: Map<string, ImageBitmap>) {}

  static async load(signal?: AbortSignal, timber = false) {
    if (timber) {
      const kit = await this.loadManifest("timber-pass.json", [...modelIds, ...timberModelIds], signal);
      if (kit) return kit;
    }
    return this.loadManifest("manifest.json", modelIds, signal);
  }

  private static async loadManifest(path: string, ids: readonly ModelId[], signal?: AbortSignal) {
    let kit: LodgeKit | undefined;
    try {
      const manifest: Manifest = await (await lodgeAsset(path, signal)).json();
      if (manifest.textureProfile !== "mobile" || !manifest.textures ||
          ids.some(id => manifest.models?.[id]?.uri !== `models/${id}.glb`))
        throw Error("Invalid Lodge manifest");
      const bitmaps = new Map<string, ImageBitmap>();
      kit = new LodgeKit(manifest, bitmaps);
      const manager = new LoadingManager().addHandler(/\.webp$/, new KitTextures(bitmaps));
      const loader = new GLTFLoader(manager);
      const models = ids.map(async id =>
        [id, await (await lodgeAsset(manifest.models[id].uri, signal)).arrayBuffer()] as const);
      const textures = Object.keys(manifest.textures).map(async id => {
        if (!/^(?:sRGB|linear)-[a-f0-9]+$/.test(id)) throw Error("Invalid Lodge texture path");
        const response = await lodgeAsset(`${manifest.textureProfile}/textures/${id}.webp`, signal);
        const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
        if (signal?.aborted) {
          bitmap.close();
          signal.throwIfAborted();
        }
        bitmaps.set(`${id}.webp`, bitmap);
      });
      const [modelResults, textureResults] = await Promise.all([Promise.allSettled(models), Promise.allSettled(textures)]);
      signal?.throwIfAborted();
      if (textureResults.some(result => result.status === "rejected")) throw Error("Lodge textures failed");
      const scenes = await Promise.allSettled(modelResults.map(async result => {
        if (result.status === "rejected") throw result.reason;
        const [id, bytes] = result.value;
        const { scene, parser } = await loader.parseAsync(bytes, "");
        kit!.source.add(scene);
        for (const image of (parser.json.images ?? []) as { uri: string }[]) {
          if (!bitmaps.has(image.uri.split("/").at(-1)!)) throw Error("Incomplete Lodge textures");
        }
        scene.updateMatrixWorld(true);
        kit!.models.set(id, scene);
      }));
      signal?.throwIfAborted();
      if (scenes.some(result => result.status === "rejected")) throw Error("Lodge models failed");
      kit.dedupeTextures();
      return kit;
    } catch (error) {
      kit?.dispose();
      if (signal?.aborted) throw error;
    }
  }

  has(id: ModelId) { return this.models.has(id); }

  private dedupeTextures() {
    const shared = new Map<string, Texture>();
    this.source.traverse(object => {
      if (!(object instanceof Mesh)) return;
      for (const material of [object.material].flat() as MeshStandardMaterial[]) {
        const slots = material as unknown as Record<string, unknown>;
        for (const [slot, texture] of Object.entries(slots)) {
          if (!(texture instanceof Texture)) continue;
          const file = [...this.bitmaps.entries()].find(([, bitmap]) => bitmap === texture.image)?.[0];
          const key = JSON.stringify([file, texture.colorSpace, texture.channel, texture.wrapS, texture.wrapT,
            texture.magFilter, texture.minFilter, texture.offset, texture.repeat, texture.rotation]);
          const existing = shared.get(key);
          if (existing && existing !== texture) {
            slots[slot] = existing;
            texture.dispose();
          } else shared.set(key, texture);
        }
      }
    });
  }

  attach(parent: Group) {
    this.source.visible = false;
    parent.add(this.source);
    this.attached = true;
  }

  dispose() {
    if (!this.attached) disposeTree(this.source);
    for (const bitmap of this.bitmaps.values()) bitmap.close();
    this.bitmaps.clear();
    this.models.clear();
  }

  place(parent: Group, id: ModelId, dimensions: KitPlacement, project: (p: Point) => Point,
    style?: (material: MeshStandardMaterial) => void) {
    const source = this.models.get(id)!;
    const [lo, hi] = this.manifest.models[id].bounds;
    const angle = dimensions.angle ?? 0;
    const sin = Math.round(Math.sin(angle)), cos = Math.round(Math.cos(angle));
    const along = cos ? dimensions.width : dimensions.depth;
    const across = cos ? dimensions.depth : dimensions.width;
    const rotated = new Vector3();
    const materials = new Map<MeshStandardMaterial, MeshStandardMaterial>();
    source.traverse(object => {
      if (!(object instanceof Mesh)) return;
      const geometry = object.geometry.clone().applyMatrix4(object.matrixWorld);
      const vertices = geometry.getAttribute("position");
      for (let i = 0; i < vertices.count; i++) {
        rotated.fromBufferAttribute(vertices, i);
        const x = ((rotated.x - lo[0]) / (hi[0] - lo[0]) - .5) * along;
        const y = ((rotated.z - lo[2]) / (hi[2] - lo[2]) - .5) * across;
        const height = (dimensions.base ?? 0) + (rotated.y - lo[1]) / (hi[1] - lo[1]) * dimensions.height;
        vertices.setXYZ(i, ...project([dimensions.x + cos * x + sin * y, dimensions.y - sin * x + cos * y, height]));
      }
      geometry.computeVertexNormals();
      geometry.boundingBox = null;
      geometry.boundingSphere = null;
      const original = object.material as MeshStandardMaterial;
      let material = materials.get(original);
      if (!material) {
        material = original.clone();
        material.side = DoubleSide;
        material.metalness *= .16;
        material.roughness = .86;
        style?.(material);
        materials.set(original, material);
      }
      const mesh = new Mesh(geometry, material);
      mesh.name = id;
      mesh.userData.kitBatch = `${id}/${original.name}`;
      parent.add(mesh);
    });
  }

  batch(parent: Group) {
    const batches = new Map<string, Mesh[]>();
    for (const child of parent.children) {
      if (!(child instanceof Mesh) || !child.userData.kitBatch) continue;
      const key = child.userData.kitBatch as string;
      const meshes = batches.get(key) ?? [];
      meshes.push(child);
      batches.set(key, meshes);
    }
    for (const meshes of batches.values()) {
      if (meshes.length < 2) continue;
      const geometry = mergeGeometries(meshes.map(mesh => mesh.geometry));
      if (!geometry) continue;
      const first = meshes[0]!;
      const merged = new Mesh(geometry, first.material);
      merged.name = first.name;
      parent.add(merged);
      for (const mesh of meshes) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        if (mesh !== first && mesh.material !== first.material) (mesh.material as MeshStandardMaterial).dispose();
      }
    }
  }
}
