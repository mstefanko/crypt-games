import type { CompiledSnowballMap, SnowballCover } from "../sim/modes/snowball/maps";
import { FIXED } from "../sim/rules";
import { lodgeLayout, timberCoverType, villageGround } from "./snowball-lodge-layout";

export type TimberVertex = readonly [x: number, y: number, lift: number];
type PlotPoint = readonly [x: number, y: number];
type Face = (vertices: readonly TimberVertex[], color: number) => void;

function flat(face: Face, points: readonly PlotPoint[], color: number, lift: number) {
  face(points.map(([x, y]) => [x, y, lift]), color);
}

// Round the bends with two cuts so that every strip can be drawn as convex quads.
function soften(points: readonly PlotPoint[], rounds = 2): readonly PlotPoint[] {
  if (!rounds) return points;
  const cuts = points.slice(1).flatMap(([x, y], i): PlotPoint[] => {
    const [u, v] = points[i]!;
    return [[u * .75 + x * .25, v * .75 + y * .25], [u * .25 + x * .75, v * .25 + y * .75]];
  });
  return soften([points[0]!, ...cuts, points.at(-1)!], rounds - 1);
}

function ribbon(face: Face, trace: readonly PlotPoint[], halfWidth: number, color: number, lift: number) {
  const edges = trace.map(([x, y], i) => {
    const [u, v] = trace[Math.max(i - 1, 0)]!;
    const [a, b] = trace[Math.min(i + 1, trace.length - 1)]!;
    const scale = halfWidth / Math.hypot(a - u, b - v) * (1 + .13 * Math.sin(i * 1.7));
    const dx = (v - b) * scale, dy = (a - u) * scale;
    return [[x - dx, y - dy], [x + dx, y + dy]] as const;
  });
  for (let i = 1; i < edges.length; i++) {
    const [a, b] = edges[i]!;
    const [c, d] = edges[i - 1]!;
    flat(face, [c, a, b, d], color, lift);
  }
}

const creek = soften([[-439, 211], [-353, 187], [-272, 196], [-186, 225],
  [-83, 213], [-9, 169], [66, 148], [145, 158], [220, 197], [305, 224], [433, 205]]);
const ridgeTrail = soften([[-439, -150], [-364, -112], [-287, -123], [-220, -170],
  [-112, -208], [16, -166], [110, -177], [211, -219], [314, -181], [429, -135]]);
const marketTrace = soften([[-425, -13], [-333, -27], [-257, 21], [-179, 49],
  [-101, 71], [-19, 76], [72, 21], [155, 16], [227, -30], [318, -10], [426, 26]]);

export function timberBoundary(map: CompiledSnowballMap) {
  const boundary = villageGround(map);
  return boundary.flatMap((a, i) => {
    const b = boundary[(i + 1) % boundary.length]!;
    const columns = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20);
    return Array.from({ length: columns }, (_, j) => ({
      x: a.x + (b.x - a.x) * j / columns, y: a.y + (b.y - a.y) * j / columns,
    }));
  });
}

export function paintTimberGround(map: CompiledSnowballMap, face: Face, boundary = timberBoundary(map)) {
  const rim = boundary.map(({ x, y }) => [x, y] as const);
  const inset = (x: number, y: number, amount: number): PlotPoint => [x * (1 - amount), y * (1 - amount)];
  for (const [i, [x, y]] of rim.entries()) {
    const [u, v] = rim[(i + 1) % rim.length]!;
    const a = inset(x, y, .07), b = inset(u, v, .07);
    flat(face, [[x, y], [u, v], b, a], 0xb6c7dd, .016);
    flat(face, [a, b, inset(u, v, .086), inset(x, y, .086)], 0xe6edf4, .018);
  }

  // These paths follow the authored clearings. Generated cover can cross them.
  if (map.identity.id === "timber-pass") paintPassTrails(map, face);

  for (const prop of map.cover) {
    const style = timberCoverType(prop);
    if (!style) continue;
    const { x, y, width, depth } = prop;
    const w = width / 2, d = depth / 2;
    const apron: PlotPoint[] = [[x - w - 7, y - d], [x - w * .5, y - d - 6],
      [x + w * .63, y - d - 4], [x + w + 10, y - d * .25],
      [x + w + 6, y + d + 5], [x - w + 2, y + d + 7], [x - w - 8, y + d * .5]];
    const material = style === "stall" ? 0xdab89e : y > 90 ? 0xb4cada : style === "pine" ? 0xadbecd : 0xb6c0d1;
    for (let i = 0; i < apron.length; i++) {
      flat(face, [[x, y], apron[i]!, apron[(i + 1) % apron.length]!], material, .039);
    }
  }
}

