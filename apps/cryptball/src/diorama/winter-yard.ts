import {
  DoubleSide, MeshBasicMaterial, type Group,
} from "three";
import { SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../../sim/modes/snowball/spec";
import { projectCourt } from "../projection";
import { addWinterLanterns } from "./winter-lanterns";
import { fir } from "./winter-cover";
import { artSpace, randomSequence, tint, WinterMesh, type Point } from "./winter-mesh";
import { SnowPrints, castCover, castFence, castFir } from "./winter-snow-light";

const horizon = 0x9699d1;
const snow = 0xbac6e9;
const light = 0xdce5f5;
const crust = 0x99a7d4;
const wood = 0x9c726b;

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

const bands = [119, 128, 144, 169, 196, 235, 272, 305, 342, 390, 475, 560, 680, 790, 4096];
const columns = [-4096, -120, -28, 65, 154, 241, 325, 409, 496, 573, 660, 770, 4096];
function snowColor(x: number, y: number) {
  const wave = .5 + .5 * Math.cos((y - x * .21) * .051);
  const sweep = .5 + .5 * Math.sin(x * .012 + y * .022);
  const base = y <= 305 ? ground(y) : tint(snow, horizon, Math.min(.42, (y - 305) / 490));
  const surface = tint(tint(base, 0x718abd, .21 * wave), 0xe5d4e8, .26 * sweep);
  // The extra foreground on portrait screens falls into blue twilight.
  return tint(surface, 0x394678, Math.min(1, Math.max(0, (y - 360) / 370)));
}

function snowAt(x: number, y: number) {
  const col = columns.findIndex(value => value > x), row = bands.findIndex(value => value > y);
  const left = columns[col - 1]!, right = columns[col]!;
  const near = bands[row - 1]!, far = bands[row]!;
  const u = (x - left) / (right - left), v = (y - near) / (far - near);
  // Sample the same triangle as the snowfield, using its vertex gradient.
  return u >= v
    ? tint(tint(snowColor(left, near), snowColor(right, near), (u - v) / (1 - v)), snowColor(right, far), v)
    : tint(tint(snowColor(left, near), snowColor(left, far), (v - u) / (1 - u)), snowColor(right, far), u);
}

function surface() {
  const terrain = new WinterMesh(artSpace);
  for (let row = 1; row < bands.length; row++) {
    const a = bands[row - 1]!, b = bands[row]!;
    for (let i = 1; i < columns.length; i++) {
      const left = columns[i - 1]!, right = columns[i]!;
      terrain.shadedQuad([left, a, 0], [right, a, 0], [right, b, 0], [left, b, 0],
        [snowColor(left, a), snowColor(right, a), snowColor(right, b), snowColor(left, b)]);
    }
  }
  // Tiny drift facets are tinted to the local surface, leaving a quiet play lane.
  const random = randomSequence(821653);
  for (let i = 0; i < 830; i++) {
    const x = -130 + random() * 900, y = 121 + random() * 285;
    const chips = i % 7 === 0;
    const width = chips ? 3 + random() * 9 : .35 + random() * 2.4;
    const depth = chips ? 1.2 + random() * 3.6 : .38 + random() * .8;
    const base = snowAt(x, y);
    const a = tint(base, 0x7685b4, .036 + random() * .067);
    const b = tint(base, 0xece5f2, .09 + random() * .13);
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
        const foot = projectCourt(bx, by, "snowball");
        const base = snowAt(foot.x, foot.y);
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
          const foot = projectCourt(x, y, "snowball");
          const base = snowAt(foot.x, foot.y);
          const rgb = tint(base, 0x767bad, alpha);
          mesh.quad(previous, current, [x, y + offset + .67, .043],
            [previous[0], previous[1] + .67, .043], rgb, tint(base, light, .16));
        }
        previous = current;
      }
    }
  }
}

type Tree = readonly [x: number, y: number, width: number, depth: number, height: number];

