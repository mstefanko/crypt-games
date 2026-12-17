import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { birchBend, loft, oval, type Vertex } from "./winter-cover-shapes";
import { tint, type WinterMesh, type Point } from "./winter-mesh";
import { paintedFir, paintedLodge } from "./winter-painting";

type Cover = (typeof SNOW_COVER)[number];
const snow = 0xd9e2f5;
const white = 0xefe7f2;
const wood = 0x905a47;
const gold = 0xe5a341;
const goldLight = 0xffca61;
const rails = [0x713c3a, 0x904638, 0xaf583e, 0xbc684b, 0xc77a54, 0x9d4c3a, 0x743934, 0x653a3d];
// A left-to-right beam wraps from the front down under the pad. Facets
// eight and nine catch the sky. The gold face stays legible from above.
const leather = [0xce7b28, 0x96502d, 0x82402c, 0xa95f26, 0xc9812e, gold,
  0xeab052, 0xf0b94f, 0xffdb79, goldLight, 0xf7b53f, 0xec962a];
const binding = [0x914831, 0x914831, 0x78362e, 0x72322a, 0x78362e, 0x914831,
  0xb4572a, 0xc5622e, 0xeb9040, 0xec8b37, 0xb4572a, 0x98452d];

function foundation(mesh: WinterMesh, p: Cover) {
  // A collar of wind-packed snow touches all four collision faces at ground level.
  const rim = (scale: number, lift: number, color: number) => Array.from({ length: 16 }, (_, i): Vertex => {
    const angle = i * Math.PI / 8;
    const round = (n: number) => Math.sign(n) * Math.pow(Math.abs(n), .66);
    return [[p.x + round(Math.cos(angle)) * p.width * scale / 2,
      p.y + round(Math.sin(angle)) * p.depth * scale / 2, lift], color];
  });
  loft(mesh, [rim(1, 0, 0xa8b0d1), rim(1, .4, 0xb3bcdb), rim(.79, 1.22, 0xd7dbef),
    [[[p.x, p.y, 1.5], 0xa4aed1]]]);
}

function mound(mesh: WinterMesh, p: Cover) {
  foundation(mesh, p);
  // The smooth chute runs over the crest in both directions. Powder shoulders
  // curl down over its edges, leaving a blue ribbon of compressed snow.
  const shape = [
    [-1, .08, 0], [-.91, .66, .47], [-.73, .93, .92], [-.47, .98, .9],
    [-.36, .91, .27], [-.28, .93, .03], [0, 1, .26], [.28, .92, .02],
    [.36, .90, .21], [.50, .97, .9], [.76, .87, .72], [.92, .59, .17], [1, .08, 0],
  ];
  const profile = [[-1, .035], [-.82, .15], [-.59, .42], [-.34, .74], [-.14, .96],
    [0, 1], [.16, .97], [.39, .74], [.64, .40], [.85, .14], [1, .035]];
  const ribs = shape.map(([across, mass, powder], i) => profile.map(([along, rise]): Vertex => {
    const rollingEdge = 1 - .075 * powder * Math.abs(along);
    const depth = along * rollingEdge
      + .058 * Math.sin(i * .83) * (1 - Math.abs(along)) * Math.min(1, Math.abs(across) * 3);
    const height = .55 + (p.height - .55) * mass * rise;
    const pack = tint(0x7488ba, 0xd7def3, Math.min(1, .22 + rise * .48 + along * .12));
    const drift = tint(0xa4afda, 0xffeef4, .26 + rise * .64);
    const width = p.width / 2 * (1 - .092 * Math.abs(along));
    return [[p.x + across * width, p.y + depth * p.depth / 2, height], tint(pack, drift, powder)];
  }));
  for (let col = 1; col < ribs.length; col++) {
    const a = ribs[col - 1]!, b = ribs[col]!;
    for (let row = 1; row < a.length; row++) {
      const [q, qc] = a[row - 1]!, [r, rc] = b[row - 1]!;
      const [s, sc] = b[row]!, [t, tc] = a[row]!;
      mesh.shadedQuad(q, r, s, t, [qc, rc, sc, tc]);
    }
  }
  for (const [a, b, h, wide, deep, rise] of [
    [-20.6, 5.2, 1.6, 5.9, 4.2, 2.8], [-22.1, -4.8, 1.03, 4.25, 4.4, 2.9],
    [20.9, -.5, 1.4, 5.6, 5.91, 3.35], [20.3, 6.4, 1, 5.6, 3.9, 2.33],
  ]) {
    oval(mesh, [p.x + a, p.y + b, h], [wide, deep, rise], 0x9faed4, 0xe4e4f4, 10, 5);
  }
  for (const side of [-1, 1]) {
    const x = p.x + side * 23.8, y = p.y + 7.4 + side * .67;
    mesh.beam([x - side * .65, y, 1.8], [x, y, 14.7], .87, .57, 6, rails);
    oval(mesh, [x, y, 15], [1.01, .82, 1], 0xbf782c, 0xffdc80, 8, 4);
    const a: Point = [x, y, 14.1], b: Point = [x - side * 4.6, y + .64, 13.5];
    const c: Point = [x - side * 10.2, y + .85, 11.5], d: Point = [x, y, 7.1];
    const e: Point = [x - side * 4.6, y + .64, 9.35];
    mesh.shadedQuad(a, b, e, d, [0xffb933, 0xffc640, 0xef861c, 0xb05121]);
    mesh.triangle(b, c, e, 0xffc640, 0xffac16, 0xef861c);
  }
}

