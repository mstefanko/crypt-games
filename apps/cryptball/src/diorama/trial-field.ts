import { isHighlandMap } from "../../sim/modes/snowball/maps/types";
import {
  Box3, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DodecahedronGeometry,
  DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Ray, RingGeometry, Vector3,
  type Scene,
} from "three";
import { guardianIsGuarding } from "../../sim/modes/crypt-guardian/boss";
import { DODGE } from "../../sim/modes/crypt-dodge/spec";
import type { CompiledSnowballMap, SnowballCover } from "../../sim/modes/snowball/maps";
import { timberGround } from "../../sim/modes/snowball/terrain";
import { FIXED } from "../../sim/rules";
import { COURT } from "../../sim/spec";
import { isSnowballSport, VOLLEY_RULES } from "../../sim/sports-spec";
import type { SportId } from "../contract";
import { HALL_STYLE, type HallSport } from "./arena-floor";
import type { CourtFrame } from "./types";

const { halfLength: L, halfWidth: W, goalHalfMouth: M, netDepth } = COURT;
const up = new Vector3(0, 1, 0);
const flatGround = () => 0;
type Ground = (x: number, z: number) => number;

function fieldMeshes(root: Group) {
  const cube = new BoxGeometry();
  const post = new CylinderGeometry(0.8, 1, 1, 8);
  const cone = new CylinderGeometry(0.08, 1, 1, 7);
  const rock = new DodecahedronGeometry(1);
  const materials = new Map<number, MeshStandardMaterial>();
  function material(color: number) {
    let paint = materials.get(color);
    if (!paint) {
      paint = new MeshStandardMaterial({ color, flatShading: true });
      materials.set(color, paint);
    }
    return paint;
  }
  function piece(geometry: BoxGeometry | CylinderGeometry | DodecahedronGeometry, x: number, y: number, z: number,
    width: number, height: number, depth: number, color: number, parent = root) {
    const mesh = new Mesh(geometry, material(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    parent.add(mesh);
    return mesh;
  }
  function beam(a: Vector3, b: Vector3, width: number, color: number, parent = root, depth = width) {
    const delta = b.clone().sub(a);
    const mid = a.clone().lerp(b, 0.5);
    const mesh = piece(cube, mid.x, mid.y, mid.z, width, delta.length(), depth, color, parent);
    mesh.quaternion.setFromUnitVectors(up, delta.normalize());
    return mesh;
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, parent = root) =>
    piece(cube, x, y, z, w, h, d, color, parent);
  const pin = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, parent = root) =>
    piece(post, x, y, z, w, h, d, color, parent);
  const fir = (x: number, y: number, z: number, w: number, h: number, d: number, parent = root) => {
    pin(x, y + h * 0.36, z, w * 0.22, h * 0.72, d * 0.22, 0x573c3a, parent);
    for (let i = 0; i < 3; i++) {
      const width = 1 - i * 0.23;
      const crownY = y + h * (0.40 + i * 0.17);
      piece(cone, x, crownY, z, w * width, h * 0.49, d * width, 0x284c50, parent);
      piece(cone, x, crownY + h * 0.077, z, w * width * 0.77, h * 0.38, d * width * 0.77, 0xd3e7ec, parent);
    }
  };
  const stone = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, parent = root) =>
    piece(rock, x, y, z, w, h, d, color, parent);
  return { box, beam, pin, fir, stone, material };
}
type FieldMeshes = ReturnType<typeof fieldMeshes>;