function drift(mesh: WinterMesh, x: number, y: number, width: number, depth: number, height: number, seed: number) {
  const foot = projectCourt(x, y, "snowball");
  const base = snowAt(foot.x, foot.y);
  mesh.rings(x, y, width, depth, 11, [[.04, 1, base], [height * .27, .84, tint(base, 0x839acb, .23)],
    [height * .86, .47, tint(base, 0xe3ddf1, .37)], [height, 0, tint(base, 0xe3e7f5, .51)]], seed, .11);
}

function woodpile(mesh: WinterMesh, x: number, y: number) {
  const rear = y - 5, front = y + 5;
  const bark = [0x704c56, 0xa16856, 0x825455, 0x583f55];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 5 - row; i++) {
      const a = x + (i - 2 + row * .5) * 4.4;
      const h = 2.3 + row * 3.35;
      const end = front + Math.sin(i * 7 + row) * 1.65;
      mesh.beam([a, rear + i * .4, h + .22], [a + .45, end, h],
        2.35, 2.2, 7, bark, 0xc79069);
      mesh.beam([a + .45, end, h], [a + .45, end + .07, h], 1.38, 1.36, 6,
        [0xa5705e], 0xa5705e);
      mesh.beam([a + .45, end + .07, h], [a + .45, end + .14, h], .77, .76, 5,
        [0xc99774], 0xc99774);
    }
  }
  mesh.rings(x, y + 2.25, 8.9, 5.8, 9, [[9.35, 1, 0x8e9dc7], [10.75, .92, 0xc8d8ee],
    [11.7, .49, light], [11.8, 0, light]], 88);
}

function trailSign(mesh: WinterMesh, x: number, y: number) {
  mesh.block(x, y, 0, 3.6, 3, 19, 0x7f5a65, 0xb48070, .35);
  mesh.block(x + 2.7, y + 1.1, 11.5, 15.4, 1.7, 5.55, 0x2e6265, 0x749e98, .25);
  const a = x + 10.2, b = y + 2;
  mesh.triangle([a, b, 11.5], [a + 4.2, b, 14.4], [a, b, 17.05], 0x568c84, 0x85ae9b, 0x669b8b);
  mesh.quad([x - .7, b, 13.45], [x + 7, b, 13.45], [x + 7, b, 14.6], [x - .7, b, 14.6], 0xe3e4db);
  mesh.triangle([x + 5.9, b, 12.37], [x + 8.9, b, 14.02], [x + 5.9, b, 15.67], 0xe3e4db);
  mesh.rings(x + 1.75, y + 1.1, 7.2, 1.6, 9,
    [[16.85, 1, crust], [18.1, .88, light], [18.35, 0, light]], 91);
}

function sled(mesh: WinterMesh, x: number, y: number) {
  for (const edge of [-1, 1]) {
    const a = x + edge * 4.5;
    mesh.beam([a, y - 8, 1.3], [a + 2, y + 6, 1.3], .59, .56, 5, [0x454359, 0x72758b]);
    mesh.beam([a - 1, y - 10, 3.85], [a, y - 8, 1.3], .56, .59, 5, [0x454359, 0x777590]);
    for (const row of [-4, 3]) mesh.block(a + .85, y + row, 1.05, 1.15, 1.35, 2.85, 0x634756, 0xb4826d);
  }
  for (let i = 0; i < 5; i++) {
    const a = x - 3.6 + i * 2.1;
    mesh.beam([a, y - 7.8, 4], [a + 2, y + 5.7, 4], .97, .95, 4,
      [0xa35355, 0xb9675c, 0xcd866c, 0x8e505c]);
  }
}