function hurdle(mesh: WinterMesh, p: Cover) {
  foundation(mesh, p);
  const { x, y } = p;
  const post = p.width / 2 - 3.1;
  mesh.block(x, y, 1.8, 2 * post, 8, 3.4, 0x8b4237, 0xba6846, .61);
  mesh.beam([x - post, y, 11.8], [x + post, y, 11.8], 2.73, 2.73, 10, rails);
  for (const side of [-1, 1]) {
    const a = x + side * post;
    mesh.block(a, y, .7, 5.8, 9.6, 12.6, 0x8e4135, 0xc67549, .57);
    mesh.block(a, y, 11.7, 6.2, 10.4, 2.25, 0xb77935, goldLight, .39);
    oval(mesh, [a - side * .15, y - side * .4, 13.75], [3.05, 5.04, 2.25],
      0xa4add1, 0xffeff4, 10, 5);
    oval(mesh, [x + side * 12.15, y - side * .22, 13.55], [5.5, 2.28, 1.36],
      0x9da9cb, white, 10, 5);
    for (const face of [-1, 1]) {
      oval(mesh, [a - side * 1.4, y + face * 4.6, 1.3], [4.6, 3.2, 2.3], 0xa2afd3, white, 8, 4);
      const b = y + face * 4.83;
      mesh.quad([a, b, 10.6], [a + 1.25, b, 8.65], [a, b, 6.4], [a - 1.25, b, 8.65],
        goldLight, gold);
    }
  }

  // Broad leather pad and raised binding on the only playable rail.
  const left: Point = [x - 7.8, y, 11.95], right: Point = [x + 7.8, y, 11.95];
  const padRadius = (p.height - left[2]) / Math.cos(Math.PI / 12);
  mesh.beam(left, right, padRadius, padRadius, 12, leather);
  for (const offset of [-6.7, 6.7]) {
    mesh.beam([x + offset - .66, y, 11.93], [x + offset + .66, y, 11.93],
      padRadius + .02, padRadius + .02, 12, binding);
  }
  for (const face of [-1, 1]) {
    const seam = (a: number, h: number): Point => [x + a, y + face * 4, h];
    for (const side of [-1, 1]) {
      mesh.beam(seam(-5.2, 11.55), seam(side * 2.55, 13.2), .16, .16, 4, [0xffe8a3]);
      mesh.beam(seam(side * 2.55, 13.2), seam(5.2, 11.55), .16, .16, 4, [0xffe8a3]);
    }
  }
}