function floorRing(root: Group, x: number, z: number, radius: number, width: number, color: number) {
  const ring = new Mesh(new RingGeometry(radius - width, radius, 40),
    new MeshStandardMaterial({ color }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.09, z);
  root.add(ring);
}

function snowCover(meshes: FieldMeshes, cover: SnowballCover, ground: Ground) {
  const { x, y: z, width: w, depth: d, height: h, kind } = cover;
  const y = ground(x, z);
  const { box, pin, fir, stone } = meshes;
  if (/spruce|pine/.test(kind)) {
    fir(x, y, z, Math.max(w * 0.64, h * 0.23), h, Math.max(d * 0.64, h * 0.20));
  } else if (kind.includes("birch")) {
    pin(x, y + h * 0.45, z, w * 0.32, h * 0.9, d * 0.32, 0xd8ced1);
    for (let i = 0; i < 4; i++) {
      box(x, y + (i + 1) * h * 0.14, z, w * 0.61, 1.6, d * 0.63, 0x68616a);
      meshes.beam(new Vector3(x, y + (0.4 + i * 0.12) * h, z),
        new Vector3(x + (i % 2 ? -1 : 1) * (7 + i), y + (0.62 + i * 0.12) * h, z + 3),
        1.7, 0xbfb6b9);
    }
  } else if (kind.includes("snowman")) {
    for (let i = 0; i < 3; i++)
      stone(x, y + h * (0.20 + 0.29 * i), z, w * (0.53 - i * 0.09), h * (0.24 - i * 0.045),
        d * (0.53 - i * 0.08), 0xe2f1f0);
    box(x, y + h * 0.64, z, w * 0.73, 2.6, d * 0.74, 0xaa4f49);
    box(x, y + h * 0.79, z + d * 0.34, 2, 2, 5, 0xe18a53);
  } else if (/mound|drift|bank|ridge|rock/.test(kind)) {
    const rocky = /ridge|rock/.test(kind);
    stone(x, y + h * 0.20, z, w * 0.59, h * 0.68, d * 0.61, rocky ? 0x637c91 : 0xb0cedb);
    stone(x, y + h * 0.54, z, w * 0.49, h * 0.46, d * 0.52, 0xdcebf2);
  } else {
    const cabin = kind.includes("cabin");
    const thick = Math.min(w, d);
    const cap = cabin ? thick * 0.28 : 2.2;
    box(x, y + (h - cap) / 2, z, w, h - cap + 0.5, d, 0x75493f);
    for (let level = 4; level < h - cap - 1; level += 6)
      box(x, y + level, z, w + 0.36, 0.8, d + 0.36, 0x513e3e);
    box(x, y + h - cap / 2, z, w + 1.7, cap, d + 1.7, 0xd4e5ed);
    if (cabin) {
      for (const side of [-1, 1]) {
        const roof = box(x, y + h - cap, z + side * d * 0.27, w + 3, 3, d * 0.58, 0xe5edf0);
        roof.rotation.x = side * 0.38;
        for (const along of [-1, 1]) {
          const wx = x + along * w * 0.31;
          box(wx, y + h * 0.44, z + side * (d / 2 + 0.6), 18, 22, 1.8, 0x372f39);
          box(wx, y + h * 0.44, z + side * (d / 2 + 1.7), 14, 18, 0.7, 0xe9ad68);
          box(wx, y + h * 0.44, z + side * (d / 2 + 2.2), 1.3, 18, 0.5, 0x6f5148);
        }
      }
    } else if (kind.includes("wall") || kind.includes("jamb")) {
      for (const side of [-1, 1])
        box(x + (w > d ? side * (w / 2 - 1) : 0), y + h / 2, z + (d >= w ? side * (d / 2 - 1) : 0),
          w > d ? 2 : w + 0.6, h, d >= w ? 2 : d + 0.6, 0x4e3938);
    }
  }
}

function buildSnow(root: Group, meshes: FieldMeshes, map: CompiledSnowballMap, ground: Ground, solids: Box3[]) {
  const halfX = map.bounds.halfLength / FIXED;
  const halfZ = map.bounds.halfWidth / FIXED;
  const boundary = map.boundary.map(({ x, y }) => [x / FIXED, y / FIXED] as const);
  const floor = new PlaneGeometry(2 * halfX + 310, 2 * halfZ + 310,
    Math.ceil((2 * halfX + 310) / 13), Math.ceil((2 * halfZ + 310) / 13));
  floor.rotateX(-Math.PI / 2);
  const position = floor.getAttribute("position");
  const paint = position.clone();
  const snow = new Color(0xd3e7ed);
  const shade = new Color(0x859fb6);
  const tint = new Color();
  const cut = map.bounds.cornerCut / FIXED;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), y = ground(x, z);
    const edge = Math.max(Math.abs(x) - halfX, Math.abs(z) - halfZ, (Math.abs(x) + Math.abs(z) - halfX - halfZ + cut) / Math.SQRT2);
    const texture = 0.05 * (1 + Math.sin(x * 0.047 + z * 0.063) * Math.cos(z * 0.089 - x * 0.032));
    tint.copy(snow).lerp(shade, texture + y / 120 + Math.min(0.48, Math.max(0, edge) / 110));
    position.setY(i, y);
    paint.setXYZ(i, tint.r, tint.g, tint.b);
  }
  floor.setAttribute("color", paint);
  floor.computeVertexNormals();
  root.add(new Mesh(floor, new MeshStandardMaterial({ vertexColors: true, roughness: 0.94 })));

  // Stakes follow the actual cut corners and leave the view open all around.
  boundary.forEach(([x, z], i) => {
    const [nextX, nextZ] = boundary[(i + 1) % boundary.length];
    const segments = Math.ceil(Math.hypot(nextX - x, nextZ - z) / 29);
    for (let j = 0; j < segments; j++) {
      const px = x + (nextX - x) * j / segments, pz = z + (nextZ - z) * j / segments;
      const py = ground(px, pz);
      const height = j === 0 ? 10 : 5;
      meshes.pin(px, py + height / 2, pz, 1.25, height, 1.25, 0x496879);
      meshes.pin(px, py + height - 0.8, pz, 1.36, 1.6, 1.36, 0xe6bd82);
    }
  });
  for (const cover of map.cover) {
    snowCover(meshes, cover, ground);
    const { x, y: z, width, depth, height } = cover;
    const lowX = x - width / 2, highX = x + width / 2;
    const lowZ = z - depth / 2, highZ = z + depth / 2;
    const heights = [ground(lowX, lowZ), ground(lowX, highZ), ground(highX, lowZ), ground(highX, highZ), ground(x, z)];
    solids.push(new Box3(new Vector3(lowX, Math.min(...heights), lowZ),
      new Vector3(highX, Math.max(...heights) + height, highZ)));
  }
  for (const opening of map.openings) {
    const { x: nx, y: nz } = opening.outward;
    const paint = 0xffc47f;
    meshes.material(paint).emissive.setHex(0x98633b);
    for (const side of [-1, 1]) {
      const across = side * (opening.width / (2 * FIXED) + 2);
      const x = opening.center.x / FIXED - nz * across;
      const z = opening.center.y / FIXED + nx * across;
      const y = ground(x, z) + 29;
      meshes.box(x, y, z, opening.depth / FIXED + 2, 4, 3.2, paint).rotation.y = Math.atan2(-nz, nx);
    }
  }
  for (let i = 0; i < 44; i++) {
    const theta = i * Math.PI / 22;
    const offset = 78 + (i * 37 % 40);
    const x = Math.cos(theta) * (halfX + offset), z = Math.sin(theta) * (halfZ + offset);
    if (Math.abs(x) < halfX + 19 && Math.abs(z) < halfZ + 19) continue;
    meshes.fir(x, ground(x, z), z, 10 + (i % 4) * 2, 38 + (i * 19 % 47), 11 + (i % 3) * 2);
  }
}

