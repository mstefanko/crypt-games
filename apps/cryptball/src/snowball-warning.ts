import { coverTime, snowballShelterContact } from "../sim/modes/snowball/geometry";
import { SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, SNOWBALL_DUCK_HEIGHT } from "../sim/modes/snowball/spec";
import type { SnowballShot } from "../sim/modes/snowball/types";
import { projectCourt } from "./projection";
import type { ViewportRect } from "./viewport";

const WARNING_TICKS = 30;

/** Pick the soonest offscreen public shot whose current path approaches the
 * athlete. This is presentation only. Cover and target movement can change its outcome. */
export function incomingSnowball(
  shots: readonly SnowballShot[], player: { id: string; x: number; y: number },
  tick: number, view: ViewportRect, exclusions: readonly ViewportRect[] = [],
  defense?: { ducking: boolean; invulnerableUntil: number },
) {
  let warning: { x: number; y: number; angle: number; time: number } | undefined;
  for (const shot of shots) {
    if (shot.ownerId === player.id) continue;
    const point = projectCourt(shot.x / 256, shot.y / 256, "snowball");
    point.y -= shot.z / 256;
    if (point.x >= view.x && point.x <= view.x + view.width &&
        point.y >= view.y && point.y <= view.y + view.height) continue;
    const dx = player.x - shot.x, dy = player.y - shot.y;
    const speedSquared = shot.vx ** 2 + shot.vy ** 2;
    if (!speedSquared) continue;
    const closest = (dx * shot.vx + dy * shot.vy) / speedSquared;
    const miss = (dx - closest * shot.vx) ** 2 + (dy - closest * shot.vy) ** 2;
    const radius = SNOW_SHOT_RADIUS + SNOW_BODY_RADIUS;
    if (closest <= 0 || miss > radius ** 2) continue;
    const time = closest - Math.sqrt((radius ** 2 - miss) / speedSquared);
    if (time > Math.min(WARNING_TICKS, shot.expiresTick - tick) || warning && warning.time <= time) continue;
    const travel = Math.max(0, time);
    const motion = { x: Math.round(shot.vx * travel), y: Math.round(shot.vy * travel) };
    if (tick + Math.ceil(travel) < (defense?.invulnerableUntil ?? 0)) continue;
    if (coverTime(shot, motion, shot.z) <= 65536) continue;
    if (defense?.ducking && shot.z > SNOWBALL_DUCK_HEIGHT &&
        snowballShelterContact({ x: shot.x + motion.x, y: shot.y + motion.y }, { x: shot.vx, y: shot.vy },
          Math.sqrt(speedSquared) * (travel + Math.max(0, tick - shot.spawnTick)))) continue;
    const left = view.x + 12, right = view.x + view.width - 12;
    const top = view.y + 12, bottom = view.y + view.height - 12;
    if (left > right || top > bottom) continue;
    const foot = projectCourt(player.x / 256, player.y / 256, "snowball");
    const fromX = Math.max(left, Math.min(right, foot.x));
    const fromY = Math.max(top, Math.min(bottom, foot.y - 12));
    const x = point.x - fromX, y = point.y - fromY;
    const edge = Math.min(
      x > 0 ? (right - fromX) / x : x < 0 ? (left - fromX) / x : Infinity,
      y > 0 ? (bottom - fromY) / y : y < 0 ? (top - fromY) / y : Infinity,
      1,
    );
    const edgeX = Math.max(left, Math.min(right, fromX + edge * x));
    const edgeY = Math.max(top, Math.min(bottom, fromY + edge * y));
    const clear = clearEdgePoint(edgeX, edgeY, left, right, top, bottom, exclusions);
    if (clear) warning = { ...clear, angle: Math.atan2(point.y - clear.y, point.x - clear.x), time };
  }
  return warning;
}

// The nearest clear position on an edge is either the original coordinate,
// a corner, or just outside one of the HUD rectangles.
function clearEdgePoint(x: number, y: number, left: number, right: number, top: number, bottom: number,
  exclusions: readonly ViewportRect[]) {
  const pad = 10;
  const clear = (px: number, py: number) => !exclusions.some(r =>
    px + pad > r.x && px - pad < r.x + r.width && py + pad > r.y && py - pad < r.y + r.height);
  if (clear(x, y)) return { x, y };
  const xs = [left, right, x, ...exclusions.flatMap(r => [r.x - pad, r.x + r.width + pad])];
  const ys = [top, bottom, y, ...exclusions.flatMap(r => [r.y - pad, r.y + r.height + pad])];
  const candidates = [
    ...xs.filter(px => px >= left && px <= right).flatMap(px => [{ x: px, y: top }, { x: px, y: bottom }]),
    ...ys.filter(py => py >= top && py <= bottom).flatMap(py => [{ x: left, y: py }, { x: right, y: py }]),
  ];
  return candidates.filter(p => clear(p.x, p.y))
    .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
}
