import type { Point } from "./geometry";
import { YARD_MAP, type CompiledSnowballMap } from "./maps";
import { snowballClearingLimits } from "./maps/compile";
import { SNOW_BODY_RADIUS } from "./spec";

function clearingLimits(inset: number, strict: boolean, map: CompiledSnowballMap) {
  return snowballClearingLimits(map.bounds, inset, Number(strict));
}

export const SNOW_BODY_DIAGONAL = clearingLimits(SNOW_BODY_RADIUS, false, YARD_MAP).diagonal;

export function snowballContains(point: Point, inset = 0, strict = false, map = YARD_MAP) {
  const limits = clearingLimits(inset, false, map);
  const x = Math.abs(point.x), y = Math.abs(point.y);
  return strict
    ? x < limits.x && y < limits.y && x + y < limits.diagonal
    : x <= limits.x && y <= limits.y && x + y <= limits.diagonal;
}

/** Closest fixed-point point on the clearing, with an odd excess removed from x. */
export function clampSnowballPoint(point: Point, inset = 0, strict = false, map = YARD_MAP): Point {
  const limits = clearingLimits(inset, strict, map);
  const absX = Math.abs(point.x), absY = Math.abs(point.y);
  let x = Math.min(absX, limits.x), y = Math.min(absY, limits.y);
  if (x + y > limits.diagonal) {
    const projectedX = Math.floor((limits.diagonal + absX - absY) / 2);
    x = Math.max(limits.diagonal - limits.y, Math.min(limits.x, projectedX));
    y = limits.diagonal - x;
  }
  return { x: point.x < 0 ? -x : x, y: point.y < 0 ? -y : y };
}

/** First outward contact in 16-bit fractional time, or Infinity for no contact. */
export function snowballBoundaryTime(start: Point, motion: Point, inset = 0, map = YARD_MAP) {
  if (!snowballContains(start, inset, false, map)) return 0;
  const limits = clearingLimits(inset, false, map);
  let first = Infinity;
  for (const sign of [-1, 1]) {
    const dx = sign * motion.x, dy = sign * motion.y;
    const x = sign * start.x, y = sign * start.y;
    if (dx > 0 && x + dx >= limits.x)
      first = Math.min(first, Math.ceil((limits.x - x) * 65536 / dx));
    if (dy > 0 && y + dy >= limits.y)
      first = Math.min(first, Math.ceil((limits.y - y) * 65536 / dy));
    for (const other of [-1, 1]) {
      const diagonal = x + other * start.y;
      const speed = dx + other * motion.y;
      if (speed > 0 && diagonal + speed >= limits.diagonal)
        first = Math.min(first, Math.ceil((limits.diagonal - diagonal) * 65536 / speed));
    }
  }
  return first;
}
