import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, type Group,
} from "three";
import { SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../../sim/modes/snowball/spec";
import { projectCourt } from "../projection";
import { fir } from "./winter-cover";
import { artSpace, randomSequence, tint, WinterMesh, winterPoint, type Point } from "./winter-mesh";

const horizon = 0x9a90e3;
const snow = 0xc8d0ed;
const light = 0xe7e4f3;
const crust = 0xa2afd8;
const wood = 0x997064;

export function winterMaterial() {
  return new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false });
}

function ground(y: number) {
  return tint(horizon, snow, Math.min(1, Math.max(0, (y - 118) / 100)));
}

function outline(mesh: WinterMesh, x: number, y: number, h: number, rgb: number) {
  const a: Point = [-x, -y, h], b: Point = [x, -y, h];
  const c: Point = [x, y, h], d: Point = [-x, y, h];
  const inset = 1.7;
  const e: Point = [-x + inset, -y + inset, h], f: Point = [x - inset, -y + inset, h];
  const g: Point = [x - inset, y - inset, h], i: Point = [-x + inset, y - inset, h];
  mesh.quad(a, b, f, e, rgb);
  mesh.quad(d, c, g, i, rgb);
  mesh.quad(a, d, i, e, rgb);
  mesh.quad(b, c, g, f, rgb);
}

function surface() {
  const terrain = new WinterMesh(artSpace);
  const bands = [119, 133, 150, 180, 218, 305, 348, 405, 4096];
  for (let i = 1; i < bands.length; i++) {
    const a = bands[i - 1]!, b = bands[i]!;
    const colorOf = (y: number) => y <= 305 ? ground(y) : tint(snow, horizon, Math.min(.34, (y - 305) / 640));
    terrain.quad([-4096, a, 0], [4096, a, 0], [4096, b, 0], [-4096, b, 0], colorOf(a), colorOf(b));
  }
  // Tiny drift facets are tinted to the local surface, leaving a quiet play lane.
  const random = randomSequence(821653);
  for (let i = 0; i < 1450; i++) {
    const x = -130 + random() * 900, y = 121 + random() * 285;
    const chips = i % 7 === 0;
    const width = chips ? 3 + random() * 9 : .35 + random() * 2.4;
    const depth = chips ? 1.2 + random() * 3.6 : .38 + random() * .8;
    const base = ground(y);
    const a = tint(base, 0x7376af, (chips ? .037 : .062) + random() * .073);
    const b = tint(base, 0xf9f2f9, .11 + random() * .2);
    terrain.triangle([x, y, .025], [x + width, y - depth * .5, .025], [x + width * .68, y + depth, .025], a, a, b);
    if (chips) terrain.triangle([x, y, .025], [x + width * .68, y + depth, .025],
      [x - width * .24, y + depth * .54, .025], b, a, b);
  }
  return terrain.mesh(winterMaterial(), "alpine snowfield");
}

function fence(mesh: WinterMesh, start: Point, end: Point, count: number, height: number) {
  const random = randomSequence(count * 87 + (start[0] + 265) * 7521);
  const at = (t: number, lift: number): Point => [
    start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t, lift,
  ];
  for (let i = 0; i < count; i++) {
    const left = i / count, right = (i + 1) / count;
    for (const lift of [.38, .76]) {
      const heightA = height * lift + (random() - .5) * .65;
      const heightB = height * lift + (random() - .5) * .65;
      mesh.beam(at(left, heightA), at(right, heightB), 1.67, 1.56, 4,
        [0x79566a, 0xa0776f, 0x86616b, 0x684c64], 0x986b65);
      if (lift < .5) continue;
      const section = .25 + random() * .25;
      for (const [a, b, cap] of [[.025, section, light], [section + .12, .96, 0xd8d8ee]] as const) {
        mesh.beam(at(left + a / count, heightA + 1.63), at(left + b / count, heightB + 1.63),
          1.32 + random() * .29, 1.2, 5, [cap, cap, crust, crust, 0xcacdeb]);
      }
    }
  }
  for (let i = 0; i <= count; i++) {
    const [x, y] = at(i / count, 0);
    const h = height + (i % 3 - 1) * .45;
    mesh.block(x, y, 0, 4.2, 4.4, h, wood, 0xc09173, .31);
    mesh.block(x, y, h - .25, 5.5, 5.65, 2.19, 0xa2a4ce, light, .62);
    mesh.block(x + .65, y + 2.22, h * .77, .8, .38, .83, 0x57465e, 0x8a737f);
    mesh.block(x - .57, y + 2.22, h * .37, .85, .38, .72, 0x57465e, 0x8a737f);
    if (i % 3 === 0) mesh.rings(x, y + .9, 6.3, 4.1, 7,
      [[0, 1, crust], [1.75, .63, 0xc9cee9], [2.8, 0, light]], 750 + i);
  }
}

