import { CIRCLE_LIMITS, circleSweepRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F, length } from "../../rules";
import { SNOW_BLOCKERS, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "./spec";

export type Point = { x: number; y: number };

export function coverTime(start: Point, motion: Point, height: number, radius = SNOW_SHOT_RADIUS): number {
  const segments = Math.max(1, Math.ceil(length(motion.x, motion.y) / (CIRCLE_LIMITS.displacement - 2)));
  if (segments > 1) {
    let previous = start;
    for (let i = 1; i <= segments; i++) {
      const next = {
        x: start.x + Math.trunc(motion.x * i / segments),
        y: start.y + Math.trunc(motion.y * i / segments),
      };
      const time = coverTime(previous, { x: next.x - previous.x, y: next.y - previous.y }, height, radius);
      if (time !== Infinity) return ((i - 1) * 65536 + time) / segments;
      previous = next;
    }
    return Infinity;
  }
  let first = Infinity;
  for (const blocker of SNOW_BLOCKERS) {
    if (height > blocker.height) continue;
    const time = circleSweepRect({ ...start, radius }, motion, blocker.rect);
    if (time !== null) first = Math.min(first, time);
  }
  return first;
}

export function movePastCover(start: Point, motion: Point) {
  const result = { ...start };
  for (const axis of ["x", "y"] as const) {
    const delta = { x: 0, y: 0, [axis]: motion[axis] };
    if (!delta[axis]) continue;
    const time = coverTime(result, delta, 0, SNOW_BODY_RADIUS);
    result[axis] += Math.trunc(delta[axis] * Math.min(65536, Math.max(0, time - 1)) / 65536);
  }
  return result;
}

const corners = SNOW_BLOCKERS.flatMap(({ rect }) => {
  const margin = SNOW_BODY_RADIUS + 5 * F;
  return [rect.x - margin, rect.x + rect.width + margin].flatMap((x) =>
    [rect.y - margin, rect.y + rect.height + margin].map((y) => ({ x, y })),
  );
});

function clear(start: Point, goal: Point) {
  return coverTime(start, { x: goal.x - start.x, y: goal.y - start.y }, 0, SNOW_BODY_RADIUS) === Infinity;
}

const links = corners.map((a) => corners.map((b) => clear(a, b) ? length(a.x - b.x, a.y - b.y) : Infinity));

export function routeSnowball(start: Point, goal: Point) {
  if (clear(start, goal)) return goal;
  const costs = corners.map((p) => clear(start, p) ? length(p.x - start.x, p.y - start.y) : Infinity);
  const first = corners.map((_, i) => i);
  const visited = new Set<number>();
  let best = Infinity;
  let waypoint = start;
  for (let n = 0; n < corners.length; n++) {
    let next = -1;
    for (const [i, cost] of costs.entries())
      if (!visited.has(i) && cost < (next < 0 ? best : costs[next])) next = i;
    if (next < 0) break;
    visited.add(next);
    const p = corners[next];
    const total = costs[next] + length(p.x - goal.x, p.y - goal.y);
    if (total < best && clear(p, goal)) {
      best = total;
      waypoint = corners[first[next]];
    }
    for (const [i, distance] of links[next].entries())
      if (!visited.has(i) && costs[next] + distance < costs[i]) {
        costs[i] = costs[next] + distance;
        first[i] = first[next];
      }
  }
  return waypoint;
}
