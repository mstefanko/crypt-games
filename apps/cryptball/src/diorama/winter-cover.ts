import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { randomSequence, tint, WinterMesh, type Point } from "./winter-mesh";

type Cover = (typeof SNOW_COVER)[number];
const snow = 0xd9e2f5;
const ice = 0x8d9bc9;
const white = 0xefe7f2;
const bark = [0x9d644b, 0xb98060, 0x7f503f, 0x694252, 0x874d42, 0xab7051];
const wood = 0x905a47;
const endgrain = 0xc99163;
const iron = 0x494062;
const teal = 0x4da991;
const spruceGreen = [0x327768, 0x2f6962, 0x38746d, 0x2b625f];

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
  // Shovel-cut face, blue compacted layers and wind-shaped powder on top.
  mesh.block(p.x, p.y, 0, p.width, p.depth, 7.3, 0x838fb8, 0xbfc7e4, .85);
  mesh.rings(p.x, p.y - .5, p.width * .476, p.depth * .46, 14,
    [[4, 1, 0x8397c7], [9, .99, 0xa9bee0], [12.7, .94, 0xd0def2],
      [15, .69, snow], [16, .33, white], [16, 0, white]], 1001, .065);
  for (const direction of [-1, 1]) {
    const face = p.y + direction * (p.depth / 2 - 1.2);
    const edge: Point[] = [[p.x - 20, face - direction, 10.1], [p.x - 12, face, 12.6],
      [p.x + 5, face + direction * .8, 13.2], [p.x + 21, face - direction * 1.1, 11.3]];
    for (let i = 1; i < edge.length; i++) {
      const a = edge[i - 1]!, b = edge[i]!;
      mesh.quad(a, b, [b[0], b[1] + direction * .14, b[2] - 1.15], [a[0], a[1], a[2] - .65],
        0xdce7f7, 0x9cafd6);
    }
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
        const breakX = p.x + (i - 1) * 8;
        for (const [a, b] of [[x0 + .6, breakX - .7], [breakX + .9, x1 - .5]]) {
          mesh.rings((a + b) / 2, p.y + offset, (b - a) / 2, 3, 9,
            [[12.6, 1, ice], [14.9, .97, snow], [16, .54, white], [16, 0, white]], 191 + i);
        }
      }
    });
  }
  ties(mesh, p, 14.4);
}

function shed(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  mesh.block(x, y, 0, p.width, p.depth, 7.1, 0x5a4a64, 0x89777e, .4);
  // Short elevated platform with a pair of readable approaches along the play axis.
  for (const side of [-1, 1]) {
    const a = x + side * 13.15;
    for (const edge of [-1, 1]) {
      const b = y + edge * 7.65;
      mesh.block(a, b, 0, 4.5, 3.9, 13.1, wood, endgrain, .35);
      nail(mesh, a, b + edge * 1.99, 6.5);
      nail(mesh, a, b + edge * 1.99, 10.5);
    }
    mesh.block(a, y, 7.2, 4.3, 17.8, 1.7, 0x674759, 0xa97768, .27);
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
      mesh.block(x, b, h, 14.6, 1.8, 1.3, 0x406e6a, i === 3 ? 0xc9e3bf : 0x83b9a2, .17);
      for (const side of [-1, 1]) nail(mesh, x + side * 6.3, b + dir * .93, h + .25);
    }
  }
}

// A bank of loose powder softens the corners of the collision footprint.
function snowFoot(mesh: WinterMesh, p: Cover) {
  mesh.block(p.x, p.y, 0, p.width, p.depth, .8, 0x9ea8cf, 0xbac2e0, .28);
  mesh.rings(p.x, p.y, p.width * .49, p.depth * .49, 10, [
    [.55, 1, 0xacb8d9], [1.35, .84, 0xcbd3ed], [2.55, .54, snow], [2.7, 0, ice],
  ], 93, .1);
}