export function buildWinterYard(group: Group) {
  const mesh = new WinterMesh();
  const shadows = new SnowPrints(.069);
  const lamps = new SnowPrints(.082);
  outline(mesh, SNOW_HALF_LENGTH - 1, SNOW_HALF_WIDTH - 1.1, .058, 0xd1dbf2);
  oldPaths(mesh);

  const x = SNOW_HALF_LENGTH + 8, back = -SNOW_HALF_WIDTH - 8.6, front = SNOW_HALF_WIDTH + 21;
  const rails = [
    [[-x, back, 0], [x, back, 0], 14, 13],
    [[-x, front, 0], [x, front, 0], 14, 14.6],
    [[-x, back, 0], [-x, front, 0], 6, 13],
    [[x, back, 0], [x, front, 0], 6, 13],
  ] as const;
  for (const [start, end, count, height] of rails) {
    fence(mesh, start, end, count, height);
    castFence(shadows, start, end, count, height);
  }
  for (const side of [-1, 1]) {
    for (const [y, height] of [[back + 1.8, 24], [front + 2.65, 19]]) {
      const a = side * (x + 3.35);
      lamppost(mesh, a, y, height);
      shadows.cast([[a - 2.4, y, 0], [a + 2.4, y, 0], [a, y, height]], 2, .33);
      lamps.pool(a, y + 1.25, 12, 6, 0xffb476, .39);
    }
  }

  // Each bank has its own silhouette and a foreground gap beside the players.
  const trees: readonly Tree[] = [
    [-302, -80, 15, 9, 43], [-330, -72, 19, 10, 63], [-295, -64, 11, 7, 33],
    [-319, 8, 20, 11, 70], [-292, 19, 15, 9, 46], [-339, 35, 18, 12, 62],
    [-291, 73, 13, 9, 36], [-270, 127, 14, 8, 53],
    [309, -83, 20, 12, 69], [288, -76, 12, 8, 42], [333, -68, 17, 9, 55],
    [325, -9, 16, 9, 48], [291, 32, 17, 9, 54], [317, 56, 21, 13, 72],
    [280, 85, 13, 8, 36], [271, 127, 15, 8, 49],
  ];
  for (const [i, [a, b, w, d, h]] of trees.entries()) {
    fir(mesh, a, b, w, d, h, 124 + i, i % 3 !== 1);
    castFir(shadows, a, b, w, d, h);
    drift(mesh, a - 2, b + 1, w * .58, d * .65, 2.4, 314 + i);
  }
  // Frame the lower corners and the extra snow visible on tall displays.
  // The crowns stop below the near rail, out of every playable lane.
  for (const sign of [-1, 1]) {
    for (const [a, b, w, d, h, seed] of [
      [199, 180, 37, 24, 68, 296], [171, 194, 28, 16, 57, 245], [123, 227, 39, 21, 77, 117],
    ]) {
      fir(mesh, sign * a, b, w, d, h, seed + sign, true);
      castFir(shadows, sign * a, b, w, d, h);
    }
  }
  addWinterLanterns(group, mesh, x, back, front);
  const random = randomSequence(10131);
  for (let i = 0; i < 36; i++) {
    const side = i % 2 ? -1 : 1;
    const a = i < 22 ? side * (x + 14 + random() * 76) : -230 + random() * 460;
    const b = i < 22 ? -87 + random() * 180 : front + 8 + random() * 54;
    drift(mesh, a, b, 5 + random() * 22, 2 + random() * 6.2, 1.1 + random() * 3.1, 548 + i);
  }
  for (const [a, b, w, d, height] of [[-286, -18, 27, 8, 4], [278, -49, 21, 7, 4],
    [-213, 118, 27, 8, 4.5], [200, 127, 34, 8, 5.2], [299, 81, 32, 9, 5.5]]) {
    drift(mesh, a, b, w, d, height, 91 + a);
  }
  trailSign(mesh, -268, -43);
  woodpile(mesh, 275, -51);
  sled(mesh, 268, 8);
  lamppost(mesh, 270, -42, 14.5);
  lamps.pool(270, -41, 9, 4.8, 0xffba75, .35);

  for (const prop of SNOW_COVER) castCover(shadows, prop);
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  const door = cabin.y + cabin.depth / 2;
  for (const [a, offset, width, depth, alpha] of [[-39, 7.7, 19, 9, .33], [30, 8.8, 21, 10, .35], [4, 4.1, 9, 7, .26]]) {
    lamps.pool(cabin.x + a, door + offset, width, depth, 0xffb77b, alpha);
  }
  group.add(surface(), mesh.mesh(winterMaterial(), "winter rails, trails and sideline woods"),
    shadows.mesh(winterMaterial(), "alpine cast shadows", -2),
    lamps.mesh(winterMaterial(), "amber reflections on snow", -1));
}
