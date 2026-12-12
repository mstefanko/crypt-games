import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { randomSequence, tint, WinterMesh, type Point } from "./winter-mesh";

type Cover = (typeof SNOW_COVER)[number];
const snow = 0xe6e9f8;
const ice = 0xa2afd9;
const white = 0xfcf6fa;
const bark = [0x9d644b, 0xb98060, 0x7f503f, 0x694252, 0x874d42, 0xab7051];
const wood = 0x905a47;
const endgrain = 0xc99163;
const iron = 0x494062;
const teal = 0x4da991;
const spruceGreen = [0x456065, 0x3a5965, 0x3e5a69, 0x3a5368];

function nail(mesh: WinterMesh, x: number, y: number, h: number) {
  mesh.block(x, y, h, 1, .4, .85, iron, 0x9a8c9b);
}

function ties(mesh: WinterMesh, cover: Cover, height: number) {
  for (const direction of [-1, 1]) for (const side of [-1, 1]) {
    const x = cover.x + side * (cover.width / 2 - 7);
    const y = cover.y + direction * cover.depth / 2;
    mesh.block(x, y - direction * 1.1, height - 1, 4.8, 2.1, 1.5, 0x2d766e, 0xa2e6cd, .3);
    mesh.quad([x - 2.4, y, height - .4], [x + 2.4, y, height - .4],
      [x + 1.8, y + direction * .32, height - 4], [x - 1.6, y + direction * .32, height - 4.7], teal, 0x1d5e66);
    mesh.quad([x - 1.8, y + direction * .33, height - 1.5], [x + 1.7, y + direction * .33, height - 1.5],
      [x + 1.7, y + direction * .33, height - 2.1], [x - 1.8, y + direction * .33, height - 2.1], 0xb6e8d6);
  }
}

function mound(mesh: WinterMesh, p: Cover) {
  // Packed inside faces and a shallow, faceted drift with a shoveled lip.
  mesh.block(p.x, p.y, 0, p.width, p.depth, 6.2, 0xa4b0d9, 0xc4c9e7, .75);
  mesh.rings(p.x - 2, p.y, p.width / 2 - 1, p.depth / 2 - .5, 12,
    [[3, .99, 0xa3b0d9], [10, .98, 0xc1ccea], [13.4, .84, snow],
      [16, .43, 0xf7f3fa], [16, 0, 0xf9f2fa]], 1001);
  for (const direction of [-1, 1]) {
    const face = p.y + direction * (p.depth / 2 - 1.7);
    mesh.quad([p.x - 22, face, 14], [p.x + 21, face, 14], [p.x + 21, face + direction * 1.4, 10],
      [p.x - 22, face + direction * 1.4, 10.5], 0xf3f2fa, 0xbfcde6);
  }
  ties(mesh, p, 13.8);
}

function crib(mesh: WinterMesh, p: Cover) {
  const left = p.x - p.width / 2;
  const right = p.x + p.width / 2;
  mesh.block(p.x, p.y, 0, p.width, p.depth, 1.15, ice, 0xc7cde9, .35);
  for (const side of [-1, 1]) {
    mesh.block(p.x + side * (p.width / 2 - 4), p.y, 0, 3.6, p.depth, 2.3, 0x5d4054, 0x91664d, .2);
    for (const depth of [-1, 1])
      mesh.block(p.x + side * (p.width / 2 - 1.6), p.y + depth * (p.depth / 2 - 1.55),
        1, 3.2, 3.1, 12, wood, endgrain, .3);
  }
  for (let row = 0; row < 3; row++) {
    const offsets = row === 1 ? [-5.9, 0, 5.9] : [-6.4, -.3, 5.9];
    offsets.forEach((offset, i) => {
      const x0 = left + (row * 2 + i) % 3 * .8;
      const x1 = right - (row + i * 2) % 3 * .72;
      const h = 4 + row * 3.9;
      mesh.beam([x0, p.y + offset, h], [x1, p.y + offset, h + .17], 3.05, 2.75, 8, bark, endgrain);
      for (const [x, step] of [[x0, -.035], [x1, .035]]) {
        mesh.beam([x, p.y + offset, h], [x + step, p.y + offset, h], 1.77, 1.77, 8, [0xa96d51], 0xa96d51);
        mesh.beam([x + step, p.y + offset, h], [x + step * 2, p.y + offset, h], 1.25, 1.25, 7, [0xd09c6c], 0xd09c6c);
      }
      if (row === 2) {
        mesh.rings(p.x + i * 1.4 - 1, p.y + offset, p.width * .47, 3.1, 9,
          [[12.5, 1, ice], [14.9, .96, snow], [16, .57, white], [16, 0, white]], 191 + i);
      }
    });
  }
  ties(mesh, p, 14.4);
}

