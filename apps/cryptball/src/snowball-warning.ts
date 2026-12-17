import { YARD_MAP } from "../sim/modes/snowball/maps";
import { STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import type { SportId } from "../sim/contract";
import type { SnowballDefense } from "../sim/modes/snowball/body-height";
import { snowballHeightAt, snowballThreat, type SnowballFlight } from "../sim/modes/snowball/flight";
import type { SnowballShot } from "../sim/modes/snowball/types";
import type { Observation } from "./contract";
import { projectSnowballCourt } from "./snowball-camera";
import { snowballConcealmentViewer } from "./snowball-concealment";
import { snowballInputState } from "./snowball-input";
import type { ViewportPoint, ViewportRect } from "./viewport";

const WARNING_TICKS = 30;
const EARLY_ENTRY_TICKS = 42;
type WarningTarget = { id: string; x: number; y: number } & SnowballDefense;

export function snowballDuelRival(state: Observation, localId: string | undefined) {
  if (!localId || state.controlledId !== localId ||
      (state.sportId !== "snowball" && state.sportId !== "snowball-teams")) return;
  const { player, live } = snowballInputState(state);
  if (!player || !live) return;
  // A filtered Teams roster cannot establish that the round is down to a duel.
  if (state.dodge && snowballConcealmentViewer(state)) return;
  const solo = state.snowball;
  const living = solo
    ? solo.activeIds.filter(id => solo.athletes[id]?.health > 0)
    : state.players.filter(p => (state.dodge?.athletes[p.id]?.lives ?? 0) > 0).map(p => p.id);
  if (living.length !== 2 || !living.includes(localId)) return;
  const rival = state.players.find(p => p.id !== localId && living.includes(p.id));
  if (rival && (state.sportId === "snowball" || rival.team !== player.team)) return rival;
}

export function snowballDuelBearing(rival: ViewportRect, from: ViewportPoint,
  view: ViewportRect, safeView: ViewportRect, exclusions: readonly ViewportRect[]) {
  // A clipped athlete is still visible. Cover and UI occlusion do not count as offscreen.
  if (rival.x <= view.x + view.width && rival.x + rival.width >= view.x &&
      rival.y <= view.y + view.height && rival.y + rival.height >= view.y) return;
  return edgeBearing({ x: rival.x + rival.width / 2, y: rival.y + rival.height / 2 }, from, safeView, exclusions);
}

/** Pick the soonest offscreen public shot whose current path approaches the
 * athlete. This is presentation only. Cover and target movement can change its outcome. */
export function incomingSnowball(
  shots: readonly SnowballShot[], player: WarningTarget,
  tick: number, view: ViewportRect, exclusions: readonly ViewportRect[] = [],
  defense?: { ducking: boolean; invulnerableUntil: number },
  sampleAge = (shot: SnowballShot) => tick - shot.spawnTick,
  basis: CameraBasis = STANDARD_CAMERA, map = YARD_MAP,
  obscured?: (shot: SnowballFlight & { ownerId: string }, height: number) => boolean,
) {
  return incomingSnowballFlight(shots.map(shot => ({
    ...shot,
    age: sampleAge(shot),
    duration: shot.expiresTick - shot.spawnTick,
    launch: shot.launchX === undefined ? undefined : { x: shot.launchX, y: shot.launchY! },
  })), player, tick, "snowball", view, exclusions, defense, basis, map, obscured);
}

export function incomingSnowballFlight(
  shots: readonly (SnowballFlight & { ownerId: string })[], player: WarningTarget,
  tick: number, sport: SportId, view: ViewportRect, exclusions: readonly ViewportRect[],
  defense?: { ducking: boolean; invulnerableUntil: number },
  basis: CameraBasis = STANDARD_CAMERA, map = YARD_MAP,
  obscured?: (shot: SnowballFlight & { ownerId: string }, height: number) => boolean,
) {
  const visible = (p: ViewportPoint) => p.x >= view.x && p.x <= view.x + view.width &&
    p.y >= view.y && p.y <= view.y + view.height;
  let warning: { x: number; y: number; angle: number; time: number } | undefined;
  for (const shot of shots) {
    if (shot.ownerId === player.id) continue;
    const height = snowballHeightAt(shot.z, shot.duration, shot.age);
    const point = projectSnowballCourt(basis, shot.x / 256, shot.y / 256, sport, height / 256, map);
    const concealedInView = visible(point);
    if (concealedInView && !obscured?.(shot, height)) continue;
    const threat = snowballThreat(shot, player, EARLY_ENTRY_TICKS, undefined, defense?.ducking, map);
    if (!threat || (defense?.ducking && threat.shelter)) continue;
    const time = threat.ticks;
    if (time > WARNING_TICKS) {
      // Preserve the stock window for shots that stay offscreen. Extend if
      // the ball is expected to be in view by the time that window opens.
      const ticks = Math.ceil(time - WARNING_TICKS);
      const { carry } = shot;
      const dx = carry ? Math.trunc((shot.vx * ticks * 4 + carry.rx) / 240) : shot.vx * ticks;
      const dy = carry ? Math.trunc((shot.vy * ticks * 4 + carry.ry) / 240) : shot.vy * ticks;
      const atWindow = projectSnowballCourt(basis, (shot.x + dx) / 256, (shot.y + dy) / 256, sport,
        snowballHeightAt(shot.z, shot.duration, shot.age + ticks) / 256, map);
      if (!visible(atWindow)) continue;
    }
    if ((warning && warning.time <= time) || tick + Math.max(1, Math.ceil(time)) < (defense?.invulnerableUntil ?? 0)) continue;
    const foot = projectSnowballCourt(basis, player.x / 256, player.y / 256, sport, 0, map);
    const bearing = edgeBearing(point, { x: foot.x, y: foot.y - 12 }, view, exclusions, concealedInView);
    if (bearing) warning = { ...bearing, time };
  }
  return warning;
}

function edgeBearing(point: ViewportPoint, from: ViewportPoint, view: ViewportRect,
  exclusions: readonly ViewportRect[], forceEdge = false) {
  const left = view.x + 12, right = view.x + view.width - 12;
  const top = view.y + 12, bottom = view.y + view.height - 12;
  if (left > right || top > bottom) return;
  const fromX = Math.max(left, Math.min(right, from.x));
  const fromY = Math.max(top, Math.min(bottom, from.y));
  const x = point.x - fromX, y = point.y - fromY;
  if (!x && !y) return;
  const edge = Math.min(
    x > 0 ? (right - fromX) / x : x < 0 ? (left - fromX) / x : Infinity,
    y > 0 ? (bottom - fromY) / y : y < 0 ? (top - fromY) / y : Infinity,
    forceEdge ? Infinity : 1,
  );
  const edgeX = Math.max(left, Math.min(right, fromX + edge * x));
  const edgeY = Math.max(top, Math.min(bottom, fromY + edge * y));
  const clear = clearEdgePoint(edgeX, edgeY, left, right, top, bottom, exclusions);
  if (clear) return { ...clear, angle: forceEdge ? Math.atan2(y, x) : Math.atan2(point.y - clear.y, point.x - clear.x) };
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