function goal(meshes: FieldMeshes, sport: "cryptball" | "cryptkick" | "cryptcheck", side: number, solids: Box3[]) {
  const front = side * L, rear = side * (L + netDepth);
  const height = sport === "cryptcheck" ? 23 : sport === "cryptkick" ? 32 : 38;
  const tint = side < 0 ? 0x7bc5e4 : 0xee9c7e;
  const net = 0x9cabb8;
  const beam = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, width: number, color: number) =>
    meshes.beam(new Vector3(ax, ay, az), new Vector3(bx, by, bz), width, color);
  for (const z of [-M, M]) {
    meshes.pin(front, height / 2, z, 2.15, height, 2.15, tint);
    meshes.pin(rear, height / 2, z, 1.15, height, 1.15, net);
    beam(front, height, z, rear, height, z, 1.45, tint);
    beam(front, 0.6, z, rear, 0.6, z, 1.2, net);
    for (let y = 5; y < height; y += 5) beam(front, y, z, rear, y, z, 0.43, net);
    solids.push(new Box3(new Vector3(front - 2, 0, z - 2), new Vector3(front + 2, height, z + 2)));
  }
  beam(front, height, -M, front, height, M, 2.7, tint);
  beam(rear, height, -M, rear, height, M, 1.5, tint);
  beam(rear, 0.6, -M, rear, 0.6, M, 1.2, net);
  for (let y = 5; y < height; y += 5) beam(rear, y, -M, rear, y, M, 0.44, net);
  for (let z = -M + 5; z < M; z += 5) {
    beam(rear, 0, z, rear, height, z, 0.47, net);
    beam(front, height, z, rear, height, z, 0.47, net);
  }
  solids.push(new Box3(new Vector3(front - 1.4, height - 1.4, -M), new Vector3(front + 1.4, height + 1.4, M)));
}