function shed(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  mesh.block(x, y, 0, p.width, p.depth, 7.1, 0x635067, 0xa9876c, .4);
  // Short elevated platform with a pair of readable approaches along the play axis.
  for (const side of [-1, 1]) {
    const a = x + side * 13.15;
    for (const edge of [-1, 1]) {
      const b = y + edge * 7.65;
      mesh.block(a, b, 0, 4.5, 3.9, 13.1, wood, endgrain, .35);
      nail(mesh, a, b + edge * 1.99, 6.5);
      nail(mesh, a, b + edge * 1.99, 10.5);
    }
    mesh.beam([a, y - 7.4, 5.3], [a, y + 7.4, 12], 1.15, 1.15, 4, bark);
    mesh.block(a, y, 11, 4.4, 18.7, 3.2, wood, endgrain, .3);
    mesh.rings(a, y, 2.2, 9.3, 8, [[14.1, 1, ice], [15.8, .91, snow], [16, 0, white]], 24 + side);
  }
  for (let i = 0; i < 6; i++) {
    mesh.block(x - 10.1 + i * 4.05, y, 12.5, 3.82, 8.4, 2.6, wood, i % 2 ? 0xb08060 : 0xc19672, .18);
    if (i !== 2 && i !== 3)
      mesh.block(x - 10.1 + i * 4.05, y + (i % 2 ? 1 : -1), 15.08, 3.36, 4.9, .92, ice, snow, .31);
  }
  for (const dir of [-1, 1]) {
    for (const side of [-1, 1]) {
      const a = x + side * 7;
      mesh.beam([a, y + dir * 9.2, .65], [a, y + dir * 4.15, 14.7], 1.13, 1.04, 4,
        [0x285c61, 0x458f82, 0x64b5a0, 0x386f70]);
    }
    for (let i = 0; i < 4; i++) {
      const h = 2.4 + i * 3.1;
      const b = y + dir * (9.5 - i * 1.31);
      mesh.block(x, b, h, 14.6, 1.8, 1.3, 0x406e6a, i === 3 ? 0xbcead7 : 0x7fc6ac, .17);
      for (const side of [-1, 1]) nail(mesh, x + side * 6.3, b + dir * .93, h + .25);
    }
  }
}