function platform(mesh: WinterMesh, p: Cover) {
  foundation(mesh, p);
  const { x, y } = p;
  const timber = [0x2b6670, 0x347f83, 0x57a6a0, 0x2b7379, 0x255564];
  for (const side of [-1, 1]) {
    const a = x + side * 12.6;
    for (const face of [-1, 1]) {
      const foot: Point = [x + side * 13.6, y + face * 7.8, 1];
      mesh.beam(foot, [a, y + face * 4, 12.5], 2.55, 2.23, 4, timber);
      mesh.beam([a, y + face * 6.4, 5], [a, y - face * 1.3, 12.65], 1.15, 1.15, 4, timber);
    }
    mesh.block(a, y, 10.9, 5.2, 13.9, 3.9, 0x28737c, 0x54a7a5, .35);
    oval(mesh, [a, y + side * 1.12, 14.55], [2.63, 5.85, 1.45], 0x9aaacf, white, 10, 5);
  }
  for (let board = 0; board < 5; board++) {
    mesh.block(x + (board - 2) * 4.56, y, 12.15, 4.53, 5.35, 3.85,
      0x346e75, board % 2 ? 0x5e9b96 : 0x71aaa0, .34);
  }
  // Mirrored solid treads keep the full ±7 approach visibly open.
  for (const face of [-1, 1]) {
    for (const side of [-1, 1]) {
      const a = x + side * 8.22;
      mesh.beam([a, y + face * 9.05, 1.25], [a, y + face * 3.25, 15.05], 1.67, 1.46, 4, timber);
      mesh.beam([a, y + face * 7.36, 5.3], [a, y + face * 5.5, 10.25], .38, .38, 4, leather);
    }
    for (let step = 0; step < 3; step++) {
      const outer = 9.9 - step * 2.1;
      const h = 2.15 + step * 3.83;
      mesh.block(x, y + face * (outer - 1.12), h, 15.65, 2.24, 3.25,
        0xb87834, step === 1 ? 0xf2bb54 : goldLight, .36);
    }
    mesh.block(x, y + face * 3.52, 13.23, 15.65, 1.82, 2.77, 0xc18940, goldLight, .31);
  }
}

function snowFoot(mesh: WinterMesh, p: Cover) {
  foundation(mesh, p);
  oval(mesh, [p.x, p.y, .78], [p.width * .49, p.depth * .48, 1.85], 0xa4aed4, 0xe5e1ed, 10, 4);
}