function volleyNet(meshes: FieldMeshes, solids: Box3[]) {
  const height = VOLLEY_RULES.netHeight;
  for (const z of [-W, W]) {
    meshes.pin(0, (height + 4) / 2, z, 2.25, height + 4, 2.25, 0x9a8bab);
    solids.push(new Box3(new Vector3(-2, 0, z - 2), new Vector3(2, height + 4, z + 2)));
  }
  meshes.box(0, height, 0, 1.4, 1.7, 2 * W, 0xe7d7bd);
  for (let y = 4; y < height; y += 4) meshes.box(0, y, 0, 0.45, 0.45, 2 * W, 0x9d98b4);
  for (let z = -W; z <= W; z += 6) meshes.box(0, height / 2 + 1, z, 0.52, height - 2, 0.52, 0x9d98b4);
}

function buildHall(root: Group, meshes: FieldMeshes, sport: HallSport, solids: Box3[]) {
  const style = HALL_STYLE[sport];
  const ice = sport === "cryptcheck";
  const goalSport = sport === "cryptball" || sport === "cryptkick" || sport === "cryptcheck" ? sport : null;
  meshes.box(0, -5.1, 0, L * 2 + 74, 8, W * 2 + 44, style.seam);
  meshes.box(0, -0.65, 0, L * 2 + 56, 1, W * 2 + 32, style.stone);
  meshes.box(0, -0.2, 0, L * 2, 0.4, W * 2, style.floor);

  const tint = new Color();
  if (ice) {
    const surface = meshes.material(style.floor);
    surface.roughness = 0.39;
    for (let i = 0; i < 21; i++) {
      const x = -L + 19 + i * 14, z = -W + 6 + (i * 31 % 173);
      const scratch = meshes.box(x, 0.018, z, 10 + (i % 5) * 3, 0.021, 0.22, 0x82a8b9);
      scratch.rotation.y = ((i % 9) - 4) * 0.15;
    }
  } else {
    const rows = sport === "rift-volley" ? 16 : 8;
    const columns = sport === "cryptkick" ? 10 : 8;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const length = 2 * L / columns, width = 2 * W / rows;
        const distance = sport === "cryptkick" ? col % 2 : Math.abs((col * 3 + row * 7) % 5 - 2);
        tint.setHex(style.floor).multiplyScalar(1 + distance * 0.07);
        meshes.box(-L + (col + 0.5) * length, 0.012, -W + (row + 0.5) * width,
          length - 0.37, 0.022, width - 0.37, tint.getHex());
      }
    }
  }
  const line = (x: number, z: number, w: number, d: number, paint: number = style.mark) =>
    meshes.box(x, 0.06, z, w, 0.045, d, paint);
  for (const side of [-1, 1]) {
    const paint = side < 0 ? 0x6db6cc : 0xcc856f;
    line(0, side * W, L * 2, 1.25);
    line(side * L, 0, 1.25, W * 2);
    const edge = side * (L + 11);
    for (const z of [-64, 64]) {
      line(edge, z - 2.5, 1.7, 7.5, paint).rotation.y = side * Math.PI / 4;
      line(edge, z + 2.5, 1.7, 7.5, paint).rotation.y = -side * Math.PI / 4;
    }
    if (goalSport) {
      const crease = COURT.creaseDepth;
      for (const z of [-COURT.creaseHalfWidth, COURT.creaseHalfWidth])
        line(side * (L - crease / 2), z, crease, 1.05);
      line(side * (L - crease), 0, 1.05, COURT.creaseHalfWidth * 2);
      goal(meshes, goalSport, side, solids);
    }
    if (ice) {
      line(side * 55, 0, 2.3, W * 2, 0x476faa);
      for (const z of [-49, 49]) floorRing(root, side * 106, z, 15, 1.1, 0xb06c86);
    }
    if (sport === "rift-volley") line(side * L * 0.45, 0, 1.1, W * 2);
    if (sport === "crypt-dodge") {
      const strip = DODGE.halfStrip / FIXED;
      line(side * strip, 0, 1.1, W * 2, paint);
      floorRing(root, side * 46, 0, 10, 1.2, paint);
    }
  }
  if (sport !== "crypt-guardian") line(0, 0, sport === "crypt-dodge" ? 2.6 : 1.7, 2 * W);
  if (goalSport) floorRing(root, 0, 0, 24, 1.2, style.mark);
  if (sport === "rift-volley") volleyNet(meshes, solids);

  // Low boards give bank shots a visible edge without obscuring play as the view turns.
  const rim = (x: number, z: number, width: number, depth: number) => {
    const height = ice ? 6 : 3.3;
    meshes.box(x, height / 2, z, width, height, depth, style.stone);
    meshes.box(x, height, z, width, 0.8, depth, style.trim);
    solids.push(new Box3(new Vector3(x - width / 2, 0, z - depth / 2),
      new Vector3(x + width / 2, height + 0.4, z + depth / 2)));
  };
  for (const side of [-1, 1]) {
    rim(0, side * (W + 2), 2 * L + 4, 3);
    if (goalSport) {
      for (const z of [-1, 1]) rim(side * (L + 2), z * (M + W) / 2, 3, W - M);
    } else {
      rim(side * (L + 2), 0, 3, 2 * W);
    }
  }
}