function snowman(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  mesh.block(x, y, 0, p.width, p.depth, 1.3, ice, snow, .42);
  mesh.rings(x - .5, y, 8.8, 6.8, 10, [
    [.15, .62, ice], [4.5, .94, 0xc5ceea], [10.5, 1, snow], [16.4, .74, white], [18.5, .42, snow], [19, 0, snow],
  ], 26);
  mesh.rings(x, y, 7.5, 5.75, 10, [
    [15.4, .61, ice], [20.6, 1, 0xcbd6ee], [27.2, .88, white], [31, .42, snow], [31.25, 0, snow],
  ], 343);
  mesh.rings(x + .65, y, 5.6, 5.1, 10, [
    [28.2, .61, ice], [33, 1, snow], [38.2, .94, white], [41.4, .53, snow], [42.4, 0, snow],
  ], 67);
  mesh.rings(x + .65, y, 6.5, 5.5, 10, [[39.1, .95, 0x292b4c], [40.4, 1, 0x534763],
    [41.1, .69, 0x2f2f4a], [46.5, .62, 0x414059], [47, .51, snow], [47, 0, snow]], 58);
  mesh.rings(x + .65, y, 4.2, 3.8, 10, [[41, 1, 0xa03d58], [43.2, .98, 0xd36460]], 65, .025);
  mesh.rings(x + .3, y, 6.15, 5.2, 10, [[28.45, 1, 0xa43f55], [30.6, .99, 0xe27a66]], 51, .05);
  mesh.quad([x + 3.1, y + 5.13, 30], [x + 5.5, y + 4.7, 29.9], [x + 6.0, y + 5.34, 20],
    [x + 3.2, y + 5.8, 21], 0xc96160, 0x9e4961);
  for (const h of [21, 25]) mesh.block(x - .6, y + 5.65, h, 1.25, .75, 1.2, iron, 0x584861, .14);
  for (const side of [-1, 1]) {
    mesh.block(x + .55 + side * 2.15, y + 4.55, 35.2, 1.19, .88, 1.9, 0x302846, 0x62536e, .19);
    mesh.beam([x + side * 5.2, y + .8, 23], [x + side * 8.2, y + 1.7, 27.4 - side],
      .67, .38, 5, bark);
    mesh.beam([x + side * 7.1, y + 1.4, 26.5 - side], [x + side * 8.6, y + .9, 29 - side],
      .34, .15, 4, bark);
  }
  mesh.beam([x + .74, y + 4.8, 34.3], [x + 1.58, y + 7.65, 33.7],
    1.42, .15, 6, [0xe89256, 0xfeac6b, 0xba5b4d], 0xd88454);
  for (let i = 0; i < 3; i++)
    mesh.block(x - .1 + i * .8, y + 4.86, 32.25 - Math.sin(i * 1.55) * .25, .4, .52, .5, iron, iron);
}

/** Branch whorls are staggered and cut into loaded boughs. Their low, open
 * trunk leaves the physical footprint legible from the side. */
export function fir(mesh: WinterMesh, x: number, y: number, width: number, depth: number,
  height: number, variant: number, distant = false) {
  const random = randomSequence(variant);
  mesh.beam([x, y, 0], [x - width * .04, y, height * .92], width * .29, width * .058, 8, bark);
  const under = distant ? 0x6b638e : spruceGreen[variant % spruceGreen.length]!;
  const cap = distant ? 0xa39bc7 : 0xcbd7ec;
  const levels = distant ? 5 : 8;
  for (let i = 0; i < levels; i++) {
    const t = i / (levels - 1);
    const h = height * (.27 + t * .63);
    const spread = 1 - t * .686;
    const points = distant ? 8 : 12;
    const ring = Array.from({ length: points }, (_, j) => {
      const a = (j + i * .39) / points * 2 * Math.PI;
      const radius = spread * (.69 + random() * .15 + (j % 2 ? 0 : .28));
      const end: Point = [x + Math.cos(a) * width * radius, y + Math.sin(a) * depth * radius,
        h + (random() - .65) * height * .06];
      const shoulder: Point = [x + (end[0] - x) * (.62 + random() * .2), y + (end[1] - y) * .69,
        end[2] + height * (.044 + random() * .029)];
      return { end, shoulder };
    });
    const peak: Point = [x - t * width * .063, y, Math.min(height, h + height * (i === levels - 1 ? .11 : .235))];
    for (const [j, point] of ring.entries()) {
      const next = ring[(j + 1) % points]!;
      const side = tint(under, 0x25354e, random() * .34);
      const edge = tint(cap, 0x746ca7, .1 + random() * .31);
      mesh.triangle([x, y, h + 1.2], point.end, next.end, side);
      mesh.quad(point.end, next.end, next.shoulder, point.shoulder, side, edge);
      const bare = !distant && (i * 7 + j) % 11 < 3;
      const seam = bare ? tint(under, 0x799291, .28) : edge;
      mesh.triangle(point.shoulder, next.shoulder, peak, seam, seam, tint(cap, white, random() * .42));
      if (j % 2 === 0 && !distant) {
        const [tx, ty, tz] = point.end;
        mesh.triangle([tx, ty, tz + .14], [tx * .79 + x * .21, ty * .79 + y * .21, tz + 1.2],
          [point.shoulder[0], point.shoulder[1], point.shoulder[2] + .1], 0xe0e4f4, ice, snow);
      }
    }
  }
}

