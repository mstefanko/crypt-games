import { STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import {
  ClampToEdgeWrapping, Color, DynamicDrawUsage, Euler, Group, InstancedBufferAttribute, Matrix4,
  LinearFilter, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Texture, Vector3,
} from "three";
import { PartInstances } from "./athlete-batch";
import { groundMark, type GroundLift } from "./timber-relief";

type Cue = "breath" | "charge" | "release" | "fire";
type AtlasClip = { row: number; frames: number; frameTicks: number; pivot: [number, number]; size: number };
export type AthleteAtlas = {
  texture: string; width: number; height: number; cell: number; clips: Record<Cue, AtlasClip>;
};
const cueKinds: readonly Cue[] = ["breath", "charge", "release", "fire"];

export function parseAthleteAtlas(value: unknown): AthleteAtlas {
  const atlas = value as AthleteAtlas | null;
  if (!atlas || atlas.texture !== "motion.png" || atlas.cell !== 24 || atlas.width !== 144 || atlas.height !== 96) {
    throw new Error("Invalid diorama motion texture metadata");
  }
  for (const name of cueKinds) {
    const clip = atlas.clips?.[name];
    if (!clip || !Number.isInteger(clip.row) || clip.row < 0 || clip.row >= atlas.height / atlas.cell ||
      clip.frames !== atlas.width / atlas.cell || !Number.isInteger(clip.frameTicks) || clip.frameTicks < 1 ||
      !Array.isArray(clip.pivot) || clip.pivot.length !== 2 ||
      clip.pivot.some(n => !Number.isFinite(n) || n < 0 || n > atlas.cell) ||
      !Number.isFinite(clip.size) || clip.size < 1 || clip.size > 32) {
      throw new Error(`Invalid diorama motion clip ${name}`);
    }
  }
  return atlas;
}

export async function loadAthleteAtlas(signal?: AbortSignal) {
  const base = `${import.meta.env.BASE_URL}assets/diorama/`;
  const response = await fetch(`${base}motion.json`, { signal });
  if (!response.ok) throw new Error("Unable to load the diorama motion atlas");
  const atlas = parseAthleteAtlas(await response.json());
  signal?.throwIfAborted();
  const image = new Image();
  const cancel = () => image.removeAttribute("src");
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    image.src = base + atlas.texture;
    await image.decode();
    signal?.throwIfAborted();
    if (image.naturalWidth !== atlas.width || image.naturalHeight !== atlas.height) {
      throw new Error("Diorama motion texture dimensions differ from its atlas");
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { atlas, texture };
}

export function motionFrame(clip: AtlasClip, age: number, loop: boolean, reduced: boolean) {
  if (!Number.isFinite(age) || age < 0 || !loop && age >= clip.frameTicks * clip.frames) return -1;
  return reduced ? 0 : Math.floor(age / clip.frameTicks) % clip.frames;
}

function makeShadowBatch(root: Group) {
  const material = new MeshBasicMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = "attribute float partAlpha; varying float coverage; varying vec2 point;\n" + shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ncoverage = partAlpha; point = uv * 2.0 - 1.0;");
    shader.fragmentShader = "varying float coverage; varying vec2 point;\n" + shader.fragmentShader
      .replace("#include <alphatest_fragment>", `float distanceToCentre = dot(point, point);
        float penumbra = 1.0 - smoothstep(.05, 1.0, distanceToCentre);
        diffuseColor.a *= coverage * penumbra * (.65 + .35 * penumbra);
        if (diffuseColor.a < 0.008) discard;
        #include <alphatest_fragment>`);
  };
  const batch = new PartInstances(root, new PlaneGeometry(), material, 64);
  batch.mesh.name = "athlete-shadow";
  batch.mesh.renderOrder = 1;
  return batch;
}

export class AthleteEffects {
  private readonly shade: PartInstances;
  private readonly sprites: PartInstances;
  private readonly frames: InstancedBufferAttribute;
  private readonly matrix = new Matrix4();
  private readonly local = new Matrix4();
  private readonly point = new Vector3();
  private readonly color = new Color();
  private readonly billboard = new Matrix4();
  private readonly viewRotation = new Euler();
  private readonly shadePitch = -Math.PI / 2;

  constructor(root: Group, private readonly atlas: AthleteAtlas, texture: Texture) {
    this.shade = makeShadowBatch(root);
    const geometry = new PlaneGeometry();
    this.frames = new InstancedBufferAttribute(new Float32Array(96 * 2), 2).setUsage(DynamicDrawUsage);
    geometry.setAttribute("tile", this.frames);
    const material = new MeshBasicMaterial({ map: texture, depthWrite: false, transparent: true, toneMapped: false });
    material.onBeforeCompile = shader => {
      shader.uniforms.tileSize = { value: { x: atlas.cell / atlas.width, y: atlas.cell / atlas.height } };
      shader.uniforms.halfTexel = { value: { x: .5 / atlas.width, y: .5 / atlas.height } };
      shader.vertexShader = `uniform vec2 tileSize; attribute vec2 tile; attribute float partAlpha;
        varying float coverage; varying vec2 tileOrigin;\n` +
        shader.vertexShader.replace("#include <uv_vertex>", `#include <uv_vertex>
          coverage = partAlpha;
          tileOrigin = tile * tileSize;
          #ifdef USE_MAP
          vMapUv = tileOrigin + vMapUv * tileSize;
          #endif`);
      shader.fragmentShader = `uniform vec2 tileSize, halfTexel;
        varying float coverage; varying vec2 tileOrigin;\n` + shader.fragmentShader
        .replace("#include <map_fragment>", `#ifdef USE_MAP
          // Keep linear filtering inside the current cell, including clipped edge pixels.
          vec2 uv = clamp(vMapUv, tileOrigin + halfTexel, tileOrigin + tileSize - halfTexel);
          diffuseColor *= texture2D(map, uv);
        #endif`)
        .replace("#include <alphatest_fragment>", "diffuseColor.a *= coverage;\n#include <alphatest_fragment>");
    };
    this.sprites = new PartInstances(root, geometry, material, 96);
    this.sprites.mesh.name = "athlete-cue";
    this.sprites.mesh.renderOrder = 2;
  }

  begin(basis = STANDARD_CAMERA) {
    this.billboard.makeRotationFromEuler(this.viewRotation.set(-basis.pitch, basis.turn, 0, "YXZ"));
    this.shade.reset();
    this.sprites.reset();
  }
  finish() {
    this.shade.finish();
    this.sprites.finish();
    if (this.sprites.mesh.count) {
      this.frames.clearUpdateRanges();
      this.frames.addUpdateRange(0, this.sprites.mesh.count * this.frames.itemSize);
      this.frames.needsUpdate = true;
    }
    return this.shade.dropped + this.sprites.dropped;
  }
  shadow(x: number, y: number, width: number, depth: number, lift: number, alpha: number, winter: boolean, ground?: GroundLift) {
    this.matrix.makeRotationX(this.shadePitch);
    this.local.makeScale(width, depth, 1);
    groundMark(this.matrix.multiply(this.local), this.point, x, y, ground ? .56 : .23, ground);
    this.color.setHex(winter ? 0x344974 : 0x0c1021);
    this.shade.push(this.matrix, this.color, alpha * Math.max(.18, 1 - lift / 72));
  }
  cue(kind: Cue, point: Vector3, age: number, alpha: number, loop: boolean, reduced: boolean, width = 1, rotation = 0) {
    const clip = this.atlas.clips[kind];
    const frame = motionFrame(clip, age, loop, reduced);
    if (frame < 0 || alpha <= 0) return;
    this.matrix.copy(this.billboard);
    this.local.makeRotationZ(rotation);
    this.matrix.multiply(this.local).setPosition(point);
    const size = clip.size;
    this.local.makeScale(size * width, size, 1).setPosition(
      (.5 - clip.pivot[0] / this.atlas.cell) * size * width,
      (clip.pivot[1] / this.atlas.cell - .5) * size, 0,
    );
    this.matrix.multiply(this.local);
    const index = this.sprites.push(this.matrix, this.color.setHex(0xffffff), alpha);
    if (index >= 0) this.frames.setXY(index, frame, this.atlas.height / this.atlas.cell - 1 - clip.row);
  }
}
