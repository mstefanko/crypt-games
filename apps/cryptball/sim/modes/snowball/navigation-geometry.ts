import { verticalCircleClearsRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F } from "../../rules";
import type { MapBounds, MapPoint, SnowballBlocker, SnowballOpening } from "./maps/types";

export const NAVIGATION_BODY = 7 * F;
export const TRAVERSAL_RECOVERY_TICKS = 10;
export const TRAVERSAL_EXIT = NAVIGATION_BODY + 2 * F;
const TRAVERSAL_RUN_IN = 16 * F;

export function snowballClearingLimits(bounds: MapBounds, inset: number, margin = 0) {
  return {
    x: bounds.halfLength - inset - margin,
    y: bounds.halfWidth - inset - margin,
    diagonal: bounds.halfLength + bounds.halfWidth - bounds.cornerCut - Math.ceil(inset * Math.SQRT2) - margin,
  };
}

export function navigationContains(limits: ReturnType<typeof snowballClearingLimits>, point: MapPoint) {
  const x = Math.abs(point.x), y = Math.abs(point.y);
  return x <= limits.x && y <= limits.y && x + y <= limits.diagonal;
}

type Rect = SnowballBlocker["rect"];

export function openingApproachReach(depth: number) {
  return depth / 2 + NAVIGATION_BODY + F;
}

export function openingHasClearApproach(
  { center, outward, width, depth }: SnowballOpening, bounds: MapBounds, blockers: readonly SnowballBlocker[],
) {
  const minimum = 30 * F;
  const along = outward.x ? "x" : "y";
  const across = outward.x ? "y" : "x";
  // Reserve room for the entire body at each navigation sample.
  const reach = openingApproachReach(depth) + NAVIGATION_BODY;
  const front = center[along] - reach;
  const back = center[along] + reach;
  const limits = snowballClearingLimits(bounds, 0);
  const farthest = Math.max(Math.abs(front), Math.abs(back));
  if (farthest > limits[along]) return false;
  const lateralLimit = Math.min(limits[across], limits.diagonal - farthest);
  let start = Math.max(center[across] - width / 2, -lateralLimit);
  const end = Math.min(center[across] + width / 2, lateralLimit);
  if (end - start < minimum) return false;

  // Project every obstruction along the full reserved depth across the door.
  // A single free interval must run through both sides. Its edges may touch solids.
  const blocked: [number, number][] = [];
  for (const { rect } of blockers) {
    const length = along === "x" ? rect.width : rect.height;
    if (rect[along] >= back || rect[along] + length <= front) continue;
    const span = across === "x" ? rect.width : rect.height;
    const low = Math.max(start, rect[across]);
    const high = Math.min(end, rect[across] + span);
    if (low < high) blocked.push([low, high]);
  }
  blocked.sort(([a], [b]) => a - b);
  for (const [low, high] of blocked) {
    if (low - start >= minimum) return true;
    start = Math.max(start, high);
  }
  return end - start >= minimum;
}

function distanceSquared(p: MapPoint, rect: Rect, right: number, bottom: number) {
  const x = Math.max(rect.x - p.x, p.x - right, 0);
  const y = Math.max(rect.y - p.y, p.y - bottom, 0);
  return x * x + y * y;
}

/** Closed swept circle against a rectangle, including rounded corners.
 * For disjoint segments and boxes a closest pair includes a segment endpoint
 * or a box corner. This tests long edges without time quantization or substeps. */
export function navigationSweepClear(start: MapPoint, end: MapPoint, blockers: readonly SnowballBlocker[]) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const span = dx * dx + dy * dy;
  const radius = NAVIGATION_BODY;
  const radiusSquared = radius * radius;
  const minX = Math.min(start.x, end.x) - radius, maxX = Math.max(start.x, end.x) + radius;
  const minY = Math.min(start.y, end.y) - radius, maxY = Math.max(start.y, end.y) + radius;
  for (const { rect } of blockers) {
    const right = rect.x + rect.width, bottom = rect.y + rect.height;
    if (minX > right || maxX < rect.x || minY > bottom || maxY < rect.y) continue;
    if (distanceSquared(start, rect, right, bottom) <= radiusSquared ||
        distanceSquared(end, rect, right, bottom) <= radiusSquared) return false;
    if (!span) continue;
    let enter = 0, leave = 1;
    if (dx) {
      const a = (rect.x - start.x) / dx, b = (right - start.x) / dx;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (dy) {
      const a = (rect.y - start.y) / dy, b = (bottom - start.y) / dy;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave && (dx || (start.x >= rect.x && start.x <= right)) &&
        (dy || (start.y >= rect.y && start.y <= bottom))) return false;
    // Dot and cross products fit exactly; allow for rounding of their products.
    const limit = radiusSquared * span * (1 + Number.EPSILON);
    for (const x of [rect.x - start.x, right - start.x]) {
      for (const y of [rect.y - start.y, bottom - start.y]) {
        const along = x * dx + y * dy;
        if (along <= 0 || along >= span) continue;
        const cross = x * dy - y * dx;
        if (cross * cross <= limit) return false;
      }
    }
  }
  return true;
}

export function traversalClear(
  start: MapPoint, end: MapPoint, crossed: string,
  bounds: MapBounds, blockers: readonly SnowballBlocker[],
) {
  const limits = snowballClearingLimits(bounds, NAVIGATION_BODY);
  return navigationContains(limits, start) && navigationContains(limits, end) &&
    blockers.every(({ id, rect }) => id === crossed ||
      verticalCircleClearsRect(start.x, start.y, end.y, NAVIGATION_BODY, rect));
}

export function traversalPath(
  x: number, startY: number, prop: SnowballBlocker,
  { bounds, blockers }: { bounds: MapBounds; blockers: readonly SnowballBlocker[] },
) {
  const { id, rect, vault } = prop;
  if (!vault) return null;
  const farY = rect.y + rect.height;
  const near = startY < rect.y;
  const approach = near ? rect.y - startY : startY - farY;
  if (approach < NAVIGATION_BODY || approach > NAVIGATION_BODY + TRAVERSAL_RUN_IN ||
    x < rect.x + NAVIGATION_BODY || x > rect.x + rect.width - NAVIGATION_BODY ||
    (vault.halfSpan !== undefined && Math.abs(x - rect.x - rect.width / 2) > vault.halfSpan)) return null;
  const endY = near ? farY + TRAVERSAL_EXIT : rect.y - TRAVERSAL_EXIT;
  if (!traversalClear({ x, y: startY }, { x, y: endY }, id, bounds, blockers)) return null;
  return { id, startY, endY, ticks: vault.ticks };
}