function snowman(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  snowFoot(mesh, p);
  const blue = 0x929fcf, blush = 0xffeee7;
  oval(mesh, [x - .3, y, 8.65], [8.89, 6.85, 8.65], blue, blush, 16, 9);
  oval(mesh, [x + .15, y, 20.2], [8.02, 6.56, 8.17], 0x98a2cd, blush, 16, 9);
  oval(mesh, [x + .74, y + .41, 32.15], [6.71, 5.72, 6.93], 0xa0aad2, blush, 16, 9);

  // A cocked felt hat with rolled brim and cranberry grosgrain.
  const hat = [[-.11, 0, 0x32263d], [0, .95, 0x301e34], [.95, 1, 0x3f2c40],
    [1.48, .92, 0x544055], [1.51, .65, 0x41354c], [3.28, .646, 0xbc374b],
    [3.52, .647, 0x78293e], [8.10, .59, 0x383045], [8.795, .50, 0x544459], [8.81, 0, 0x514456]];
  const hatPoint = (up: number, wide: number, deep: number): Point =>
    [x + .65 + wide - up * .263, y + .41 + deep - up * .045, 37.28 + up + wide * .248];
  loft(mesh, hat.map(([up, radius, color]) => Array.from({ length: radius ? 16 : 1 }, (_, i): Vertex => {
    const angle = (i + .5) * 2 * Math.PI / 16;
    const shine = .12 + .14 * Math.max(0, Math.sin(angle) - .5 * Math.cos(angle));
    return [hatPoint(up, radius * 7.6 * Math.cos(angle), radius * 5.78 * Math.sin(angle)),
      tint(color, color === 0xbc374b ? 0xff775f : 0xa07b79, shine)];
  })));

  const scarf = 0xd23e48, fold = 0x922842;
  const collar = [[25.3, .87, fold], [26.1, .99, scarf], [27.65, 1, 0xe25252],
    [28.4, .87, 0xe96959], [28.45, .76, fold]];
  loft(mesh, collar.map(([h, span, color]) => Array.from({ length: 16 }, (_, i): Vertex => {
    const angle = (i + .5) * 2 * Math.PI / 16;
    return [[x + .38 + 6.78 * span * Math.cos(angle), y + 5.86 * span * Math.sin(angle),
      h + .32 * Math.cos(angle + .3)], tint(color, fold, .27 * (1 - Math.sin(angle)))];
  })));
  oval(mesh, [x + 4.45, y + 4.97, 27], [2, 1.38, 1.53], fold, 0xf46755, 10, 5);
  const ribbons = [
    [[4.5, 4.8, 27.2, 1.22], [7.3, 5.6, 26.8, 1.6], [10.5, 5.44, 25.1, 1.68],
      [13.8, 5.02, 25.25, 1.69], [16.8, 4.58, 23.7, 1.62]],
    [[4.65, 4.5, 26.5, 1.13], [7.6, 5.17, 24.9, 1.26], [9.5, 5.59, 22.2, 1.43],
      [12.15, 5.1, 20.3, 1.36]],
  ];
  for (const ribbon of ribbons) {
    loft(mesh, ribbon.map(([a, b, h, w]): Vertex[] => [
      [[x + a - .2, y + b, h + w], 0xf2755e],
      [[x + a, y + b + .67, h + w * .39], scarf],
      [[x + a + .55, y + b + .15, h - w], fold],
      [[x + a + .1, y + b - .36, h - w * .18], 0xa53046],
    ]));
    const [a, b, h, w] = ribbon[ribbon.length - 1]!;
    for (let i = 0; i < 4; i++) {
      const t = i / 3, z = h + w * (.82 - t * 1.64);
      mesh.beam([x + a + t * .44, y + b + .17, z], [x + a + 1.22 + t * .61, y + b, z - .68],
        .18, .12, 4, [scarf, 0xe76756, fold]);
    }
  }

  const coal = 0x292335, sheen = 0x646079;
  for (const [a, b, h, r] of [[.1, 6.96, 7.6, 1.22], [.27, 6.48, 16.72, 1.1], [.56, 6.55, 21.14, 1.13]]) {
    oval(mesh, [x + a, y + b, h], [r, .71, r], coal, sheen, 8, 5);
  }
  for (const side of [-1, 1]) {
    const a = x + .74 + side * 2.35;
    oval(mesh, [a, y + 5.48, 34.76], [1.05, .69, 1.21], coal, 0x60516c, 10, 6);
    oval(mesh, [a - .24, y + 6.05, 35.12], [.28, .16, .31], 0xa3a1bf, 0xfff3de, 6, 4);
    const arm: Point = [x + side * 6.3, y + 1, 21.6];
    const elbow: Point = [x + side * 10.8, y + .62, 24.6 - side * 1.3];
    const wrist: Point = [x + side * 15.2, y + 1.63, 28.1 - side * 2.2];
    mesh.beam(arm, elbow, .9, .68, 6, rails);
    mesh.beam(elbow, wrist, .66, .41, 6, rails);
    mesh.beam(wrist, [x + side * 17.1, y + 1.55, wrist[2] + 3.4], .41, .19, 5, rails);
    mesh.beam(wrist, [x + side * 18.15, y + 2.02, wrist[2] + .25], .37, .15, 5, rails);
    mesh.beam([x + side * 13.34, y + 1.28, wrist[2] - 1.45],
      [x + side * 13.7, y + 1, wrist[2] + 2.84], .42, .16, 5, rails);
  }
  mesh.beam([x + .7, y + 5.58, 33.07], [x + 2.72, y + 7.88, 32.52],
    1.44, .63, 10, [0xcd623e, 0xe17c3a, 0xf79b48, 0xffbc60, 0xe48740]);
  mesh.beam([x + 2.72, y + 7.88, 32.52], [x + 3.93, y + 8.91, 32.22],
    .63, .12, 10, [0xcf6940, 0xe5853d, 0xffad50, 0xffb660, 0xe08740]);
  for (let i = -2; i <= 2; i++) {
    oval(mesh, [x + .65 + i * 1.34, y + 5.98 - i * i * .16, 29.65 + i * i * .29],
      [.55, .39, .58], coal, sheen, 8, 4);
  }
}

