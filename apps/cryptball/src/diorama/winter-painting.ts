import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { Vector3 } from "three";
import { LIFT_SCALE, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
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

function paintedPoint(x: number, y: number, depth: number, map = YARD_MAP): Point {
  const foot = projectCourt(0, depth, "snowball", map);
  return [unprojectCourt(x, foot.y, "snowball", map).x, depth, foot.y - y];
}

export function paintedFir(mesh: WinterMesh, x: number, y: number, width: number, depth: number,
  height: number, variant: number, color: number, cover = false, map = YARD_MAP) {
  const { left, right, top, bottom, trunk } = firs[variant % firs.length]!;
  const foot = projectCourt(x, y, "snowball", map);
  const extent = projectCourt(x + width, y, "snowball", map).x - foot.x;
  const point = (u: number, v: number) => {
    const dx = (u - trunk) * 2 / (right - left);
    return paintedPoint(foot.x + dx * extent, foot.y - (bottom - v) / (bottom - top) * height,
      y - Math.abs(dx) * depth * .27, map);
  };
  // Only the playable fir needs a lower band for the depth adjustment.
  const rows = [bottom + 4, top - 4];
  if (cover) rows.splice(1, 0, bottom - (bottom - top) * .24);
  for (const [a, b] of [[left - 4, trunk], [trunk, right + 4]]) {
    for (let row = 1; row < rows.length; row++) {
      const low = rows[row - 1], high = rows[row];
      mesh.paintedQuad(point(a, low), point(b, low), point(b, high), point(a, high),
        [atlasUV(a, low), atlasUV(b, low), atlasUV(b, high), atlasUV(a, high)], color, [x, y, 0]);
    }
  }
}

const lodge = { left: 6, right: 1525, top: 74, bottom: 964, chimney: 384, eaves: 495, ridge: 222 };

export function cabinChimney(p: Cabin): Point {
  return [p.x - p.width * .28, p.y + 4.45, p.height];
}

export function lodgePoint(p: Cabin, u: number, v: number, map = YARD_MAP): Point {
  const front = p.y + p.depth / 2;
  const [cx, cy, height] = cabinChimney(p);
  const chimney = projectCourt(cx, cy, "snowball", map);
  const floor = projectCourt(p.x, front, "snowball", map);
  const left = projectCourt(p.x - p.width / 2 - 1.8, front, "snowball", map).x;
  const right = projectCourt(p.x + p.width / 2 + 1.8, front, "snowball", map).x;
  const x = u < lodge.chimney
    ? chimney.x + (u - lodge.chimney) / (lodge.chimney - lodge.left) * (chimney.x - left)
    : chimney.x + (u - lodge.chimney) / (lodge.right - lodge.chimney) * (right - chimney.x);
  const y = floor.y + (v - lodge.bottom) / (lodge.bottom - lodge.top) * (floor.y - chimney.y + height);
  const roof = Math.min(1, Math.max(0, (lodge.eaves - v) / (lodge.eaves - lodge.ridge)));
  return paintedPoint(x, y, front + roof * (cy - front), map);
}

export function paintedLodge(mesh: WinterMesh, p: Cabin, map = YARD_MAP) {
  const rows = [lodge.bottom + 4, 910, 768, lodge.eaves, lodge.ridge, lodge.top - 4];
  for (let i = 1; i < rows.length; i++) {
    const lower = rows[i - 1]!, upper = rows[i]!;
    for (const [a, b] of [[lodge.left - 4, lodge.chimney], [lodge.chimney, lodge.right + 4]]) {
      mesh.paintedQuad(lodgePoint(p, a, lower, map), lodgePoint(p, b, lower, map),
        lodgePoint(p, b, upper, map), lodgePoint(p, a, upper, map),
        [atlasUV(a, lower), atlasUV(b, lower), atlasUV(b, upper), atlasUV(a, upper)],
        0xf4edfa, [p.x, p.y + p.depth / 2, 0]);
    }
  }
}

/** Let the upper card turn partway with the camera while its snow line stays fixed. */
export function paintingAdjustment(basis: CameraBasis, out: Vector3) {
  const turn = basis.turn * .58;
  return out.set(Math.cos(turn), Math.sin(turn), .55 * (1 / basis.liftScale - 1));
}

export const paintingVertex = `
  attribute vec2 paintAnchor;
  uniform vec3 paintAdjustment;
  vec3 adjustedPainting(vec3 vertex) {
    float weight = clamp(vertex.y / ${16 * LIFT_SCALE}, 0., 1.);
    vec2 q = vertex.xz - paintAnchor;
    vec2 turned = vec2(paintAdjustment.x * q.x + paintAdjustment.y * q.y,
      -paintAdjustment.y * q.x + paintAdjustment.x * q.y);
    vertex.xz += (turned - q) * weight;
    vertex.y *= 1. + paintAdjustment.z * weight;
    return vertex;
  }
`;

export function adjustPainting(point: Vector3, x: number, z: number, adjustment: Vector3) {
  const weight = Math.min(1, Math.max(0, point.y / (16 * LIFT_SCALE)));
  const dx = point.x - x, dz = point.z - z;
  point.x += ((adjustment.x - 1) * dx + adjustment.y * dz) * weight;
  point.z += (-adjustment.y * dx + (adjustment.x - 1) * dz) * weight;
  point.y *= 1 + adjustment.z * weight;
  return point;
}
