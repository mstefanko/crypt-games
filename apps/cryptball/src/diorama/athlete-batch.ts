import {
  BoxGeometry, Color, CylinderGeometry, DynamicDrawUsage, Euler, ExtrudeGeometry,
  Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshLambertMaterial, Quaternion, Shape, Vector3,
  type BufferGeometry, type Material,
} from "three";
import { SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS } from "../../sim/modes/snowball/spec";
import { feltBrimGeometry, tailoredGeometry } from "./athlete-sculpt";
import type { PoseBounds } from "./pose-bounds";

type Solid = "bevel" | "box" | "gem" | "round" | "disc" | "pentagon" | "cone" | "tailored" | "brim";
const solidGeometry: Record<Solid, () => BufferGeometry> = {
  bevel: () => {
    const shape = new Shape();
    shape.moveTo(-.41, -.34);
    for (const [x, y] of [[-.34, -.41], [.34, -.41], [.41, -.34], [.41, .34],
      [.34, .41], [-.34, .41], [-.41, .34]]) shape.lineTo(x, y);
    // Flat faces and hard bevels catch the rim light.
    shape.closePath();
    const geometry = new ExtrudeGeometry(shape, {
      depth: .82, steps: 1, bevelEnabled: true, bevelThickness: .09,
      bevelSize: .09, bevelSegments: 1, curveSegments: 1,
    });
    geometry.translate(0, 0, -.41);
    return geometry;
  },
  box: () => new BoxGeometry(),
  gem: () => new IcosahedronGeometry(.5, 0),
  round: () => new IcosahedronGeometry(.5, 1),
  disc: () => new CylinderGeometry(.5, .5, 1, 12, 1),
  pentagon: () => new CylinderGeometry(.5, .5, 1, 5, 1),
  cone: () => new CylinderGeometry(.15, .5, 1, 7, 1),
  tailored: tailoredGeometry,
  brim: feltBrimGeometry,
};

function solidMaterial(unlit = false, vertexColors = false) {
  const material = unlit ? new MeshBasicMaterial() : new MeshLambertMaterial({ vertexColors });
  // Ordered coverage lets translucent knocked-out athletes and reconciliation
  // corrections retain per-pixel depth with opaque, shared geometry.
  material.onBeforeCompile = shader => {
    shader.vertexShader = "attribute float partAlpha; varying float vPartAlpha;\n" + shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPartAlpha = partAlpha;");
    shader.fragmentShader = "varying float vPartAlpha;\n" + shader.fragmentShader.replace(
      "#include <alphatest_fragment>",
      `#include <alphatest_fragment>
      vec2 pixel = floor(gl_FragCoord.xy);
      vec2 p0 = mod(pixel, 2.0);
      vec2 p1 = mod(floor(pixel * 0.5), 2.0);
      float lo = 2.0 * p0.x + 3.0 * p0.y - 4.0 * p0.x * p0.y;
      float hi = 2.0 * p1.x + 3.0 * p1.y - 4.0 * p1.x * p1.y;
      if (vPartAlpha < (4.0 * lo + hi + 0.5) / 16.0) discard;`,
    );
  };
  return material;
}