function birch(mesh: WinterMesh, p: Cover) {
  const { x, y } = p;
  snowFoot(mesh, p);
  const bare = [0x9ba1c1, 0xc6c6df, 0xf5e5df, 0xe3d8df, 0xb3b3d0, 0x8388ac];
  const young = [0x8589a9, 0xb9b7ce, 0xe1d5d9, 0xd1c8d6, 0x989abb, 0x747b9f];
  type Node = readonly [across: number, depth: number, height: number, radius: number];
  const limb = (nodes: readonly Node[], colors: readonly number[]) => {
    const sides = colors.length;
    const sections = nodes.map(([a, b, h, r], i) => {
      const here: Point = [x + a + birchBend(h), y + b, h];
      const before = nodes[Math.max(0, i - 1)]!, after = nodes[Math.min(nodes.length - 1, i + 1)]!;
      const lean = Math.atan2(after[0] - before[0], after[2] - before[2]);
      return Array.from({ length: r ? sides : 1 }, (_, j): Vertex => {
        const angle = (j + .5) * 2 * Math.PI / sides;
        const u = Math.cos(angle) * r, v = Math.sin(angle) * r;
        return [[here[0] + u * Math.cos(lean), here[1] + v, h - u * Math.sin(lean)], colors[j]!];
      });
    });
    loft(mesh, sections);
    return sections;
  };
  const trunk = limb([
    [-.14, 0, 0, 5.45], [-.78, -.25, 12, 4.67], [.59, .38, 28, 4.15],
    [1.02, -.35, 43, 3.32], [-1.25, .14, 57, 2.51], [1.42, .52, 70, 1.7],
    [2.1, .07, 81, .89], [4.6, .1, p.height, 0],
  ], bare);
  // Irregular charcoal lenticels sit directly on the near-facing bark facets.
  for (const [row, facet, t, scale] of [
    [1, 1, .27, .86], [1, 0, .48, .91], [1, 2, .68, .78], [2, 1, .28, .68],
    [2, 0, .64, .74], [3, 1, .37, .93], [3, 2, .74, .71], [4, 1, .46, .83],
    [4, 0, .67, .58], [5, 1, .42, .63], [5, 2, .83, .65], [6, 1, .62, .51],
  ]) {
    const a = trunk[row - 1]!, b = trunk[row]!;
    const patch = (u: number, v: number): Point => {
      const left = a[facet]![0], right = a[facet + 1]![0];
      const topLeft = b[facet]![0], topRight = b[facet + 1]![0];
      const mix = (k: 0 | 1 | 2) => (left[k] * (1 - u) + right[k] * u) * (1 - v)
        + (topLeft[k] * (1 - u) + topRight[k] * u) * v;
      return [mix(0), mix(1) + .065, mix(2)];
    };
    const edge = .18 + scale * .74;
    mesh.quad(patch(.12, t), patch(edge, t + .018), patch(edge - .08, t + .068 * scale),
      patch(.28, t + .109 * scale), 0x594c62, 0x756478);
  }

  const limbs: readonly (readonly Node[])[] = [
    [[.49, -.45, 27, 3], [-7.1, -1.7, 34, 2.4], [-13.1, -.5, 39, 1.49], [-18.3, -.3, 44, .78], [-21.91, .35, 52, 0]],
    [[-.15, -1.4, 44, 2.9], [7.54, -2.3, 54, 2.24], [9.2, -.39, 66, 1.47], [12.1, .28, 74, .79], [12.98, .81, 82.9, 0]],
    [[-.9, .25, 56, 1.97], [-4.4, 2.3, 66, 1.55], [-5.5, 2.18, 75, .81], [-10.65, 1.01, 87.1, 0]],
    [[1.28, -.17, 68, 1.36], [5.1, -3.89, 75, 1.04], [9.1, -4.99, 82.55, .62], [12.94, -5.36, 88.5, 0]],
    [[-12.48, -.68, 38.43, 1.28], [-19.21, 1.58, 39.8, .86], [-24.08, 1.63, 43, .46], [-26.54, 1.32, 47.6, 0]],
    [[8.89, -.75, 63.03, 1.18], [12.3, 1.75, 65.28, .81], [15.54, 3.08, 70, .53], [16, 2.57, 75.1, 0]],
    [[-4.39, 1.87, 65.45, 1.13], [-8.77, 1.07, 68.39, .79], [-10.73, .57, 75.34, .47], [-11.89, .01, 80.3, 0]],
  ];
  for (const [index, branch] of limbs.entries()) {
    limb(branch, index < 3 ? bare : young);
    if (index > 4) continue;
    const from = branch[1]!, to = branch[2]!;
    mesh.beam([x + from[0] + birchBend(from[2]) - .15, y + from[1], from[2] + from[3] * .58],
      [x + to[0] + birchBend(to[2]), y + to[1], to[2] + to[3] * .77], from[3] * .58, .23, 7,
      [0xb4bedc, snow, white, 0xe5dcec, 0xa3acd0]);
  }

  // A gold-edged cedar nest box breaks up the palest section of the bole.
  const bx = x - 2.75 + birchBend(45), by = y + 4.7, sill = 42.1;
  mesh.block(bx, by, sill, 7.1, 4.9, 8.8, 0x99614c, 0xc78b61, .26);
  mesh.block(bx, by + 2.52, sill + .65, 5.65, .55, 7.25, 0xc88c60, 0xe0aa79, .21);
  mesh.beam([bx, by + 2.64, sill + 5.65], [bx, by + 2.89, sill + 5.65], 1.4, 1.34, 10,
    [0x423044], 0x3e2b3a);
  mesh.beam([bx, by + 2.6, sill + 3.2], [bx, by + 4.38, sill + 3.05], .57, .46, 6, [wood, gold]);
  for (const side of [-1, 1]) {
    const a = bx + side * 4.44;
    mesh.quad([bx, by - 2.82, sill + 12], [a, by - 2.82, sill + 8.24],
      [a, by + 3.33, sill + 8.24], [bx, by + 3.33, sill + 12], 0x795260);
    mesh.quad([bx, by - 2.85, sill + 12.85], [a, by - 2.85, sill + 8.75],
      [a, by + 3.5, sill + 8.75], [bx, by + 3.5, sill + 12.85], white, snow);
  }
}

export function buildCover(mesh: WinterMesh, cover: Cover, map = YARD_MAP) {
  switch (cover.kind) {
    case "yard-mound": mound(mesh, cover); break;
    case "yard-crib": hurdle(mesh, cover); break;
    case "yard-shed": platform(mesh, cover); break;
    case "yard-snowman": snowman(mesh, cover); break;
    case "yard-spruce":
      snowFoot(mesh, cover);
      paintedFir(mesh, cover.x, cover.y, 26, 18, cover.height, 1, 0xffffff, true, map);
      break;
    case "yard-birch": birch(mesh, cover); break;
    case "yard-cabin":
      foundation(mesh, cover);
      paintedLodge(mesh, cover, map);
      break;
  }
}