function birch(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  const bare = [0xdcd8e8, 0xf5e9ee, 0xbdb5d4, 0xa09bbd, 0xe2dce8, 0xf4e9e8];
  mesh.block(x, y, 0, p.width, p.depth, 1.55, ice, snow, .46);
  const forks: Point[] = [[x, y, 0], [x - .8, y, 23], [x + 1.6, y + .4, 43],
    [x - .18, y - .6, 60], [x + 2.5, y + .9, 75], [x + .1, y + 1.35, 89]];
  const widths = [5.5, 4.7, 3.2, 2.45, 1.51, .21];
  for (let i = 1; i < forks.length; i++) {
    const from = forks[i - 1]!, to = forks[i]!;
    mesh.beam(from, to, widths[i - 1]!, widths[i]!, 8, bare);
    const r = randomSequence(i * 27);
    for (let j = 0; j < 5; j++) {
      const t = .1 + r() * .8;
      const cx = from[0] * (1 - t) + to[0] * t;
      const cy = from[1] * (1 - t) + to[1] * t;
      const h = from[2] * (1 - t) + to[2] * t;
      const radius = (widths[i - 1]! * (1 - t) + widths[i]! * t) * .931;
      const w = radius * (.35 + r() * .55);
      const start = cx - radius * .58 + r() * radius * .87;
      mesh.quad([start, cy + radius + .035, h], [start + w, cy + radius + .035, h + .32],
        [start + w * .79, cy + radius + .035, h + (j % 3 ? 1.03 : 1.55)],
        [start + .12, cy + radius + .035, h + .95], j % 2 ? 0x61536d : 0x8c7c92);
    }
  }
  for (const [i, direction, width, reach, depth] of [
    [1, -1, 2.2, 16, -1], [2, 1, 2.35, 21, 3], [3, -1, 1.75, 18, -.5], [4, 1, 1.2, 13, -2.5],
  ] as const) {
    const from = forks[i]!;
    const elbow: Point = [from[0] + direction * reach * .51, y + depth * .46, from[2] + 7];
    const tip: Point = [from[0] + direction * reach, y + depth, Math.min(88, from[2] + 16)];
    mesh.beam(from, elbow, width, width * .61, 6, bare);
    mesh.beam(elbow, tip, width * .61, .17, 5, bare);
    mesh.beam(elbow, [elbow[0] + direction * 3.5, elbow[1] + 1.2, elbow[2] + 9.4], width * .36, .17, 5, bare);
    mesh.beam([elbow[0], elbow[1], elbow[2] + width * .47],
      [tip[0] - direction * 1.85, tip[1], tip[2] - 1.3], width * .49, .08, 5, [snow, ice, snow]);
  }

  // A hand-painted bird box, overhanging shake roof, perch and bracket.
  const bx = x - 2.9, by = y + 6.8;
  mesh.beam([bx, y + 3.1, 49.5], [bx, by + 2.4, 54.9], 1.05, .75, 4, [0x6b545f]);
  mesh.block(bx, by, 54, 8.5, 6.6, 10, 0x659a99, 0x8dbfb0, .25);
  mesh.block(bx, by + 3.38, 55, 7.25, .48, 8.5, 0xb08d70, 0xd9b08b, .15);
  mesh.beam([bx, by + 3.3, 60.15], [bx, by + 3.75, 60.15], 1.52, 1.46, 8, [0x453852], 0x302942);
  mesh.beam([bx, by + 3.5, 57.35], [bx, by + 5.22, 57.12], .52, .44, 6, [wood], endgrain);
  for (const side of [-1, 1]) {
    const a = bx + side * 5.38;
    mesh.quad([bx, by - 4, 67.7], [a, by - 4, 63.2], [a, by + 4.2, 63.2], [bx, by + 4.2, 67.7], 0x626181, 0x866b80);
    mesh.quad([bx, by - 4, 68.85], [a, by - 4, 64.15], [a, by + 4, 64.15], [bx, by + 4, 68.85], 0xdde4f4, snow);
  }
}

