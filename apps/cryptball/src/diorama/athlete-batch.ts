import {
  BoxGeometry, Color, CylinderGeometry, DynamicDrawUsage, Euler,
  Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshLambertMaterial, Quaternion, Vector3,
  type BufferGeometry, type Material,
} from "three";
import { SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS } from "../../sim/modes/snowball/spec";
import { addPartCoverage, athleteMaterial } from "./athlete-material";
import { pointGeometry, feltBrimGeometry, bevelGeometry, tailoredGeometry } from "./athlete-sculpt";
import { SCULPT_COURT } from "./lighting";
import type { PoseBounds } from "./pose-bounds";

type Solid = "bevel" | "box" | "gem" | "round" | "disc" | "pentagon" | "point" | "tailored" | "brim";
const solidGeometry: Record<Solid, () => BufferGeometry> = {
  bevel: bevelGeometry,
  box: () => new BoxGeometry(),
  gem: () => new IcosahedronGeometry(.5, 0),
  round: () => new IcosahedronGeometry(.5, 1),
  disc: () => new CylinderGeometry(.5, .5, 1, 12, 1),
  pentagon: () => new CylinderGeometry(.5, .5, 1, 5, 1),
  point: pointGeometry,
  tailored: tailoredGeometry,
  brim: feltBrimGeometry,
};

export class PartInstances {
  readonly mesh: InstancedMesh;
  readonly opacity: InstancedBufferAttribute;
  private readonly court?: InstancedBufferAttribute;
  private readonly bend?: InstancedBufferAttribute;
  dropped = 0;

  constructor(root: Group, geometry: BufferGeometry, material: Material, capacity: number,
    sculpted = false, bends = false,
  ) {
    this.opacity = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute("partAlpha", this.opacity);
    if (sculpted) {
      this.court = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
      geometry.setAttribute("partCourt", this.court);
    }
    if (bends) {
      this.bend = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(DynamicDrawUsage);
      geometry.setAttribute("partBend", this.bend);
    }
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Allocate on the first (warm-up) frame, even when this batch is empty.
    this.mesh.setColorAt(0, new Color());
    this.mesh.instanceColor?.setUsage(DynamicDrawUsage);
    root.add(this.mesh);
  }
  push(matrix: Matrix4, color: Color, alpha: number, court = 0, bend?: Vector3) {
    if (this.mesh.count >= this.opacity.count) {
      this.dropped++;
      return -1;
    }
    const index = this.mesh.count++;
    this.mesh.setMatrixAt(index, matrix);
    this.mesh.setColorAt(index, color);
    this.opacity.setX(index, alpha);
    this.court?.setX(index, court);
    this.bend?.setXY(index, bend?.x ?? 0, bend?.z ?? 0);
    return index;
  }
  reset() {
    this.mesh.count = 0;
    this.dropped = 0;
  }
  finish() {
    if (!this.mesh.count) return;
    this.upload(this.mesh.instanceMatrix);
    this.upload(this.mesh.instanceColor!);
    this.upload(this.opacity);
    if (this.court) this.upload(this.court);
    if (this.bend) this.upload(this.bend);
  }

  private upload(attribute: InstancedBufferAttribute) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, this.mesh.count * attribute.itemSize);
    attribute.needsUpdate = true;
  }
}

export class AthleteBatch {
  readonly root = new Group();
  private readonly batches: Record<Solid, PartInstances>;
  private readonly solids: PartInstances[];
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
  private readonly bend = new Vector3();
  private readonly inverse = new Quaternion();
  private readonly sweptBounds = new Matrix4();
  bounds?: PoseBounds;
  alpha = 1;
  flash = false;
  court: (typeof SCULPT_COURT)[keyof typeof SCULPT_COURT] = SCULPT_COURT.snow;

  constructor() {
    this.root.name = "athletes-and-projectiles";
    const projectile = new MeshLambertMaterial();
    const glow = new MeshBasicMaterial();
    addPartCoverage(projectile);
    addPartCoverage(glow);
    const carved = athleteMaterial(true);
    const trim = athleteMaterial(false);
    this.batches = {
      bevel: new PartInstances(this.root, solidGeometry.bevel(), carved, 640, true),
      box: new PartInstances(this.root, solidGeometry.box(), trim, 400, true),
      gem: new PartInstances(this.root, solidGeometry.gem(), projectile, 224),
      round: new PartInstances(this.root, solidGeometry.round(), projectile, 100),
      disc: new PartInstances(this.root, solidGeometry.disc(), projectile, 180),
      pentagon: new PartInstances(this.root, solidGeometry.pentagon(), projectile, 36),
      point: new PartInstances(this.root, solidGeometry.point(), carved, SNOWBALL_SEATS * 40, true),
      tailored: new PartInstances(this.root, solidGeometry.tailored(), athleteMaterial(true, true), SNOWBALL_SEATS * 20, true, true),
      brim: new PartInstances(this.root, solidGeometry.brim(), carved, SNOWBALL_SEATS * 2, true),
    };
    this.solids = Object.values(this.batches);
    for (const [shape, batch] of Object.entries(this.batches)) batch.mesh.name = `athlete-${shape}`;
    // Eight charge clusters plus every charged flight's eight tail pieces
    // and its ground dot. Leave space for glow in other court modes.
    this.light = new PartInstances(this.root, solidGeometry.gem(), glow, SNOWBALL_SEATS * 3 + SNOWBALL_MAX_SHOTS * 9 + 16);
    this.light.mesh.name = "athlete-light";
  }

  reset() {
    for (const batch of this.solids) batch.reset();
    this.light.reset();
    this.alpha = 1;
    this.flash = false;
    this.court = SCULPT_COURT.snow;
  }
  finish() {
    let dropped = this.light.dropped;
    for (const batch of this.solids) {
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
  limb(parent: Matrix4, color: number, from: Vector3, joint: Vector3, to: Vector3, width: number, depth = width) {
    this.direction.subVectors(to, from);
    const length = this.direction.length();
    if (length < .01) return;
    this.rotation.setFromUnitVectors(this.up, this.direction.divideScalar(length));
    this.matrix.compose(this.position.copy(from).lerp(to, .5), this.rotation, this.scale.set(width, length + 3, depth));
    this.bend.subVectors(joint, this.position).applyQuaternion(this.inverse.copy(this.rotation).invert());
    this.bend.set(this.bend.x / width, 0, this.bend.z / depth);
    this.submit(parent, this.batches.tailored, color, this.alpha, this.bend);
  }
  glow(parent: Matrix4, color: number, x: number, y: number, z: number, size: number, alpha: number, elongation = 1) {
    this.matrix.makeScale(size, size * elongation, size).setPosition(x, y, z);
    this.submit(parent, this.light, color, alpha);
  }
  private submit(parent: Matrix4, target: PartInstances, color: number, alpha: number, bend?: Vector3) {
    if (alpha <= 0) return;
    this.matrix.premultiply(parent);
    this.bounds?.part(this.matrix);
    // The displaced contour lies inside the union of the straight and translated bounds.
    if (bend && this.bounds) {
      this.bounds.part(this.sweptBounds.makeTranslation(bend.x, 0, bend.z).premultiply(this.matrix));
    }
    this.color.setHex(color);
    if (this.flash) this.color.lerp(this.white, .35);
    target.push(this.matrix, this.color, alpha, this.court, bend);
  }
}