function lamppost(mesh: WinterMesh, x: number, y: number, height: number) {
  mesh.block(x, y, 0, 6.4, 5.4, 2.7, 0x696383, 0x9c94b1, .7);
  mesh.block(x, y, 2, 2.65, 2.45, height - 1.9, 0x685164, 0xa18485, .24);
  mesh.block(x, y, height - 5.35, 5.3, 4.55, 1.15, 0x57475f, 0xb28d86, .23);
  mesh.block(x, y, height - 4.2, 4, 3.55, 4.85, 0xe99b79, 0xffd999, .35);
  for (const a of [-1, 1]) for (const b of [-1, 1])
    mesh.block(x + a * 1.83, y + b * 1.65, height - 4.2, .45, .5, 5.04, 0x725569, 0x967279);
  mesh.rings(x, y, 3.6, 3.23, 8, [[height + .61, 1, 0x6c5568], [height + 2.6, .49, 0xd4ccdf],
    [height + 3.47, 0, light]], 14);
}

function cast(mesh: WinterMesh, x: number, y: number, rx: number, ry: number, shade: number) {
  const points = 18;
  for (let i = 0; i < points; i++) {
    const angle = i * 2 * Math.PI / points, next = (i + 1) * 2 * Math.PI / points;
    mesh.triangle([x, y, .052], [x + Math.cos(angle) * rx, y + Math.sin(angle) * ry, .052],
      [x + Math.cos(next) * rx, y + Math.sin(next) * ry, .052], shade);
  }
}

function pathPoint(path: readonly (readonly [number, number])[], i: number, t: number) {
  const a = path[Math.max(0, i - 1)]!, b = path[i]!, c = path[i + 1]!, d = path[Math.min(path.length - 1, i + 2)]!;
  const at = (a: number, b: number, c: number, d: number) =>
    .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  return { x: at(a[0], b[0], c[0], d[0]), y: at(a[1], b[1], c[1], d[1]) };
}

function oldPaths(mesh: WinterMesh) {
  const runner = [[177, -29], [179, -13], [158, 20], [112, 48], [54, 55], [-22, 57], [-80, 58], [-114, 59]] as const;
  const boots = [[-40, -28], [-45, -13], [-59, -1], [-82, 13], [-104, 21], [-132, 24]] as const;
  let lastX = 0, lastY = 0, spacing = 0, step = 0;
  for (let i = 0; i < boots.length - 1; i++) {
    for (let j = 0; j <= 18; j++) {
      const { x, y } = pathPoint(boots, i, j / 18);
      if (i === 0 && j === 0) { lastX = x; lastY = y; continue; }
      const dx = x - lastX, dy = y - lastY;
      const distance = Math.hypot(dx, dy);
      spacing += distance;
      if (spacing > 6.25 && distance > .01) {
        const side = step++ % 2 ? -1.95 : 1.95;
        const bx = x + side * dy / distance, by = y - side * dx / distance;
        const base = ground(projectCourt(bx, by, "snowball").y);
        mesh.block(bx, by + .56, .034, 2.55, 1.7, .006, base, tint(base, light, .23));
        mesh.block(bx, by, .038, 2.12, 1.45, .01, base, tint(base, 0x807cb5, .24), .004);
        spacing -= 6.25;
      }
      lastX = x; lastY = y;
    }
  }
  for (const offset of [-2.1, 2.1]) {
    let previous: Point | undefined;
    for (let i = 0; i < runner.length - 1; i++) {
      for (let j = 0; j <= 9; j++) {
        const { x, y } = pathPoint(runner, i, j / 9);
        const current: Point = [x, y + offset, .043];
        if (previous) {
          const alpha = .16 + Math.sin(i * 1.3 + j * .42) * .035;
          const base = ground(projectCourt(x, y, "snowball").y);
          const rgb = tint(base, 0x767bad, alpha);
          mesh.quad(previous, current, [x, y + offset + .67, .043],
            [previous[0], previous[1] + .67, .043], rgb, tint(base, light, .16));
        }
        previous = current;
      }
    }
  }
}