function snowman(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  snowFoot(mesh, p);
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
  for (let i = 0; i < 4; i++) {
    const bx = x + 3.25 + i * .65;
    mesh.beam([bx, y + 5.45, 20.8], [bx + .31, y + 5.62, 18.8 - i * .34],
      .23, .11, 4, [0xe88a70, 0x9e4961]);
  }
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
  for (let i = 0; i < 5; i++) {
    const t = (i - 2) / 2;
    mesh.block(x + .5 + t * 2.9, y + 4.78 - t * t * .45, 32.35 + t * t * .95,
      .6, .66, .67, iron, 0x71586c, .14);
  }
}

/** Overlapping radial boughs carry distinct green skirts and powder caps. */
export function fir(mesh: WinterMesh, x: number, y: number, width: number, depth: number,
  height: number, variant: number, distant = false) {
  const random = randomSequence(variant);
  const green = spruceGreen[variant % spruceGreen.length]!;
  const shade = distant ? tint(green, 0x4d5489, .49) : green;
  mesh.beam([x, y, 0], [x - width * .07, y, height * .87],
    width * .17, width * .045, 6, bark);
  const levels = distant ? (height < 45 ? 3 : 4) : 6;
  mesh.rings(x - width * .07, y, width * .188, depth * .155, 6, [
    [height * .886, 1, shade], [height * .928, .77, tint(shade, snow, .36)],
    [height * .964, .42, snow], [height, 0, white],
  ], variant, .2);
  for (let i = 0; i < levels; i++) {
    const t = i / (levels - 1);
    const h = height * (.26 + t * .59);
    const spread = 1 - t * .72;
    const count = i === levels - 1 ? 4 : distant ? 5 : 6;
    for (let j = 0; j < count; j++) {
      const angle = (j + i * .36 + random() * .21) * 2 * Math.PI / count;
      const reach = spread * (.79 + random() * .23);
      const dx = Math.cos(angle) * width * reach, dy = Math.sin(angle) * depth * reach;
      const ux = -Math.sin(angle) * width * reach, uy = Math.cos(angle) * depth * reach;
      const rise = height * (.155 - t * .042);
      const fall = height * (.026 + random() * .038);
      const point = (along: number, across: number, lift: number): Point =>
        [x - width * t * .07 + dx * along + ux * across, y + dy * along + uy * across, h + lift];
      const crown = point(0, 0, rise), spine = point(.49, 0, rise * .49), tip = point(1, 0, -fall);
      const color = tint(shade, 0x203c54, (1 + Math.cos(angle)) * .19);
      const powder = tint(distant ? 0xb3bbdf : snow, 0x868fbc, (1 + Math.sin(angle)) * .25);
      for (const side of [-1, 1]) {
        const shoulder = point(.34, side * .43, rise * .11);
        const notch = point(.59, side * .2, -.24 * fall);
        const needle = point(.77, side * .37, -.68 * fall);
        const outline = [crown, shoulder, notch, needle, tip];
        const belly = point(.26, 0, -fall * .66);
        const underside = tint(color, 0x253952, .59);
        const loaded = (variant + i * 2 + j) % 6 !== 0;
        const cap = point(.49, 0, rise * .49 + height * .019);
        const capEdge = (p: Point, t: number, lift: number): Point =>
          [spine[0] + (p[0] - spine[0]) * t, spine[1] + (p[1] - spine[1]) * t,
            spine[2] + (p[2] - spine[2]) * t + lift];
        const amounts = [.97, .82, .92, .78, .79];
        const edge = tint(powder, ice, .43);
        for (let blade = 1; blade < outline.length; blade++) {
          const a = outline[blade - 1]!, b = outline[blade]!;
          mesh.triangle(a, b, spine, color, color, tint(color, 0x729c82, .39));
          if (blade > 1) mesh.triangle(a, b, belly, underside);
          if (loaded) {
            const l = amounts[blade - 1]!, r = amounts[blade]!;
            const up = Math.min(.75, height * .013);
            const u = capEdge(a, l, up), v = capEdge(b, r, up);
            mesh.triangle(u, v, cap, edge, edge, tint(powder, white, .43));
            if (!distant && blade > 1)
              mesh.quad(u, v, capEdge(b, r + .055, .1), capEdge(a, l + .055, .1), powder, edge);
          }
        }
      }
    }
  }
}

