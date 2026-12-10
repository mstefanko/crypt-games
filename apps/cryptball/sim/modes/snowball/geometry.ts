import { routeSnowball as exactRoute } from "./geometry-exact";
import { CIRCLE_LIMITS, circleSweepRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F, length } from "../../rules";
import { SNOW_BLOCKERS, SNOWBALL_DUCK_HEIGHT, SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, SNOW_SHOT_RADIUS } from "./spec";

export type Point = { x: number; y: number };

type Blocker = typeof SNOW_BLOCKERS[number];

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

export function coverContact(start: Point, motion: Point, height: number, radius = SNOW_SHOT_RADIUS) {
  const segments = Math.max(1, Math.ceil(length(motion.x, motion.y) / (CIRCLE_LIMITS.displacement - 2)));
  if (segments > 1) {
    const blockers = SNOW_BLOCKERS.filter(({ height: top, rect }) =>
      height <= top && crossesPaddedBox(start, motion, radius + 1, rect));
    if (!blockers.length) return null;
    let previous = start;
    for (let i = 1; i <= segments; i++) {
      const next = {
        x: start.x + Math.trunc(motion.x * i / segments),
        y: start.y + Math.trunc(motion.y * i / segments),
      };
      const contact = sweepCover(previous, { x: next.x - previous.x, y: next.y - previous.y }, height, radius, blockers);
      if (contact) return { id: contact.id, time: ((i - 1) * 65536 + contact.time) / segments };
      previous = next;
    }
    return null;
  }
  return sweepCover(start, motion, height, radius);
}

function sweepCover(start: Point, motion: Point, height: number, radius: number, blockers = SNOW_BLOCKERS) {
  let first: { id: string; time: number } | null = null;
  for (const blocker of blockers) {
    if (height > blocker.height || !nearSweep(start, motion, radius, blocker.rect)) continue;
    const time = circleSweepRect({ ...start, radius }, motion, blocker.rect);
    if (time !== null && (!first || time < first.time)) first = { id: blocker.id, time };
  }
  return first;
}

/** Trace back toward the shooter from a crouched contact, up to the shelter depth. */
export function snowballShelterContact(
  contact: Point,
  shotMotion: Point,
  traveledDistance: number,
  queryCover: (start: Point, motion: Point, height: number) => { id: string; time: number } | null = coverContact,
) {
  const speed = length(shotMotion.x, shotMotion.y);
  if (!speed || traveledDistance <= 0) return null;
  const reach = Math.min(traveledDistance, 22 * F);
  const behind = {
    x: Math.round(-shotMotion.x * reach / speed),
    y: Math.round(-shotMotion.y * reach / speed),
  };
  const shelter = queryCover(contact, behind, SNOWBALL_DUCK_HEIGHT);
  if (!shelter) return null;
  return {
    id: shelter.id,
    point: {
      x: contact.x + Math.trunc(behind.x * shelter.time / 65536),
      y: contact.y + Math.trunc(behind.y * shelter.time / 65536),
    },
  };
}

export function coverTime(start: Point, motion: Point, height: number, radius = SNOW_SHOT_RADIUS): number {
  return coverContact(start, motion, height, radius)?.time ?? Infinity;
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

export function snowballCanStand(p: Point) {
  return Math.abs(p.x) <= SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS &&
    Math.abs(p.y) <= SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS &&
    coverTime(p, { x: 0, y: 0 }, 0, SNOW_BODY_RADIUS) === Infinity;
}

const corners = SNOW_BLOCKERS.flatMap(({ rect }) => {
  const margin = SNOW_BODY_RADIUS + 5 * F;
  return [rect.x - margin, rect.x + rect.width + margin].flatMap((x) =>
    [rect.y - margin, rect.y + rect.height + margin].map((y) => ({ x, y })),
  );
}).filter(snowballCanStand);

function clear(start: Point, goal: Point) {
  // Navigation needs only visibility. Prove clear misses and deep crossings
  // using the straight segment. Substep truncation shifts it by <1 per axis;
  // resolve the remaining near-corner and tangent cases with the exact sweep.
  const motion = { x: goal.x - start.x, y: goal.y - start.y };
  const span = motion.x * motion.x + motion.y * motion.y;
  for (const { rect } of SNOW_BLOCKERS) {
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
      return coverTime(start, motion, 0, SNOW_BODY_RADIUS) === Infinity;
  }
  return true;
}

const links = corners.map((a) => corners.map((b) => clear(a, b) ? length(a.x - b.x, a.y - b.y) : Infinity));

// Exact fixed-point coordinates against the static cover and corner graph.
// Direction matters at touching contacts, so incoming and outgoing edges are separate.
const startCosts = new Map<string, number[]>();
const goalEdges = new Map<string, { length: number; clear?: boolean }[]>();
const routePointLimit = 256;
function remembered<T>(cache: Map<string, T>, point: Point, create: () => T) {
  const key = `${point.x},${point.y}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const value = create();
  if (cache.size >= routePointLimit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

type RouteVariant = "exact" | "fast" | "cache" | "cold";
let variant: RouteVariant = "fast";
export function setRouteVariant(value: RouteVariant) {
  variant = value;
  if (variant === "cold") clearRouteCache();
}
const coldStarts = new Map<string, number[]>();
const coldGoals = new Map<string, { length: number; clear?: boolean }[]>();
export function routeSnowball(start: Point, goal: Point) {
  if (variant === "exact") return exactRoute(start, goal);
  if (clear(start, goal)) return goal;
  const startVector = () => corners.map(p =>
    clear(start, p) ? length(p.x - start.x, p.y - start.y) : Infinity);
  const costs = variant === "fast" ? startVector()
    : remembered(variant === "cold" ? coldStarts : startCosts, start, startVector).slice();
  const ends = variant === "fast" ? undefined : remembered(
    variant === "cold" ? coldGoals : goalEdges, goal,
    () => corners.map(p => ({ length: length(p.x - goal.x, p.y - goal.y) })),
  );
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
    const end = ends?.[next];
    const total = costs[next] + (end?.length ?? length(p.x - goal.x, p.y - goal.y));
    if (total < best && (end ? (end.clear ??= clear(p, goal)) : clear(p, goal))) {
      best = total;
      waypoint = corners[first[next]];
    }
    for (let i = 0; i < costs.length; i++)
      if (!visited[i] && costs[next] + links[next][i] < costs[i]) {
        costs[i] = costs[next] + links[next][i];
        first[i] = first[next];
      }
  }
  return waypoint;
}

export function clearRouteCache() {
  coldStarts.clear();
  coldGoals.clear();
}
