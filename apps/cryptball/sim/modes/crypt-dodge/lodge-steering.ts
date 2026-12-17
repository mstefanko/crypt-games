import { FIXED as F, length } from "../../rules";
import { snowballContains } from "../snowball/boundary";
import type { Point } from "../snowball/geometry";
import type { CompiledSnowballMap, SnowballOpening } from "../snowball/maps";
import { navigationSweepClear } from "../snowball/navigation-geometry";
import { SNOW_BODY_RADIUS } from "../snowball/spec";

const bodyDiameter = 2 * SNOW_BODY_RADIUS;
const clearance = bodyDiameter + F / 4;
const clearanceSquared = clearance * clearance;
const blockerRangeSquared = (clearance + 4 * F) ** 2;
// Round the 16 * F radius at 30-degree steps from +x toward +y.
// The first quadrant uses radius, radius / 2, and round(radius * sqrt(3) / 2).
// Reflect their signs around the axes while keeping the original sample order.
const ring: readonly Point[] = [
  { x: 4096, y: 0 },
  { x: 3547, y: 2048 },
  { x: 2048, y: 3547 },
  { x: 0, y: 4096 },
  { x: -2048, y: 3547 },
  { x: -3547, y: 2048 },
  { x: -4096, y: 0 },
  { x: -3547, y: -2048 },
  { x: -2048, y: -3547 },
  { x: 0, y: -4096 },
  { x: 2048, y: -3547 },
  { x: 3547, y: -2048 },
];

function squaredDistance(a: Point, b: Point) {
  const x = a.x - b.x, y = a.y - b.y;
  return x * x + y * y;
}

function nearOpening(p: Point, { center, outward, width, depth }: SnowballOpening, margin: number) {
  const x = p.x - center.x, y = p.y - center.y;
  return Math.abs(x * outward.x + y * outward.y) <= depth / 2 + margin &&
    Math.abs(y * outward.x - x * outward.y) <= width / 2 + margin;
}

function obstructs(start: Point, end: Point, body: Point) {
  const x = body.x - start.x, y = body.y - start.y;
  const dx = end.x - start.x, dy = end.y - start.y;
  const span = dx * dx + dy * dy;
  const along = x * dx + y * dy;
  // Permit departure from existing contact if the gap grows along the leg.
  if (along <= 0 || !span) return false;
  if (along >= span) return squaredDistance(end, body) < clearanceSquared;
  const cross = x * dy - y * dx;
  const squared = cross * cross;
  const limit = clearanceSquared * span;
  // Distinct rounded products preserve their order. Resolve any unsafe equality exactly.
  if (squared !== limit || Number.isSafeInteger(limit)) return squared < limit;
  return BigInt(cross) ** 2n < BigInt(clearanceSquared) * BigInt(span);
}

export function lodgeTeamWaypoint(
  start: Point, waypoint: Point, goal: Point, allies: readonly Point[], enemies: readonly Point[],
  map: CompiledSnowballMap, canShootFrom: (point: Point) => boolean,
): Point {
  if (start.x === waypoint.x && start.y === waypoint.y) return waypoint;
  const opening = map.openings.find(door => nearOpening(start, door, bodyDiameter + SNOW_BODY_RADIUS));
  if (!opening) return waypoint;
  const blocker = allies.find(ally => ally !== start &&
    nearOpening(ally, opening, bodyDiameter + SNOW_BODY_RADIUS) &&
    squaredDistance(ally, start) <= blockerRangeSquared &&
    obstructs(start, waypoint, ally));
  if (!blocker) return waypoint;

  const bodies = [...allies.filter(ally => ally !== start), ...enemies];
  const clear = (from: Point, to: Point, ignore?: Point) =>
    !bodies.some(body => body !== ignore && obstructs(from, to, body)) &&
    navigationSweepClear(from, to, map.blockers);
  const nodes = ring.map(offset => ({ x: blocker.x + offset.x, y: blocker.y + offset.y }))
    .filter(point => (point.x !== start.x || point.y !== start.y) &&
      snowballContains(point, SNOW_BODY_RADIUS, false, map) &&
      bodies.every(body => squaredDistance(point, body) >= clearanceSquared));
  const distance = (a: Point, b: Point) => length(a.x - b.x, a.y - b.y);
  const costs = nodes.map(node => clear(start, node) ? distance(start, node) : Infinity);
  const first = nodes.slice();
  const visited = new Set<number>();
  let best = Infinity;
  let detour = waypoint;
  // Search one ring around the blocker. Sample order breaks equal-cost ties.
  // A node can reconnect to the route or give the ordinary attack policy a
  // clear shot. The goal body is ignored only when evaluating reconnection.
  for (let i = 0; i < nodes.length; i++) {
    let next = -1;
    for (let j = 0; j < nodes.length; j++) {
      if (!visited.has(j) && costs[j] < (next < 0 ? best : costs[next])) next = j;
    }
    if (next < 0) break;
    visited.add(next);
    const node = nodes[next];
    const onward = clear(node, waypoint, goal) ? distance(node, waypoint) :
      clear(node, goal, goal) || canShootFrom(node) ? distance(node, goal) : Infinity;
    const total = costs[next] + onward;
    if (total < best) {
      best = total;
      detour = first[next];
    }
    for (let j = 0; j < nodes.length; j++) {
      if (visited.has(j)) continue;
      const cost = costs[next] + distance(node, nodes[j]);
      if (cost < costs[j] && clear(node, nodes[j])) {
        costs[j] = cost;
        first[j] = first[next];
      }
    }
  }
  return detour;
}