function paintPassTrails(map: CompiledSnowballMap, face: Face) {
  for (const trace of [
    [[-292, -132], [-259, -91], [-283, -53], [-279, -3]],
    [[237, -208], [199, -161], [216, -91], [225, -30]],
    [[-257, 21], [-209, 75], [-226, 133], [-268, 192]],
    [[215, -24], [258, 46], [258, 112], [215, 195]],
  ] as const) {
    const path = soften(trace);
    ribbon(face, path, 15, 0xdfe5e9, .021);
    ribbon(face, path, 7, 0xcbd3df, .022);
  }
  ribbon(face, ridgeTrail, 22, 0xdce7f0, .023);
  ribbon(face, ridgeTrail, 11, 0xc5d3e0, .024);
  ribbon(face, marketTrace, 31, 0xe8dedb, .025);
  ribbon(face, marketTrace, 17, 0xd8c8c7, .026);

  // Amber threshold paths meet the market trace at the two open approaches.
  for (const opening of lodgeLayout(map)?.openings ?? []) {
    const x = opening.center.x / FIXED, y = opening.center.y / FIXED;
    const { x: u, y: v } = opening.outward;
    const tail = u < 0 ? [-257, 21] as const : [-19, 76] as const;
    const trace = soften([[x, y], [x + u * 35, y + v * 35], [x + u * 57, y + v * 57], tail]);
    ribbon(face, trace, 17, 0xe8d2bf, .027);
    ribbon(face, trace, 10, 0xdac1ae, .028);
  }

  ribbon(face, creek, 32, 0xe5edf5, .031);
  ribbon(face, creek, 25, 0x99b9d5, .032);
  ribbon(face, creek, 21, 0x679fc8, .033);
  ribbon(face, creek, 15, 0x82b8d7, .034);
  ribbon(face, creek, 5, 0x9ac9df, .035);
  for (const [i, [x, y]] of creek.entries()) {
    if (i % 3 !== 1) continue;
    const dir = i % 2 ? 1 : -1;
    flat(face, [[x - 17, y - 12 * dir], [x - 3, y - 3 * dir], [x + 2, y + 1 * dir],
      [x - 5, y - 2 * dir]], 0xc4e3ee, .036);
    flat(face, [[x - 3, y - 3 * dir], [x + 13, y - 8 * dir], [x + 5, y - 4 * dir]], 0xaed4e8, .037);
    flat(face, [[x + 8, y + 11 * dir], [x + 24, y + 8 * dir], [x + 15, y + 13 * dir]], 0x6ba4ca, .036);
  }
}

const facets: readonly PlotPoint[] = [[-.74, -1], [.68, -1], [1, -.48], [1, .54],
  [.55, 1], [-.72, 1], [-1, .43], [-1, -.51]];

type Level = readonly [height: number, width: number, depth: number, color: number, offset?: number];

function sculpt(face: Face, prop: Pick<SnowballCover, "x" | "y" | "width" | "depth" | "height">,
  levels: readonly Level[], outline = facets) {
  const rings = levels.map(([lift, width, depth, , shift = 0]) => outline.map(([u, v]): TimberVertex =>
    [prop.x + prop.width * (u * width + shift) / 2, prop.y + prop.depth * v * depth / 2, prop.height * lift]));
  for (let row = 1; row < rings.length; row++) {
    const lower = rings[row - 1]!, upper = rings[row]!;
    const base = levels[row]![3];
    const shaded = (Math.max(0, (base >> 16) - 17) << 16) |
      (Math.max(0, ((base >> 8) & 255) - 16) << 8) | Math.max(0, (base & 255) - 9);
    for (let i = 0; i < outline.length; i++) {
      const j = (i + 1) % outline.length;
      face([lower[i]!, lower[j]!, upper[j]!, upper[i]!], i % 3 === 1 ? shaded : base);
    }
  }
  const cap = rings.at(-1)!;
  const [lift, , , color, offset = 0] = levels.at(-1)!;
  const center: TimberVertex = [prop.x + prop.width * offset / 2, prop.y, prop.height * lift];
  for (let i = 0; i < cap.length; i++) face([center, cap[i]!, cap[(i + 1) % cap.length]!], color);
}