function window(mesh: WinterMesh, x: number, y: number, base: number, width: number, height: number) {
  mesh.block(x, y, base - 1.1, width + 3, 1.52, height + 2.4, 0x624452, 0xb78b6d, .23);
  mesh.block(x, y + .8, base, width, .58, height, 0xf5ac66, 0xffddb1, .16);
  const face = y + 1.105;
  mesh.quad([x - width / 2 + .25, face, base + .2], [x + width / 2 - .25, face, base + .2],
    [x + width / 2 - .25, face, base + height - .22], [x - width / 2 + .25, face, base + height - .22],
    0xffda89, 0xd9775a);
  mesh.block(x, face, base + height * .55, width + .08, .49, .9, 0x8b554b, 0xc78561);
  mesh.block(x, face, base, 1.1, .62, height, 0x8f544b, 0xc78561);
  mesh.block(x, face + .45, base - 1.15, width + 4.51, 2.4, 1.33, 0x8b5760, 0xc19b89, .22);
  mesh.rings(x + .65, face + .3, width * .51, 1.24, 7,
    [[base + .15, .94, ice], [base + .98, .75, snow], [base + 1.15, 0, white]], 75);
}

function dormer(mesh: WinterMesh, x: number, y: number) {
  const half = 10.4, front = y + 11.1;
  const sill = 66.4, spring = 77.2, ridge = 87.2;
  mesh.block(x, front - 2.55, sill, 2 * half, 5.17, spring - sill, 0x925e5e, 0xb78672);
  mesh.triangle([x - half, front, spring], [x + half, front, spring], [x, front, ridge], 0xa37463);
  for (const side of [-1, 1]) {
    mesh.triangle([x + side * half, front, sill], [x + side * half, front, spring],
      [x + side * half, y + .7, spring], 0x7b5965);
    const edge = x + side * (half + 1.4);
    mesh.quad([x, y - 1, ridge + .68], [edge, y + 1.25, spring + .39],
      [edge, front + .95, spring + .39], [x, front + .95, ridge + .68], 0x5f526e);
    mesh.quad([x, y - 1, ridge + 2.3], [edge, y + 1.25, spring + 2.18],
      [edge, front + 1.06, spring + 2.18], [x, front + 1.06, ridge + 2.3], snow, white);
    mesh.beam([x, front + .99, ridge + 1.8], [edge, front + 1.09, spring + 1.49], .82, .78, 4,
      [0x8d7894, 0xb7a9c4, 0xe3e7f6, snow]);
  }
  window(mesh, x, front + .22, sill + .8, 8.4, 8.6);
  mesh.block(x, front + .15, spring + 1.55, 2.6, .62, 1.7, 0x675267, 0xa5898d, .19);
}

export function cabinChimney(p: Cover): Point {
  return [p.x - p.width * .28, p.y + 4.45, p.height];
}