function cabinLight() {
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  const edge = cabin.y + cabin.depth / 2;
  const positions: number[] = [], colors: number[] = [];
  const amber = new Color(0xffbe8c);
  for (const [x, width, depth, alpha] of [[cabin.x - 39, 16, 6.5, .19], [cabin.x + 30, 19, 7.3, .19],
    [cabin.x + 4, 8, 6, .15]]) {
    const center = edge + depth + 1.8;
    const vertex = (u: number, v: number, opacity: number) => {
      positions.push(...winterPoint(u, v, .063).toArray());
      colors.push(amber.r, amber.g, amber.b, opacity);
    };
    for (let i = 0; i < 16; i++) {
      vertex(x, center, alpha);
      for (const angle of [i * Math.PI / 8, (i + 1) * Math.PI / 8])
        vertex(x + Math.cos(angle) * width, center + Math.sin(angle) * depth, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  const material = winterMaterial();
  material.transparent = material.forceSinglePass = true;
  material.depthWrite = false;
  const mesh = new Mesh(geometry, material);
  mesh.name = "amber reflections on snow";
  mesh.renderOrder = -1;
  return mesh;
}

export function buildWinterYard(group: Group) {
  const mesh = new WinterMesh();
  outline(mesh, SNOW_HALF_LENGTH + .8, SNOW_HALF_WIDTH + .65, .055, 0xcbd0ec);
  outline(mesh, SNOW_HALF_LENGTH - 1, SNOW_HALF_WIDTH - 1.1, .058, 0xdce0f4);
  oldPaths(mesh);

  const boundaries = { x: SNOW_HALF_LENGTH + 8, back: -SNOW_HALF_WIDTH - 8.6, front: SNOW_HALF_WIDTH + 21 };
  const { x, back, front } = boundaries;
  fence(mesh, [-x, back, 0], [x, back, 0], 14, 13);
  fence(mesh, [-x, front, 0], [x, front, 0], 14, 14.6);
  fence(mesh, [-x, back, 0], [-x, front, 0], 6, 13);
  fence(mesh, [x, back, 0], [x, front, 0], 6, 13);
  for (const dir of [-1, 1]) {
    lamppost(mesh, dir * (x + 3.35), back + 1.8, 24);
    lamppost(mesh, dir * (x + 3.35), front + 2.65, 19);
  }
  const foliage = [[-290, -76, 14, 8, 38], [-285, -29, 14, 9, 43], [-283, 31, 17, 10, 43],
    [-279, 74, 13, 9, 33], [290, -75, 17, 8, 40], [292, -25, 14, 9, 39], [286, 31, 17, 9, 49],
    [276, 73, 13, 8, 35]] as const;
  for (const [i, [a, b, w, d, h]] of foliage.entries()) fir(mesh, a, b, w, d, h, 124 + i, true);
  const random = randomSequence(10131);
  for (let i = 0; i < 45; i++) {
    const dir = i % 2 ? -1 : 1;
    const a = i < 27 ? dir * (x + 10 + random() * 65) : -232 + random() * 464;
    const b = i < 27 ? -83 + random() * 166 : front + 5 + random() * 43;
    mesh.rings(a, b, 2 + random() * 11, 2 + random() * 5.5, 8,
      [[0, 1, 0xadafdb], [1.8 + random() * 3.1, .62, 0xd0cfea], [4.9, 0, 0xe0dff2]], 548 + i);
  }

  const shadows = new WinterMesh();
  for (const p of SNOW_COVER) {
    cast(shadows, p.x + p.height * .072 + 2, p.y - 2.7, p.width * .61 + 4, p.depth * .63 + 2, 0x585077);
    cast(shadows, p.x + .65, p.y + .7, p.width * .525 + 1.1, p.depth * .53 + 1, 0x584d75);
  }
  const near = winterMaterial();
  near.transparent = true;
  near.forceSinglePass = true;
  near.depthWrite = false;
  near.opacity = .16;
  const castMesh = shadows.mesh(near, "soft cover contact shadows");
  castMesh.renderOrder = -2;
  group.add(surface(), mesh.mesh(winterMaterial(), "winter rails, trails and sideline woods"), castMesh, cabinLight());
}