function birch(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  const bare = [0xc7c6e1, 0xe8d5dc, 0xa09fc2, 0x7d7fa9, 0xdad4e6, 0xe7dbe4];
  snowFoot(mesh, p);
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
      const radius = (widths[i - 1]! * (1 - t) + widths[i]! * t) * .927;
      const w = radius * (.52 + r() * .55);
      const start = cx - radius * .62 + r() * radius * .62;
      mesh.quad([start, cy + radius + .035, h], [start + w, cy + radius + .035, h + .32],
        [start + w * .79, cy + radius + .035, h + (j % 3 ? 1.03 : 1.55)],
        [start + .12, cy + radius + .035, h + .95], j % 2 ? 0x49415e : 0x756981);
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
    mesh.beam(elbow, [elbow[0] + direction * 3.5, elbow[1] + 1.2, Math.min(p.height - .22, elbow[2] + 9.4)], width * .36, .17, 5, bare);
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

function lodgeRoof(mesh: WinterMesh, p: Cover, eave: number, ridge: number) {
  const { x, y, width, depth } = p;
  const left = x - width / 2 - 1.85, right = x + width / 2 + 1.85;
  const edgeH = eave - 1.25, overhang = depth / 2 + 2.25;
  const random = randomSequence(8431);
  // Standing copper seams and a shadowed fascia stay visible beneath the snowshed.
  for (const side of [-1, 1]) {
    const roof = (a: number, t: number, lift = 0): Point =>
      [a, y + side * overhang * t, ridge + (edgeH - ridge) * t + lift];
    const copper = side === 1 ? 0x9f5a59 : 0x695570;
    for (let i = 0; i < 17; i++) {
      const a = left + (right - left) * i / 17;
      const b = left + (right - left) * (i + 1) / 17;
      const panel = tint(copper, 0xd09273, random() * .35);
      mesh.quad(roof(a, 0), roof(b, 0), roof(b, 1), roof(a, 1), panel, tint(panel, 0x593e56, .41));
      mesh.quad(roof(a, 0), roof(a + .68, 0, .4), roof(a + .68, 1, .4), roof(a, 1),
        tint(panel, 0xf0ae86, .55), panel);
    }
    mesh.quad(roof(left, 1), roof(right, 1), roof(right, 1, -2.5), roof(left, 1, -2.5), 0x9c6262, 0x4e3a50);
    mesh.quad(roof(left, 1, -2.5), roof(right, 1, -2.5), roof(right, .83, -8.2), roof(left, .83, -8.2),
      0x483549, 0x5f3949);
    for (const a of [left, right]) {
      mesh.beam(roof(a, 0, -.65), roof(a, 1, -.65), 1.16, 1.05, 4,
        [0x786077, 0xb07a6b, 0xd69c84, 0x583d54]);
    }

    // The ridge is continuous across both slopes. Variable fall lines, crests
    // and rolled cornices bring depth to the snow without a second roof object.
    const columns = 26;
    const snowColor = side > 0 ? 0xbdc8e7 : 0xa6b4dc;
    const layers = Array.from({ length: columns + 1 }, (_, i) => {
      const a = left + (right - left) * i / columns;
      const drift = .5 + .29 * Math.sin(i * .53) + .16 * Math.sin(i * 1.17 + .7);
      const lip = (side === 1 ? .70 : .76) + .19 * drift + .037 * Math.sin(i * 1.69);
      const crest = .31 + .06 * Math.sin(i * .81);
      const thickness = 1.45 + drift * 1.77;
      return {
        points: [roof(a, 0, 1.7 + drift * .86), roof(a, crest, thickness + .8), roof(a, lip * .81, thickness + .4),
          roof(a, lip, thickness), roof(a, lip + .023, .95), roof(a, lip + .027, .06)],
        colors: [0xdcdaf0, tint(snowColor, white, .25 + drift * .41), tint(snowColor, ice, .26 + drift * .22),
          tint(snowColor, white, .28 + drift * .17), tint(snowColor, ice, .42), 0x756c9e],
      };
    });
    for (let i = 1; i <= columns; i++) {
      const a = layers[i - 1]!, b = layers[i]!;
      for (let row = 1; row < a.points.length; row++) {
        mesh.shadedQuad(a.points[row - 1]!, b.points[row - 1]!, b.points[row]!, a.points[row]!,
          [a.colors[row - 1]!, b.colors[row - 1]!, b.colors[row]!, a.colors[row]!]);
      }
      if (side > 0 && i % 4 === 1) {
        const [aX, aY, aH] = a.points[4]!;
        mesh.triangle([aX - .44, aY, aH], [aX + .69, aY, aH],
          [aX + .27, aY + .4, aH - 2.5 - 1.5 * random()], 0xd8e8f7, 0xb9cbea, 0x7c94c8);
      }
    }
    for (const i of [0, columns]) {
      const end = layers[i]!;
      for (let row = 1; row < end.points.length; row++) {
        const a = end.points[row - 1]!, b = end.points[row]!;
        mesh.quad(a, b, roof(b[0], Math.abs(b[1] - y) / overhang),
          roof(a[0], Math.abs(a[1] - y) / overhang), 0xb9c5e8, 0x8186b6);
      }
    }
  }

  const front = y + depth / 2;
  for (const a of [x - 54, x - 23, x + 11, x + 51]) {
    mesh.beam([a, front + .28, eave - 12], [a, front + 1.88, edgeH - 2.75],
      1.72, 1.48, 4, [0x855049, 0x6f424c, 0xa66e60, 0xc88466]);
    mesh.beam([a, front - 1.35, edgeH - 3.79], [a, front + 2.36, edgeH - 3.79],
      1.31, 1.25, 4, [0x5f3c50, 0x825048, 0x925c51], 0xb97e62);
  }
  const bulbs = [0xffca70, 0xfdb47a, 0x90d6bd, 0xffce8c, 0xf18b80];
  const center = y + overhang + .16;
  for (let i = 0; i < 25; i++) {
    const a = left + 3.25 + i * (right - left - 6.5) / 25;
    const b = left + 3.25 + (i + 1) * (right - left - 6.5) / 25;
    const cable = (i: number) => edgeH - 2.1 - 2.7 * Math.abs(Math.sin(i * Math.PI / 8));
    const h = cable(i);
    mesh.beam([a, center, h], [b, center, cable(i + 1)], .22, .22, 3, [0x3a3449]);
    const warm = bulbs[i % bulbs.length]!;
    mesh.block(a, center + .015, h - 1.88, 1.45, .95, 1.85, warm, tint(warm, 0xfff2bc, .72), .32);
  }
}

function cabin(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  const left = x - p.width / 2, right = x + p.width / 2;
  const back = y - p.depth / 2, front = y + p.depth / 2;
  const eave = 57, ridge = 89;
  mesh.block(x, y, 0, p.width, p.depth, 5.7, 0x57546f, 0x9891ac, .9);
  mesh.block(x, y, 5.65, p.width - 1.1, p.depth - 1, 51, 0x593846, 0x6b4e58);
  for (let i = 0; i < 13; i++) {
    const a = left + 3.65 + i * 9.65;
    mesh.block(a, front - .45, 1.35 + (i % 3) * .39, 6.5 + (i % 4) * .7, 1.41, 3.15,
      i % 3 === 0 ? 0x79708c : 0x675f7a, 0xa298b0, .46);
  }
  for (let course = 0; course < 10; course++) {
    const h = 5.95 + course * 5.02;
    const cedar = [0x9c5d50, 0x9c6557, 0xb77862, 0xae6c56][course % 4]!;
    const face = tint(cedar, 0x513849, course > 7 ? .58 : course < 2 ? .22 : .07);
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
  lodgeRoof(mesh, p, eave, ridge);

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
  mesh.block(lamp, front + 1.82, 31.7, 3.5, 2.8, 5.3, 0xffb660, 0xffe3a0, .19);
  mesh.block(lamp, front + 1.83, 36.85, 5, 3.65, 1.63, iron, 0xd2b4aa, .33);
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
      snowFoot(mesh, cover);
      fir(mesh, cover.x, cover.y, 26, 18, cover.height, 14);
      break;
    case "yard-birch": birch(mesh, cover); break;
    case "yard-cabin": cabin(mesh, cover); break;
  }
}