function buildGuardian(root: Group, meshes: FieldMeshes) {
  const boss = new Group();
  const body = new Group();
  boss.add(body);
  root.add(boss);
  const armor = 0x727387;
  const bodyStone = meshes.stone(0, 30, 0, 15, 18, 10, armor, body);
  for (const side of [-1, 1]) {
    meshes.pin(side * 7, 10, 0, 5.2, 20, 6, 0x484a61, body);
    meshes.stone(side * 17, 37, 0, 7, 7, 8, armor, body);
    meshes.pin(side * 18, 26, 3, 4.4, 18, 4.5, 0x57596f, body);
  }
  meshes.stone(0, 48, 1, 8, 8, 6.5, 0x555465, body);
  const eyes = meshes.material(0xffaf78);
  eyes.emissive.setHex(0xe67247);
  for (const x of [-2.5, 2.5]) meshes.box(x, 49, 6, 2.9, 1.5, 1.8, 0xffaf78, body);
  const crown = 0xcaa470;
  for (const x of [-4, 0, 4]) meshes.pin(x, 55, 0.5, 1.8, x === 0 ? 7 : 4.6, 1.8, crown, body);
  const shield = meshes.pin(-16, 25, 8, 8, 2.4, 8, 0x73b9b2, body);
  shield.rotation.x = Math.PI / 2;
  const weaponRig = new Group();
  weaponRig.position.set(17, 21, 6);
  body.add(weaponRig);
  const cannon = new Group(), hook = new Group(), maul = new Group();
  const weapons = { cannon, hook, maul };
  weaponRig.add(cannon, hook, maul);
  meshes.pin(0, 0, 8, 5, 20, 5, 0x6a514e, cannon).rotation.x = Math.PI / 2;
  meshes.pin(0, 0, 18, 6, 4, 6, crown, cannon).rotation.x = Math.PI / 2;
  meshes.pin(0, 0, 7, 1.7, 17, 1.7, crown, hook).rotation.x = Math.PI / 2;
  meshes.box(3, 0, 15, 7, 2.8, 3, 0xb5c7ce, hook);
  meshes.box(6, 0, 12, 3, 2.8, 8, 0xb5c7ce, hook);
  meshes.pin(0, 3, 3, 1.8, 26, 1.8, crown, maul);
  meshes.box(0, 16, 3, 15, 9, 9, 0xa17c80, maul);
  const ruin = meshes.stone(0, 5, 0, 19, 8, 13, armor, boss);
  const palette = { violet: 0x7f6795, verdigris: 0x527c79, ember: 0xa56a56 };
  const pillars = [-65, 65].map(x => {
    const group = new Group();
    root.add(group);
    group.position.x = x;
    const main = meshes.pin(0, 19, 0, 11, 38, 11, 0x857c85, group);
    const trim = meshes.pin(0, 34, 0, 12, 4, 12, 0xb0a39b, group);
    const base = meshes.pin(0, 2, 0, 12, 4, 12, 0x615e73, group);
    const solid = new Box3();
    return { group, main, trim, base, solid };
  });

  floorRing(root, 0, -68, 26, 2.1, 0x82b2a7);
  floorRing(root, 0, 26, 17, 1.0, 0x648583);

  const hazard = new MeshStandardMaterial({
    color: 0xfab352, emissive: 0xa64525, transparent: true, depthWrite: false, side: DoubleSide,
  });
  const laneGeometry = new PlaneGeometry(1, 1);
  const diskGeometry = new CircleGeometry(1, 36);
  // The sweep is the positive Z half-annulus defined by Guardian's boss rules.
  const arcGeometry = new RingGeometry(20 / 125, 1, 40, 1, 0, Math.PI);
  const warnings = Array.from({ length: 3 }, () => {
    const lane = new Mesh(laneGeometry, hazard);
    lane.rotation.order = "YXZ";
    lane.rotation.x = -Math.PI / 2;
    const disk = new Mesh(diskGeometry, hazard);
    disk.rotation.x = -Math.PI / 2;
    const arc = new Mesh(arcGeometry, hazard);
    arc.rotation.x = Math.PI / 2;
    root.add(lane, disk, arc);
    return { lane, disk, arc };
  });
  const boltColor = 0xff8554;
  meshes.material(boltColor).emissive.setHex(0xf36432);
  const createBolt = () => meshes.stone(0, 9, 0, 1, 1, 1, boltColor);
  const bolts = Array.from({ length: 6 }, createBolt);

  function update(frame: CourtFrame) {
    const g = frame.state.guardian;
    boss.visible = !!g;
    for (const warning of warnings)
      warning.lane.visible = warning.disk.visible = warning.arc.visible = false;
    for (const bolt of bolts) bolt.visible = false;
    pillars.forEach((pillar, i) => {
      const cover = g?.cover[i];
      const hp = cover?.hp ?? 0;
      const { group, main, trim, base, solid } = pillar;
      group.visible = !!cover;
      solid.makeEmpty();
      if (!cover) return;
      const x = cover.x / FIXED, z = cover.y / FIXED, radius = cover.radius / FIXED;
      const height = [5, 26, 33, 38][hp];
      group.position.set(x, 0, z);
      main.position.y = height / 2;
      main.scale.set(hp ? radius : radius * 0.67, height, hp ? radius : radius * 0.67);
      trim.visible = hp === 3;
      base.visible = true;
      if (hp) solid.set(new Vector3(x - radius, 0, z - radius), new Vector3(x + radius, height, z + radius));
    });
    if (!g) return;
    const { descriptor: d, attack } = g;
    const staggered = frame.state.tick < g.staggerUntil;
    const active = attack ? attack.elapsed - attack.timing.tell : 0;
    boss.position.set(d.x / FIXED, 0, d.y / FIXED);
    boss.scale.setScalar(d.size / 100);
    boss.rotation.y = Math.PI / 2 - g.guardHeading * Math.PI / 128;
    bodyStone.material.color.setHex(palette[d.palette]);
    body.visible = g.hp > 0;
    ruin.visible = !body.visible;
    body.rotation.x = staggered ? -0.17 : 0;
    shield.visible = guardianIsGuarding(frame.state);
    const weapon = g.practice.weapon ?? d.weapon;
    cannon.visible = weapon === "cannon";
    hook.visible = weapon === "hook";
    maul.visible = weapon === "maul";
    weaponRig.rotation.x = attack ? (active < 0 ? -0.31 : 0.27) : 0;
    for (const [i, shot] of g.projectiles.entries()) {
      const bolt = bolts[i] ?? (bolts[i] = createBolt());
      const radius = shot.radius / FIXED;
      bolt.visible = true;
      bolt.position.set(shot.x / FIXED, 9, shot.y / FIXED);
      bolt.rotation.y = Math.atan2(shot.vx, shot.vy);
      bolt.scale.set(radius * 0.7, radius * 0.72, radius * 1.65);
    }
    if (!attack || active >= attack.timing.active) return;
    const tell = active < 0;
    hazard.color.setHex(tell ? 0xfab352 : 0xff6f52);
    hazard.opacity = tell ? (attack.locked ? 0.51 : 0.33) : 0.69;
    for (const [i, shape] of attack.shapes.entries()) {
      const warning = warnings[i];
      const flash = shape.kind === "disk" ? 6 : attack.timing.active;
      if (!warning || (!tell && (active < shape.at || active >= shape.at + flash))) continue;
      const mesh = warning[shape.kind];
      const x = shape.x / FIXED, z = shape.y / FIXED, r = shape.radius / FIXED;
      mesh.visible = true;
      mesh.position.set(x, 0.16 + i * 0.012, z);
      if (shape.kind === "lane") {
        const reach = attack.kind === "hook" && !tell ? Math.max(0, Math.min(1, (active < 24 ? active + 1 : 48 - active) / 24)) : 1;
        const dx = (shape.endX / FIXED - x) * reach, dz = (shape.endY / FIXED - z) * reach;
        mesh.position.x += dx / 2;
        mesh.position.z += dz / 2;
        mesh.rotation.y = Math.atan2(dx, dz);
        mesh.scale.set(2 * r, Math.hypot(dx, dz), 1);
      } else {
        mesh.scale.set(r, r, 1);
      }
    }
  }
  return { update, solids: pillars.map(pillar => pillar.solid) };
}