const ridge: readonly Level[] = [
  [0, 1, 1, 0xaab9d0], [.26, 1, .96, 0x98a9c4], [.65, .95, .83, 0xb8c7dd],
  [.9, .86, .68, 0xd5deee], [1, .72, .56, 0xecf1f7],
];
const rock: readonly Level[] = [
  [0, .86, .82, 0x6f7d95], [.41, 1, 1, 0x64758c], [.76, .88, .86, 0x8591a5, .06],
  [.85, .84, .81, 0xc3d3e3, .08], [1, .56, .56, 0xe2eaf3, .15],
];
const firCrown: readonly Level[] = [
  [0, .69, .68, 0x546b6b], [.12, 1, 1, 0x48636a], [.20, .91, .95, 0x63837f],
  [.30, .64, .65, 0xc1d4da], [.32, .81, .80, 0x4d6c70], [.45, .57, .60, 0xc0d6dd],
  [.48, .65, .66, 0x507275], [.66, .38, .40, 0xc4d9de], [.69, .45, .43, 0x537779],
  [1, 0, 0, 0xe3eef2, -.06],
];
const square: readonly PlotPoint[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

export function paintTimberFir(face: Face, prop: Pick<SnowballCover, "x" | "y" | "width" | "depth" | "height">) {
  sculpt(face, { ...prop, width: prop.width * .23, depth: prop.depth * .24 },
    [[0, 1, 1, 0x67504b], [.25, .87, .88, 0x7f6257]], square);
  const raised: Face = (points, color) => face(points.map(([x, y, h]) => [x, y, h + prop.height * .13]), color);
  sculpt(raised, { ...prop, height: prop.height * .87 }, firCrown);
}

export function paintTimberCover(prop: SnowballCover, face: Face, meshed = false) {
  switch (timberCoverType(prop)) {
    case "ridge": sculpt(face, prop, ridge); break;
    case "rock": if (!meshed) sculpt(face, prop, rock); break;
    case "pine": if (!meshed) paintTimberFir(face, prop); break;
    case "stall": {
      // The counter and backboard give the canopied market prop a solid silhouette.
      const rotated = prop.depth > prop.width;
      const local = rotated ? { ...prop, width: prop.depth, depth: prop.width } : prop;
      const draw: Face = rotated ? (points, color) => face(points.map(([x, y, h]) =>
        [prop.x + y - prop.y, prop.y - x + prop.x, h]), color) : face;
      if (!meshed) {
        sculpt(draw, { ...local, y: local.y - local.depth * .34, depth: local.depth * .31 },
          [[0, 1, 1, 0x715050], [.82, 1, 1, 0xae7b5d]], square);
        for (const side of [-1, 1]) {
          sculpt(draw, { ...local, x: local.x + side * local.width * .442, width: local.width * .09 },
            [[0, 1, .85, 0x69424a], [.79, .8, .84, 0x9f6656]], square);
        }
      }
      const base = meshed ? .82 : 1;
      sculpt(draw, { ...local, y: local.y + local.depth * .16, depth: local.depth * .68 },
        [[0, base, base, 0x553d45], [.48, base, base, 0x86564b], [.55, base, base, 0xba8566]], square);
      if (meshed) break;
      // Low eaves, a narrow ridge beam and striped panels read as cloth and snow.
      for (let i = 0; i < 7; i++) {
        const w = local.width / 7;
        const x = local.x + (i - 3) * w;
        const cloth = i % 2 ? 0xe1b986 : 0xb46764;
        sculpt(draw, { ...local, x, width: w },
          [[.79, 1, 1, cloth], [.83, 1, 1, cloth], [.96, 1, .31, cloth], [1, 1, .12, 0xe7dbd5]], square);
      }
      break;
    }
  }
}

export function timberEdgeFirs(map: CompiledSnowballMap) {
  const rear = -map.bounds.halfWidth / FIXED;
  const east = map.bounds.halfLength / FIXED;
  return [[-east - 5, rear - 21, 46], [-east + 42, rear - 42, 60], [-east + 75, rear - 24, 41],
    [-east + 271, rear - 29, 49], [-east + 299, rear - 39, 57],
    [east - 212, rear - 29, 57], [east - 179, rear - 42, 49], [east - 34, rear - 30, 55],
    [east + 31, rear + 52, 47], [-east - 38, rear + 65, 51]]
    .map(([x, y, height]) => ({ x: x!, y: y!, width: height! * .63, depth: height! * .58, height: height! }))
    .sort((a, b) => a.y - b.y);
}
