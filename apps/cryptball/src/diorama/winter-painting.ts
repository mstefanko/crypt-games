import { projectCourt, unprojectCourt } from "../projection";
import type { SNOW_COVER } from "../../sim/modes/snowball/spec";
import type { Point, UV, WinterMesh } from "./winter-mesh";

type Cabin = Extract<(typeof SNOW_COVER)[number], { kind: "yard-cabin" }>;

// The delivered atlases are resampled from 1536 × 1024. Keep UVs in
// normalized source space, with four source pixels of transparent gutter.
const atlasUV = (x: number, y: number): UV => [x / 1536, 1 - y / 1024];
const firs = [
  { left: 16, right: 464, top: 85, bottom: 993, trunk: 241 },
  { left: 515, right: 1037, top: 8, bottom: 998, trunk: 765 },
  { left: 1093, right: 1523, top: 161, bottom: 993, trunk: 1300 },
] as const;

function paintedPoint(x: number, y: number, depth: number): Point {
  const foot = projectCourt(0, depth, "snowball");
  return [unprojectCourt(x, foot.y, "snowball").x, depth, foot.y - y];
}

export function paintedFir(mesh: WinterMesh, x: number, y: number, width: number, depth: number,
  height: number, variant: number, color: number, cover = false) {
  const { left, right, top, bottom, trunk } = firs[variant % firs.length]!;
  const foot = projectCourt(x, y, "snowball");
  const extent = projectCourt(x + width, y, "snowball").x - foot.x;
  const point = (u: number, v: number) => {
    const dx = (u - trunk) * 2 / (right - left);
    return paintedPoint(foot.x + dx * extent, foot.y - (bottom - v) / (bottom - top) * height,
      y - Math.abs(dx) * depth * .27);
  };
  // Only the playable fir needs a lower band for the depth adjustment.
  const rows = [bottom + 4, top - 4];
  if (cover) rows.splice(1, 0, bottom - (bottom - top) * .24);
  for (const [a, b] of [[left - 4, trunk], [trunk, right + 4]]) {
    for (let row = 1; row < rows.length; row++) {
      const low = rows[row - 1], high = rows[row];
      mesh.paintedQuad(point(a, low), point(b, low), point(b, high), point(a, high),
        [atlasUV(a, low), atlasUV(b, low), atlasUV(b, high), atlasUV(a, high)], color);
    }
  }
}

const lodge = { left: 6, right: 1525, top: 74, bottom: 964, chimney: 384, eaves: 495, ridge: 222 };

export function cabinChimney(p: Cabin): Point {
  return [p.x - p.width * .28, p.y + 4.45, p.height];
}

export function lodgePoint(p: Cabin, u: number, v: number): Point {
  const front = p.y + p.depth / 2;
  const [cx, cy, height] = cabinChimney(p);
  const chimney = projectCourt(cx, cy, "snowball");
  const floor = projectCourt(p.x, front, "snowball");
  const left = projectCourt(p.x - p.width / 2 - 1.8, front, "snowball").x;
  const right = projectCourt(p.x + p.width / 2 + 1.8, front, "snowball").x;
  const x = u < lodge.chimney
    ? chimney.x + (u - lodge.chimney) / (lodge.chimney - lodge.left) * (chimney.x - left)
    : chimney.x + (u - lodge.chimney) / (lodge.right - lodge.chimney) * (right - chimney.x);
  const y = floor.y + (v - lodge.bottom) / (lodge.bottom - lodge.top) * (floor.y - chimney.y + height);
  const roof = Math.min(1, Math.max(0, (lodge.eaves - v) / (lodge.eaves - lodge.ridge)));
  return paintedPoint(x, y, front + roof * (cy - front));
}

export function paintedLodge(mesh: WinterMesh, p: Cabin) {
  const rows = [lodge.bottom + 4, 910, 768, lodge.eaves, lodge.ridge, lodge.top - 4];
  for (let i = 1; i < rows.length; i++) {
    const lower = rows[i - 1]!, upper = rows[i]!;
    for (const [a, b] of [[lodge.left - 4, lodge.chimney], [lodge.chimney, lodge.right + 4]]) {
      mesh.paintedQuad(lodgePoint(p, a, lower), lodgePoint(p, b, lower),
        lodgePoint(p, b, upper), lodgePoint(p, a, upper),
        [atlasUV(a, lower), atlasUV(b, lower), atlasUV(b, upper), atlasUV(a, upper)], 0xf4edfa);
    }
  }
}