export class PartInstances {
  readonly mesh: InstancedMesh;
  readonly opacity: InstancedBufferAttribute;
  dropped = 0;
  constructor(root: Group, geometry: BufferGeometry, material: Material, capacity: number) {
    this.opacity = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute("partAlpha", this.opacity);
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Allocate on the first (warm-up) frame, even when this batch is empty.
    this.mesh.setColorAt(0, new Color());
    this.mesh.instanceColor?.setUsage(DynamicDrawUsage);
    root.add(this.mesh);
  }
  push(matrix: Matrix4, color: Color, alpha: number) {
    if (this.mesh.count >= this.opacity.count) {
      this.dropped++;
      return -1;
    }
    const index = this.mesh.count++;
    this.mesh.setMatrixAt(index, matrix);
    this.mesh.setColorAt(index, color);
    this.opacity.setX(index, alpha);
    return index;
  }
  reset() {
    this.mesh.count = 0;
    this.dropped = 0;
  }
  finish() {
    if (!this.mesh.count) return;
    for (const attribute of [this.mesh.instanceMatrix, this.mesh.instanceColor!, this.opacity]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.mesh.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

export class AthleteBatch {
  readonly root = new Group();
  private readonly batches: Record<Solid, PartInstances>;
  private readonly light: PartInstances;
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly scale = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly euler = new Euler();
  private readonly color = new Color();
  private readonly white = new Color(0xd1f2ff);
  private readonly direction = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  bounds?: PoseBounds;
  alpha = 1;
  flash = false;

  constructor() {
    this.root.name = "athletes-and-projectiles";
    const material = solidMaterial();
    const carved = solidMaterial(false, true);
    this.batches = {
      bevel: new PartInstances(this.root, solidGeometry.bevel(), material, 640),
      box: new PartInstances(this.root, solidGeometry.box(), material, 400),
      gem: new PartInstances(this.root, solidGeometry.gem(), material, 224),
      round: new PartInstances(this.root, solidGeometry.round(), material, 100),
      disc: new PartInstances(this.root, solidGeometry.disc(), material, 180),
      pentagon: new PartInstances(this.root, solidGeometry.pentagon(), material, 36),
      cone: new PartInstances(this.root, solidGeometry.cone(), material, 32),
      tailored: new PartInstances(this.root, solidGeometry.tailored(), carved, SNOWBALL_SEATS * 20),
      brim: new PartInstances(this.root, solidGeometry.brim(), carved, SNOWBALL_SEATS),
    };
    for (const [shape, batch] of Object.entries(this.batches)) batch.mesh.name = `athlete-${shape}`;
    // Eight charge clusters plus every charged flight's eight tail pieces
    // and its ground dot. Leave space for glow in other court modes.
    this.light = new PartInstances(this.root, solidGeometry.gem(), solidMaterial(true), SNOWBALL_SEATS * 3 + SNOWBALL_MAX_SHOTS * 9 + 16);
    this.light.mesh.name = "athlete-light";
  }

  reset() {
    for (const batch of Object.values(this.batches)) batch.reset();
    this.light.reset();
    this.alpha = 1;
    this.flash = false;
  }
  finish() {
    let dropped = this.light.dropped;
    for (const batch of Object.values(this.batches)) {
      batch.finish();
      dropped += batch.dropped;
    }
    this.light.finish();
    return dropped;
  }
  part(parent: Matrix4, shape: Solid, color: number, x: number, y: number, z: number,
    width: number, height: number, depth: number, pitch = 0, yaw = 0, roll = 0,
  ) {
    this.rotation.setFromEuler(this.euler.set(pitch, yaw, roll));
    this.matrix.compose(this.position.set(x, y, z), this.rotation, this.scale.set(width, height, depth));
    this.submit(parent, this.batches[shape], color, this.alpha);
  }
  link(parent: Matrix4, shape: Solid, color: number, from: Vector3, to: Vector3, width: number, depth = width) {
    this.direction.subVectors(to, from);
    const length = this.direction.length();
    if (length < .01) return;
    this.rotation.setFromUnitVectors(this.up, this.direction.divideScalar(length));
    this.matrix.compose(this.position.copy(from).lerp(to, .5), this.rotation, this.scale.set(width, length + .65, depth));
    this.submit(parent, this.batches[shape], color, this.alpha);
  }
  glow(parent: Matrix4, color: number, x: number, y: number, z: number, size: number, alpha: number, elongation = 1) {
    this.matrix.makeScale(size, size * elongation, size).setPosition(x, y, z);
    this.submit(parent, this.light, color, alpha);
  }
  private submit(parent: Matrix4, target: PartInstances, color: number, alpha: number) {
    if (alpha <= 0) return;
    this.matrix.premultiply(parent);
    this.bounds?.part(this.matrix);
    this.color.setHex(color);
    if (this.flash) this.color.lerp(this.white, .35);
    target.push(this.matrix, this.color, alpha);
  }
}
