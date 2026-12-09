import { circleOverlapsRect, circleSweepRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F, length } from "../../rules";
import { DODGE } from "./spec";

export const SNOW_HALF_LENGTH = 240;
export const SNOW_SPAWNS = [
  { x: 205, y: -62 },
  { x: 205, y: 0 },
  { x: 205, y: 62 },
  { x: 172, y: -61 },
  { x: 172, y: 0 },
  { x: 172, y: 61 },
] as const;

export const SNOW_COVER = [
  { id: "fort-west", kind: "fort", x: -104, y: -34, width: 31, depth: 22, height: 16 },
  { id: "fort-east", kind: "fort", x: 104, y: 34, width: 31, depth: 22, height: 16 },
  { id: "woodpile-west", kind: "woodpile", x: -138, y: 36, width: 24, depth: 19, height: 14 },
  { id: "woodpile-east", kind: "woodpile", x: 138, y: -36, width: 24, depth: 19, height: 14 },
] as const;

type Point = { x: number; y: number };
export const SNOW_BLOCKERS = SNOW_COVER.map((cover) => ({
  id: cover.id,
  height: cover.height * F,
  rect: {
    x: (cover.x - cover.width / 2) * F,
    y: (cover.y - cover.depth / 2) * F,
    width: cover.width * F,
    height: cover.depth * F,
  },
}));

export function snowAthleteOverlapsCover(position: Point) {
  return SNOW_BLOCKERS.some(({ rect }) =>
    circleOverlapsRect({ ...position, radius: DODGE.bodyRadius - 1 }, rect),
  );
}

export function clipSnowAthlete(start: Point, end: Point) {
  const motion = { x: end.x - start.x, y: end.y - start.y };
  if (!motion.x && !motion.y) return end;
  const circle = { ...start, radius: DODGE.bodyRadius };
  let stop = 65536;
  for (const { rect } of SNOW_BLOCKERS) {
    const t = circleSweepRect(circle, motion, rect);
    if (t !== null) stop = Math.min(stop, Math.max(0, t - 1));
  }
  if (stop === 65536) return end;
  const position = {
    x: start.x + Math.trunc((motion.x * stop) / 65536),
    y: start.y + Math.trunc((motion.y * stop) / 65536),
  };
  return snowAthleteOverlapsCover(position) ? start : position;
}

/** Cover protects only the back of its own half, within a body and a half of the prop. */
export function behindSnowCover(p: Point, team: 0 | 1, blocker: typeof SNOW_BLOCKERS[number]) {
  const { rect } = blocker;
  const face = team === 0 ? rect.x : rect.x + rect.width;
  const gap = (p.x - face) * (team === 0 ? -1 : 1);
  return (team === 0 ? rect.x < 0 : rect.x > 0) &&
    gap >= DODGE.bodyRadius && gap <= 19 * F &&
    p.y >= rect.y && p.y <= rect.y + rect.height;
}

/** First intersection with an athlete along this ray, expressed in multiples of the substep. */
export function snowRayAthlete(start: Point, motion: Point, p: Point) {
  const x = p.x - start.x, y = p.y - start.y;
  const squared = motion.x * motion.x + motion.y * motion.y;
  if (!squared) return null;
  const dot = x * motion.x + y * motion.y;
  const cross = x * motion.y - y * motion.x;
  const reach = DODGE.bodyRadius + DODGE.ballRadius;
  const discriminant = squared * reach * reach - cross * cross;
  if (dot <= 0 || discriminant < 0) return null;
  return Math.max(0, (dot - Math.sqrt(discriminant)) / squared);
}

/** Find a short waypoint around the first obstructing prop's expanded footprint. */
export function routeSnowAthlete(start: Point, goal: Point) {
  const interval = (a: number, b: number, lo: number, hi: number) => {
    if (a === b) return lo < a && a < hi ? [-Infinity, Infinity] : [Infinity, -Infinity];
    const u = (lo - a) / (b - a), v = (hi - a) / (b - a);
    return [Math.min(u, v), Math.max(u, v)];
  };
  for (const { rect } of SNOW_BLOCKERS) {
    const margin = 8 * F;
    const left = rect.x - margin, right = rect.x + rect.width + margin;
    const top = rect.y - margin, bottom = rect.y + rect.height + margin;
    const crosses = (a: Point, b: Point) => {
      const [inx, outx] = interval(a.x, b.x, left, right);
      const [iny, outy] = interval(a.y, b.y, top, bottom);
      return Math.max(0, inx, iny) < Math.min(1, outx, outy);
    };
    if (!crosses(start, goal)) continue;

    const clearance = 5 * F;
    const corners = [
      { x: left - clearance, y: top - clearance },
      { x: left - clearance, y: bottom + clearance },
      { x: right + clearance, y: top - clearance },
      { x: right + clearance, y: bottom + clearance },
    ];
    const distance = (a: Point, b: Point) => length(a.x - b.x, a.y - b.y);
    let waypoint = goal;
    let shortest = Infinity;
    for (const first of corners) {
      if (crosses(start, first)) continue;
      for (const second of corners) {
        if (crosses(first, second) || crosses(second, goal)) continue;
        const cost = distance(start, first) + distance(first, second) + distance(second, goal);
        if (cost < shortest) {
          shortest = cost;
          waypoint = first;
        }
      }
    }
    return waypoint;
  }
  return goal;
}
