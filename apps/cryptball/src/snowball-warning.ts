import type { SportId } from "../sim/contract";
import type { SnowballDefense } from "../sim/modes/snowball/body-height";
import { snowballHeightAt, snowballThreat, type SnowballFlight } from "../sim/modes/snowball/flight";
import type { SnowballShot } from "../sim/modes/snowball/types";
import { projectCourt } from "./projection";
import type { ViewportRect } from "./viewport";

const WARNING_TICKS = 30;
type WarningTarget = { id: string; x: number; y: number } & SnowballDefense;

/** Pick the soonest offscreen public shot whose current path approaches the
 * athlete. This is presentation only. Cover and target movement can change its outcome. */
export function incomingSnowball(
  shots: readonly SnowballShot[], player: WarningTarget,
  tick: number, view: ViewportRect, exclusions: readonly ViewportRect[] = [],
  defense?: { ducking: boolean; invulnerableUntil: number },
  sampleAge = (shot: SnowballShot) => tick - shot.spawnTick,
) {
  return incomingSnowballFlight(shots.map(shot => ({
    ...shot,
    age: sampleAge(shot),
    duration: shot.expiresTick - shot.spawnTick,
    launch: shot.launchX === undefined ? undefined : { x: shot.launchX, y: shot.launchY! },
  })), player, tick, "snowball", view, exclusions, defense);
}

export function incomingSnowballFlight(
  shots: readonly (SnowballFlight & { ownerId: string })[], player: WarningTarget,
  tick: number, sport: SportId, view: ViewportRect, exclusions: readonly ViewportRect[],
  defense?: { ducking: boolean; invulnerableUntil: number },
) {
  let warning: { x: number; y: number; angle: number; time: number } | undefined;
  for (const shot of shots) {
    if (shot.ownerId === player.id) continue;
    const point = projectCourt(shot.x / 256, shot.y / 256, sport);
    point.y -= snowballHeightAt(shot.z, shot.duration, shot.age) / 256;
    if (point.x >= view.x && point.x <= view.x + view.width &&
        point.y >= view.y && point.y <= view.y + view.height) continue;
    const threat = snowballThreat(shot, player, WARNING_TICKS, undefined, defense?.ducking);
    if (!threat || (defense?.ducking && threat.shelter)) continue;
    const time = threat.ticks;
    if ((warning && warning.time <= time) || tick + Math.max(1, Math.ceil(time)) < (defense?.invulnerableUntil ?? 0)) continue;
    const left = view.x + 12, right = view.x + view.width - 12;
    const top = view.y + 12, bottom = view.y + view.height - 12;
    if (left > right || top > bottom) continue;
    const foot = projectCourt(player.x / 256, player.y / 256, sport);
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
