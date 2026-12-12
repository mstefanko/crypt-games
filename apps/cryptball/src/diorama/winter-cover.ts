import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { birchBend, loft, oval, type Vertex } from "./winter-cover-shapes";
import { randomSequence, tint, WinterMesh, type Point } from "./winter-mesh";

type Cover = (typeof SNOW_COVER)[number];
const snow = 0xd9e2f5;
const ice = 0x8d9bc9;
const white = 0xefe7f2;
const bark = [0x9d644b, 0xb98060, 0x7f503f, 0x694252, 0x874d42, 0xab7051];
const wood = 0x905a47;
const endgrain = 0xc99163;
const iron = 0x494062;
const gold = 0xe5a341;
const goldLight = 0xffca61;
const rails = [0x713c3a, 0x904638, 0xaf583e, 0xbc684b, 0xc77a54, 0x9d4c3a, 0x743934, 0x653a3d];
// A left-to-right beam wraps from the front down under the pad. Facets
// eight and nine catch the sky. The gold face stays legible from above.
const leather = [0xce7b28, 0x96502d, 0x82402c, 0xa95f26, 0xc9812e, gold,
  0xeab052, 0xf0b94f, 0xffdb79, goldLight, 0xf7b53f, 0xec962a];
const binding = [0x914831, 0x914831, 0x78362e, 0x72322a, 0x78362e, 0x914831,
  0xb4572a, 0xc5622e, 0xeb9040, 0xec8b37, 0xb4572a, 0x98452d];

function nail(mesh: WinterMesh, x: number, y: number, h: number) {
  mesh.block(x, y, h, 1, .4, .85, iron, 0x9a8c9b);
}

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

/** Overlapping bough skirts under sculpted drifts with a dark seam at each tier. */
export function fir(mesh: WinterMesh, x: number, y: number, width: number, depth: number,
  height: number, variant: number, distant = false) {
  const palette = [0x376856, 0x315d55, 0x3c6f5c, 0x2b6159];
  const green = palette[variant % palette.length]!;
  const needles = distant ? tint(green, 0x4a5276, .39) : green;
  const lower = tint(needles, 0x172d37, .78);
  const snowBlue = distant ? 0xa5add2 : 0x99abd3;
  const snowTop = distant ? 0xdcdff1 : 0xf0e9f2;
  const lean = Math.sin(variant * 1.87) * .13 - .035;
  const phase = variant * 2.39996;
  mesh.beam([x, y, 0], [x + width * lean, y, height * .84],
    width * .166, width * .028, 6, bark);
  const tiers = distant
    ? height < 45 ? [[.28, 1], [.54, .69], [.78, .39]]
      : [[.25, 1], [.46, .80], [.65, .57], [.83, .32]]
    : [[.22, 1], [.38, .93], [.54, .77], [.69, .58], [.83, .40], [.897, .224]];
  const sides = distant ? 12 : 24;
  for (const [tier, [level, spread]] of tiers.entries()) {
    const top = tier === tiers.length - 1;
    const crest = top ? 1 : Math.min(.981, level + (distant ? .285 : .19));
    const branches = distant ? 3 : tier % 2 ? 7 : 6;
    const leanX = width * (.077 * Math.cos(phase + tier * .84) * spread + lean * level);
    const leanY = depth * .15 * Math.sin(phase + tier * 1.67) * spread;
    const section = (r: number, h: number, drape: number, c: number, edge: number): Vertex[] =>
      Array.from({ length: r ? sides : 1 }, (_, i): Vertex => {
        const angle = 2 * Math.PI * i / sides;
        const wave = angle + phase + tier * 1.17;
        const lobes = .5 + .5 * Math.cos(branches * (angle + tier * .289 + phase * .43));
        const shelf = .69 + .39 * lobes + .115 * Math.cos(wave) + .09 * Math.sin(2 * wave);
        const overhang = Math.sin(wave * 2 + .8) * .073 + Math.cos(wave - .8) * .044;
        const sag = .052 * lobes + .025 * Math.cos(wave - .7);
        const reach = r * spread * (shelf + (edge > .5 ? overhang : 0));
        const lift = height * (r ? Math.min(h - drape * sag, crest - .007) : crest);
        const highlight = edge * (.42 + .3 * Math.sin(angle) - .22 * Math.cos(angle));
        return [[x + leanX + width * reach * Math.cos(angle), y + leanY + depth * reach * Math.sin(angle), lift],
          tint(c, edge > .5 ? snowTop : 0x839e88, highlight)];
      });
    loft(mesh, [
      section(.22, level + .029, 0, lower, .11),
      section(1, level - .008, 1, lower, .19),
      section(.87, level + .039, .85, needles, .23),
      section(.85, level + .064, 1.23, snowBlue, .51),
      section(.71, level + .102, .67, tint(snowBlue, snowTop, .55), .82),
      section(.34, level + (crest - level) * .72, .08, snowTop, .76),
      section(0, crest, 0, snowTop, .71),
    ]);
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
    case "yard-crib": hurdle(mesh, cover); break;
    case "yard-shed": platform(mesh, cover); break;
    case "yard-snowman": snowman(mesh, cover); break;
    case "yard-spruce":
      snowFoot(mesh, cover);
      fir(mesh, cover.x, cover.y, 26, 18, cover.height, 14);
      break;
    case "yard-birch": birch(mesh, cover); break;
    case "yard-cabin": cabin(mesh, cover); break;
  }
}