export function createTrialField(scene: Scene, sport: SportId, map: CompiledSnowballMap) {
  const root = new Group();
  root.name = "Trial field";
  scene.add(root);
  const meshes = fieldMeshes(root);
  const solids: Box3[] = [];
  const winter = isSnowballSport(sport);
  const ground = winter && isHighlandMap(map.identity.id) ? timberGround : flatGround;
  if (winter) buildSnow(root, meshes, map, ground, solids);
  else buildHall(root, meshes, sport as HallSport, solids);
  const guardian = sport === "crypt-guardian" ? buildGuardian(root, meshes) : undefined;
  if (guardian) solids.push(...guardian.solids);

  const ray = new Ray(), padded = new Box3(), hit = new Vector3(), eye = new Vector3();
  function boom(from: Vector3, desired: Vector3): Vector3 {
    const distance = from.distanceTo(desired);
    if (distance < 0.001) return eye.copy(from);
    ray.origin.copy(from);
    ray.direction.subVectors(desired, from).divideScalar(distance);
    let clear = distance;
    for (const solid of solids) {
      if (solid.isEmpty() || solid.containsPoint(from)) continue;
      padded.copy(solid).expandByScalar(2);
      const contact = ray.intersectBox(padded.containsPoint(from) ? solid : padded, hit);
      if (contact) clear = Math.min(clear, Math.max(0, from.distanceTo(contact) - 0.28));
    }
    // The slope can occlude the boom before the destination rises above snow again.
    const steps = Math.ceil(clear / 4);
    let previous = 0;
    for (let i = 1; i <= steps; i++) {
      const travel = clear * i / steps;
      ray.at(travel, eye);
      if (eye.y < ground(eye.x, eye.z) + 2.1) {
        clear = previous;
        break;
      }
      previous = travel;
    }
    return ray.at(clear, eye);
  }

  return { update(frame: CourtFrame) { guardian?.update(frame); }, ground, boom };
}