function cabin(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  const left = x - p.width / 2, right = x + p.width / 2;
  const back = y - p.depth / 2, front = y + p.depth / 2;
  const eave = 57, ridge = 89;
  mesh.block(x, y, 0, p.width, p.depth, 5.7, 0x686384, 0x8b87a3, .9);
  for (let course = 0; course < 10; course++) {
    const h = 5.95 + course * 5.02;
    const face = [0xa86450, 0xa36b53, 0xb17a5a, 0xb2775a][course % 4]!;
    mesh.block(x, y, h, p.width, p.depth, 4.91, face, tint(face, 0xe3a77e, .22), 1.03);
    for (const side of [-1, 1]) {
      const a = x + side * (p.width / 2 - 2.25);
      const depth = front - 2.5;
      if (course % 2 === 0)
        mesh.beam([a, depth - .4, h + 2.39], [a, front + .08, h + 2.39], 2.32, 2.35, 8, bark, endgrain);
      else
        mesh.beam([a, depth - .55, h + 2.43], [a + side * 2.29, depth - .55, h + 2.43], 2.25, 2.36, 8, bark, endgrain);
    }
  }
  const random = randomSequence(156);
  for (let i = 0; i < 74; i++) {
    const a = left + 4 + random() * (p.width - 15);
    const h = 7.2 + (i % 10) * 5.02 + random() * 2.2;
    const width = 1.4 + random() * 10;
    mesh.triangle([a, front + .033, h], [a + width, front + .033, h + .23],
      [a + width * .29, front + .033, h + .63], i % 3 ? 0x80545a : 0xcb9069);
  }

  // Tight board-and-batten gables and an exposed row of staggered shake ends.
  for (const end of [left, right]) {
    mesh.triangle([end, back, eave - 2.2], [end, front, eave - 2.2], [end, y, ridge], 0x8a6263, 0x9f6b60, 0xa47868);
    for (let i = 0; i < 6; i++) {
      const depth = (i - 2.5) * 3.7;
      const top = ridge - Math.abs(depth) / (p.depth / 2) * (ridge - eave);
      mesh.block(end + Math.sign(end - x) * .15, y + depth, eave - 2, .46, .48, top - eave + .2, 0xa77a67, 0xc5997c);
    }
  }
  for (const side of [-1, 1]) {
    const edgeY = y + side * (p.depth / 2 + 1.8);
    const edgeH = eave - 1.5;
    for (let row = 0; row < 6; row++) {
      const t0 = row / 6, t1 = (row + 1) / 6;
      const at = (t: number) => [y + (edgeY - y) * t, ridge + (edgeH - ridge) * t] as const;
      const [z0, h0] = at(t0), [z1, h1] = at(t1);
      for (let i = -1; i < 16; i++) {
        const a = Math.max(left - 1.45, left - 1.45 + (i + (row % 2) * .52) * 8.11);
        const b = Math.min(right + 1.45, a + (i < 0 ? .46 : 7.99));
        if (b <= a) continue;
        const shake = tint(0x52475d, 0x887085, random() * .57);
        mesh.quad([a, z0, h0], [b, z0, h0], [b, z1, h1], [a, z1, h1], shake, tint(shake, 0xc2acc0, .18));
        mesh.quad([a, z1, h1 - .84], [b, z1, h1 - .84], [b, z1, h1], [a, z1, h1], 0x48354d);
      }
    }

    // A thick offset cornice leaves jagged shingle ends along the eaves.
    for (let i = 0; i < 26; i++) {
      const a = left - 1.7 + i / 26 * (p.width + 3.4);
      const b = left - 1.7 + (i + 1) / 26 * (p.width + 3.4);
      const lip = (k: number) => .91 + .054 * Math.sin(k * .87) + .017 * Math.cos(k * 2.6);
      const snowH = (t: number) => ridge + (edgeH - ridge) * t + 2.28;
      const snowY = (t: number) => y + (edgeY - y) * t;
      const cap = tint(side > 0 ? snow : 0xc8c7e6, white, random() * .46);
      const point = (cx: number, t: number): Point => [cx, snowY(t), snowH(t)];
      mesh.quad(point(a, 0), point(b, 0), point(b, .57), point(a, .57), cap);
      mesh.quad(point(a, .57), point(b, .57), point(b, lip(i + 1)), point(a, lip(i)), cap, tint(cap, ice, .26));
      if (side > 0 && i % 3 !== 1) {
        const t = .28 + random() * .53;
        const mark = (x: number, fraction: number): Point => [x, snowY(fraction), snowH(fraction) + .045];
        mesh.triangle(mark(a + 1.2, t), mark(b + 2.3, t + .02), mark(b - .75, t + .053),
          tint(cap, ice, .22), tint(cap, ice, .11), tint(cap, white, .4));
      }
      const [ax, ay, az] = point(a, lip(i));
      const [bx, by, bz] = point(b, lip(i + 1));
      mesh.quad([ax, ay, az], [bx, by, bz], [bx, by, bz - 2.19], [ax, ay, az - 2.19],
        0xdbe2f5, 0xabaed4);
      if (side > 0 && i % 5 !== 0) {
        const sx = ax + (bx - ax) * .4;
        mesh.triangle([sx - .58, ay, az - 1.65], [sx + .69, ay, az - 1.5],
          [sx + .24, ay + .13, az - 3.3 - random() * 2.4], 0xe6ebf7, 0xd7def0, 0x9aabd5);
      }
    }
    for (const end of [left - 1.55, right + 1.55])
      mesh.beam([end, y, ridge - .35], [end, edgeY, edgeH], 1.33, 1.04, 4, [0x66495b, 0xac7872, 0x8d606a]);
  }

  // Round-top door, forge-metal strap hinges, sill and amber coach lamp.
  const doorX = x - 11;
  mesh.block(doorX, front + .3, 5.5, 18.7, 1.5, 30.5, 0x4c3b52, 0x9b685a, .35);
  mesh.rings(doorX, front + .27, 9.35, .75, 10, [[35, 1, 0x684a56], [39.5, .68, 0x9b685a], [41, 0, 0xa27563]], 4, .018);
  for (let i = 0; i < 7; i++) {
    const a = doorX - 6.6 + i * 2.2;
    mesh.block(a, front + 1.13, 6, 2.04, .54, 30.8 + 3.15 * Math.sin((i + .5) / 7 * Math.PI),
      i % 2 ? 0x724c55 : 0x80545a, 0xaa7865, .11);
  }
  for (const h of [12.5, 29.2]) {
    mesh.block(doorX - 5.07, front + 1.53, h, 5.95, .8, 1.2, iron, 0x756274, .22);
    nail(mesh, doorX - 3.25, front + 1.96, h + .26);
  }
  mesh.block(doorX + 4.7, front + 1.7, 18.2, 1.35, .8, 2, 0x9c6754, 0xeeaf73, .2);
  mesh.block(doorX, front + .9, 1.3, 21.4, 3.9, 4.55, 0x91819a, 0xc2b6c9, .43);
  const lamp = doorX + 15;
  mesh.block(lamp, front + 1.9, 30.6, 4.5, 3.1, 1.2, iron, 0x945f55, .27);
  mesh.block(lamp, front + 1.98, 31.7, 3.5, 2.8, 5.3, 0xffb660, 0xffe3a0, .19);
  mesh.block(lamp, front + 1.9, 36.85, 5, 3.8, 1.63, iron, 0xd2b4aa, .33);
  mesh.beam([lamp, front + 1.9, 38.15], [lamp, front + .15, 40.5], .56, .53, 5, [iron]);
  window(mesh, x - 39, front + .37, 18, 18.5, 17.5);
  window(mesh, x + 30, front + .37, 19, 23, 18.5);
  for (const [center, width, base, height] of [[x - 39, 18.5, 18, 17.5], [x + 30, 23, 19, 18.5]]) {
    for (const side of [-1, 1]) {
      const a = center + side * (width / 2 + 4.09);
      mesh.block(a, front + .61, base, 4.6, 1.31, height, 0x687a80, 0x91a5a1, .28);
      for (let i = 1; i <= 5; i++)
        mesh.block(a, front + 1.26, base + i * height / 6, 3.38, .43, .63, 0x536471, 0x82918a);
    }
  }
  dormer(mesh, x + 29, y);

  const [cx, cy, top] = cabinChimney(p);
  for (let h = 71, i = 0; h < top - 3; h += 4.2, i++) {
    mesh.block(cx, cy, h, 10.4, 7.45, 4, i % 2 ? 0xa97f84 : 0x8d6878, 0xb6929a, .27);
    for (const side of [-1, 1]) {
      const a = cx + side * (i % 2 ? 1.9 : 3.4);
      mesh.block(a, cy + 3.76, h + 1.14, .48, .31, 2.78, 0x785769, 0x785769);
    }
  }
  mesh.block(cx, cy, top - 4.35, 12.45, 8.9, 2.4, 0x8b697c, 0xb59bab, .37);
  for (const side of [-1, 1]) {
    mesh.block(cx + side * 5, cy, top - 2, 2.4, 9, 2, 0xa2a6ca, snow, .56);
    mesh.block(cx, cy + side * 3.54, top - 2.1, 8, 1.97, 1.88, ice, snow, .45);
  }
  mesh.block(cx, cy, top - 2.75, 8.15, 5.41, .35, 0x524054, 0x42374f);
}

export function buildCover(mesh: WinterMesh, cover: Cover) {
  switch (cover.kind) {
    case "yard-mound": mound(mesh, cover); break;
    case "yard-crib": crib(mesh, cover); break;
    case "yard-shed": shed(mesh, cover); break;
    case "yard-snowman": snowman(mesh, cover); break;
    case "yard-spruce":
      mesh.block(cover.x, cover.y, 0, cover.width, cover.depth, 1.7, ice, snow, .75);
      fir(mesh, cover.x, cover.y, 26, 18, cover.height, 14);
      break;
    case "yard-birch": birch(mesh, cover); break;
    case "yard-cabin": cabin(mesh, cover); break;
  }
}
