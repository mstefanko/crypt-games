import { CIRCLE_LIMITS, circleSweepRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F, length } from "../../rules";
import { clampSnowballPoint, snowballContains } from "./boundary";
import { YARD_MAP, type CompiledSnowballMap, type SnowballBlocker } from "./maps";
import { navigationSweepClear, snowballClearingLimits, traversalClear } from "./navigation-geometry";
import { routeSnowballModular } from "./navigation";
import { SNOWBALL_DUCK_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "./spec";

export type Point = { x: number; y: number };

type Blocker = SnowballBlocker;

function nearSweep(start: Point, motion: Point, radius: number, rect: Blocker["rect"]) {
  const endX = start.x + motion.x, endY = start.y + motion.y;
  return Math.max(start.x, endX) + radius >= rect.x &&
    Math.min(start.x, endX) - radius <= rect.x + rect.width &&
    Math.max(start.y, endY) + radius >= rect.y &&
    Math.min(start.y, endY) - radius <= rect.y + rect.height;
}

function crossesPaddedBox(start: Point, motion: Point, padding: number, rect: Blocker["rect"]) {
  if (!nearSweep(start, motion, padding, rect)) return false;
  let enter = 0, leave = 1;
  if (motion.x) {
    const a = (rect.x - padding - start.x) / motion.x;
    const b = (rect.x + rect.width + padding - start.x) / motion.x;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  if (motion.y) {
    const a = (rect.y - padding - start.y) / motion.y;
    const b = (rect.y + rect.height + padding - start.y) / motion.y;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave;
}

export function coverContact(start: Point, motion: Point, height: number, radius = SNOW_SHOT_RADIUS, endHeight = height, map = YARD_MAP) {
  const segments = Math.max(1, Math.ceil(length(motion.x, motion.y) / (CIRCLE_LIMITS.displacement - 2)));
  if (segments > 1) {
    const blockers = map.blockers.filter(({ height: top, rect }) =>
      Math.min(height, endHeight) <= top && crossesPaddedBox(start, motion, radius + 1, rect));
    if (!blockers.length) return null;
    let previous = start;
    for (let i = 1; i <= segments; i++) {
      const next = {
        x: start.x + Math.trunc(motion.x * i / segments),
        y: start.y + Math.trunc(motion.y * i / segments),
      };
      const contact = sweepCover(previous, { x: next.x - previous.x, y: next.y - previous.y },
        height + (endHeight - height) * (i - 1) / segments,
        height + (endHeight - height) * i / segments, radius, blockers);
      if (contact) return { id: contact.id, time: ((i - 1) * 65536 + contact.time) / segments };
      previous = next;
    }
    return null;
  }
  return sweepCover(start, motion, height, endHeight, radius, map.blockers);
}

function sweepCover(start: Point, motion: Point, height: number, endHeight: number, radius: number, blockers: readonly Blocker[]) {
  let first: { id: string; time: number } | null = null;
  for (const blocker of blockers) {
    const top = blocker.height;
    if (Math.min(height, endHeight) > top || !nearSweep(start, motion, radius, blocker.rect)) continue;
    // Clip to the part of the path at or below the prop top. Starting this
    // sweep inside the footprint catches a shot descending onto the prop.
    const enter = height > top ? (top - height) / (endHeight - height) : 0;
    const leave = endHeight > top ? (top - height) / (endHeight - height) : 1;
    const x = start.x + Math.trunc(motion.x * enter), y = start.y + Math.trunc(motion.y * enter);
    const delta = {
      x: start.x + Math.trunc(motion.x * leave) - x,
      y: start.y + Math.trunc(motion.y * leave) - y,
    };
    const hit = circleSweepRect({ x, y, radius }, delta, blocker.rect);
    const time = hit === null ? null : enter * 65536 + hit * (leave - enter);
    if (time !== null && (!first || time < first.time)) first = { id: blocker.id, time };
  }
  return first;
}

/** Trace back toward the shooter from a crouched contact, up to the shelter depth. */
export function snowballShelterContact(
  contact: Point,
  shotMotion: Point,
  traveledDistance: number,
  queryCover?: (start: Point, motion: Point, height: number) => { id: string; time: number } | null,
  map = YARD_MAP,
) {
  const speed = length(shotMotion.x, shotMotion.y);
  if (!speed || traveledDistance <= 0) return null;
  const reach = Math.min(traveledDistance, 22 * F);
  const behind = {
    x: Math.round(-shotMotion.x * reach / speed),
    y: Math.round(-shotMotion.y * reach / speed),
  };
  const shelter = queryCover ? queryCover(contact, behind, SNOWBALL_DUCK_HEIGHT) :
    coverContact(contact, behind, SNOWBALL_DUCK_HEIGHT, SNOW_SHOT_RADIUS, SNOWBALL_DUCK_HEIGHT, map);
  if (!shelter) return null;
  return {
    id: shelter.id,
    point: {
      x: contact.x + Math.trunc(behind.x * shelter.time / 65536),
      y: contact.y + Math.trunc(behind.y * shelter.time / 65536),
    },
  };
}

export function coverTime(start: Point, motion: Point, height: number, radius = SNOW_SHOT_RADIUS, map = YARD_MAP): number {
  return coverContact(start, motion, height, radius, height, map)?.time ?? Infinity;
}

export function moveSnowballBody(start: Point, motion: Point, map = YARD_MAP) {
  const diagonal = snowballClearingLimits(map.bounds, SNOW_BODY_RADIUS).diagonal;
  const target = clampSnowballPoint({ x: start.x + motion.x, y: start.y + motion.y }, SNOW_BODY_RADIUS, false, map);
  if (map.routing === "modular" && navigationSweepClear(start, target, map.blockers)) return target;
  const result = { x: start.x, y: start.y };
  // Move inward first if the usual x-first bend would cross a bank.
  // A blocked first leg can leave less room for the second one.
  const yFirst = Math.abs(target.x) + Math.abs(start.y) > diagonal;
  for (const axis of yFirst ? ["y", "x"] as const : ["x", "y"] as const) {
    const limit = diagonal - Math.abs(axis === "x" ? result.y : result.x);
    const end = Math.max(-limit, Math.min(limit, target[axis]));
    const delta = { x: 0, y: 0, [axis]: end - start[axis] };
    if (!delta[axis]) continue;
    const time = coverTime(result, delta, 0, SNOW_BODY_RADIUS, map);
    result[axis] += Math.trunc(delta[axis] * Math.min(65536, Math.max(0, time - 1)) / 65536);
  }
  return result;
}

export function snowballCanStand(p: Point) {
  return snowballCanStandInMap(p, YARD_MAP);
}

export function snowballCanStandInMap(p: Point, map: CompiledSnowballMap) {
  return snowballContains(p, SNOW_BODY_RADIUS, false, map) &&
    coverTime(p, { x: 0, y: 0 }, 0, SNOW_BODY_RADIUS, map) === Infinity;
}

export function snowballTraversalClear(start: Point, end: Point, crossed: Blocker["id"], map = YARD_MAP) {
  return traversalClear(start, end, crossed, map.bounds, map.blockers);
}

function routeCorners(map: CompiledSnowballMap) {
  const margin = SNOW_BODY_RADIUS + 5 * F;
  return map.blockers.flatMap(({ rect }) =>
    [rect.x - margin, rect.x + rect.width + margin].flatMap(x =>
      [rect.y - margin, rect.y + rect.height + margin].map(y => ({ x, y })),
    ),
  ).filter(point => snowballCanStandInMap(point, map));
}

function clear(start: Point, goal: Point, map: CompiledSnowballMap) {
  // Navigation needs only visibility. Prove clear misses and deep crossings
  // using the straight segment. Substep truncation shifts it by <1 per axis;
  // resolve the remaining near-corner and tangent cases with the exact sweep.
  const motion = { x: goal.x - start.x, y: goal.y - start.y };
  const span = motion.x * motion.x + motion.y * motion.y;
  for (const { rect } of map.blockers) {
    if (!crossesPaddedBox(start, motion, SNOW_BODY_RADIUS + 1, rect)) continue;
    if (crossesPaddedBox(start, motion, 0, rect)) return false;
    // For disjoint segments and rectangles the closest pair includes an
    // endpoint or a rectangle corner. Two fixed units bound the substep error.
    const right = rect.x + rect.width, bottom = rect.y + rect.height;
    let distance = Infinity;
    for (const point of [start, goal]) {
      const dx = Math.max(rect.x - point.x, point.x - right, 0);
      const dy = Math.max(rect.y - point.y, point.y - bottom, 0);
      distance = Math.min(distance, dx * dx + dy * dy);
    }
    for (const x of [rect.x, right]) for (const y of [rect.y, bottom]) {
      const dx = x - start.x, dy = y - start.y;
      const along = dx * motion.x + dy * motion.y;
      if (along <= 0 || along >= span) continue;
      const cross = dx * motion.y - dy * motion.x;
      distance = Math.min(distance, cross * cross / span);
    }
    if (distance < (SNOW_BODY_RADIUS - 2) ** 2) return false;
    if (distance <= (SNOW_BODY_RADIUS + 2) ** 2)
      return coverTime(start, motion, 0, SNOW_BODY_RADIUS, map) === Infinity;
  }
  return true;
}

// Each entry is derived from its immutable map. Only Yard builds the
// legacy all-pairs visibility graph.
const routes = new WeakMap<CompiledSnowballMap, { corners: Point[]; links: number[][] }>();

export function routeSnowball(start: Point, goal: Point, map = YARD_MAP) {
  if (!snowballContains(goal, SNOW_BODY_RADIUS, false, map)) goal = clampSnowballPoint(goal, SNOW_BODY_RADIUS, false, map);
  if (map.routing === "modular") return routeSnowballModular(start, goal, map).waypoint;
  if (clear(start, goal, map)) return goal;
  let route = routes.get(map);
  if (!route) {
    const corners = routeCorners(map);
    const links = corners.map(a => corners.map(b => clear(a, b, map) ? length(a.x - b.x, a.y - b.y) : Infinity));
    route = { corners, links };
    routes.set(map, route);
  }
  const { corners, links } = route;
  const costs = corners.map((p) => clear(start, p, map) ? length(p.x - start.x, p.y - start.y) : Infinity);
  const first = corners.map((_, i) => i);
  const visited = new Uint8Array(corners.length);
  let best = Infinity;
  let waypoint = start;
  for (let n = 0; n < corners.length; n++) {
    let next = -1;
    for (let i = 0; i < costs.length; i++)
      if (!visited[i] && costs[i] < (next < 0 ? best : costs[next])) next = i;
    if (next < 0) break;
    visited[next] = 1;
    const p = corners[next];
    const total = costs[next] + length(p.x - goal.x, p.y - goal.y);
    if (total < best && clear(p, goal, map)) {
      best = total;
      waypoint = { ...corners[first[next]] };
    }
    for (let i = 0; i < costs.length; i++)
      if (!visited[i] && costs[next] + links[next][i] < costs[i]) {
        costs[i] = costs[next] + links[next][i];
        first[i] = first[next];
      }
  }
  return waypoint;
}
