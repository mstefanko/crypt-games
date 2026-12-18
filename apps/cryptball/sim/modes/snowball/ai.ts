import { TIMBER_PASS_SITES } from "./maps/timber-pass";
import { YARD_MAP, type CompiledSnowballMap, type SnowballCover } from "./maps";
import { isHighlandMap } from "./maps/types";
import type { CommandFrame, Player, State } from "../../contract";
import { aimHeading, FIXED as F, length, normalized, RULES } from "../../rules";
import { clampSnowballPoint, snowballContains } from "./boundary";
import { coverTime, routeSnowball, snowballCanStandInMap, type Point } from "./geometry";
import { navigationSweepClear, openingApproachReach } from "./navigation-geometry";
import {
  SNOWBALL_CLOCK_TICKS, SNOWBALL_DIVE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT,
  SNOW_BODY_RADIUS, snowballDodgePhase,
} from "./spec";
import { snowballAttack, snowballThreat } from "./flight";
import { canSnowballDive, SNOWBALL_DIVE_DISTANCE, snowballModularBotSteering, snowballTraversalShortcut } from "./movement";
import { lastSeenSnowballOpponent, observeSnowballOpponents } from "./vision";

export function snowballHideGoal(prop: SnowballCover, target: Point, map = YARD_MAP) {
  const away = normalized(prop.x * F - target.x, prop.y * F - target.y);
  const rx = prop.width / 2 + 14;
  const ry = prop.depth / 2 + 14;
  const offset = 1 / Math.max(Math.abs(away.x) / rx, Math.abs(away.y) / ry);
  const at = (dx: number, dy: number) => clampSnowballPoint({
    x: Math.round((prop.x + dx) * F), y: Math.round((prop.y + dy) * F),
  }, SNOW_BODY_RADIUS + 2 * F, false, map);
  const ideal = Number.isFinite(offset) ? at(away.x * offset, away.y * offset) : at(-rx, 0);
  if (snowballCanStandInMap(ideal, map)) return ideal;
  const alternatives = [at(-rx, 0), at(rx, 0), at(0, -ry), at(0, ry)].filter(point => snowballCanStandInMap(point, map));
  return alternatives.sort((p, q) => length(p.x - ideal.x, p.y - ideal.y) -
    length(q.x - ideal.x, q.y - ideal.y))[0];
}

export type SnowballCommand = CommandFrame & { waypoint?: Point };

const RETREAT_RANGE = 32 * F;
const SEARCH_LEG_TICKS = 240;
const searchLandmarks = new WeakMap<CompiledSnowballMap, Point[]>();

// Use the public survivor order so even two remaining Royale seats from the
// same half of the starting roster patrol in opposite directions.
export function passRoyaleSlot(snow: NonNullable<State["snowball"]>, id: string) {
  const rank = snow.activeIds.filter(key => snow.athletes[key].health > 0).indexOf(id);
  return Math.floor(rank / 2) + (rank % 2) * 4;
}

// Measure each directed walk once. The lodge exit and switchbacks can make
// the actual route much longer than the distance between landmarks.
function passLegLength(map: CompiledSnowballMap, legLengths: Map<number, number>, from: number, to: number) {
  const sites = TIMBER_PASS_SITES;
  const key = from * sites.length + to;
  const cached = legLengths.get(key);
  if (cached !== undefined) return cached;
  let current = { x: sites[from].x * F, y: sites[from].y * F };
  const goal = { x: sites[to].x * F, y: sites[to].y * F };
  let distance = 0;
  for (let i = 0; i < 96 && (current.x !== goal.x || current.y !== goal.y); i++) {
    const next = routeSnowball(current, goal, map);
    if (next.x === current.x && next.y === current.y) break;
    distance += length(next.x - current.x, next.y - current.y);
    current = next;
  }
  distance += length(goal.x - current.x, goal.y - current.y);
  legLengths.set(key, distance);
  return distance;
}

// A time-based circuit keeps the search reproducible after a checkpoint.
// Opposing seats traverse it in reverse so they can meet between landmarks.
function passCircuit(map: CompiledSnowballMap, legLengths: Map<number, number>, slot: number) {
  const sites = TIMBER_PASS_SITES;
  const direction = slot < 4 ? 1 : -1;
  const offset = Math.floor(slot * sites.length / 8);
  const at = (step: number) => (offset + direction * step + sites.length) % sites.length;
  const stops: { until: number; goal: Point }[] = [];
  let period = 0;
  for (let step = 0; step < sites.length; step++) {
    const b = sites[at(step + 1)];
    const distance = passLegLength(map, legLengths, at(step), at(step + 1));
    // Leave time to rejoin the circuit after a chase and look around.
    const duration = Math.max(2 * RULES.hz, Math.ceil(distance * RULES.hz * 4 / (3 * RULES.runSpeed)) + 30);
    period += duration;
    stops.push({ until: period, goal: { x: b.x * F, y: b.y * F } });
  }
  return { stops, period };
}

const passPatrols = new WeakMap<CompiledSnowballMap, {
  legLengths: Map<number, number>;
  circuits: Map<number, ReturnType<typeof passCircuit>>;
}>();

function passSearchGoal(map: CompiledSnowballMap, tick: number, slot: number) {
  let patrol = passPatrols.get(map);
  if (!patrol) {
    patrol = { legLengths: new Map(), circuits: new Map() };
    passPatrols.set(map, patrol);
  }
  let route = patrol.circuits.get(slot);
  if (!route) {
    route = passCircuit(map, patrol.legLengths, slot);
    patrol.circuits.set(slot, route);
  }
  const elapsed = (tick + slot * 13) % route.period;
  return route.stops.find(stop => elapsed < stop.until)!.goal;
}

/** Search only public landmarks when last-seen memory expires. */
export function snowballSearchGoal(map: CompiledSnowballMap, tick: number, slot: number) {
  if (isHighlandMap(map.identity.id)) return passSearchGoal(map, tick, slot);
  let landmarks = searchLandmarks.get(map);
  if (!landmarks) {
    const approaches = map.openings.flatMap(({ center, depth, outward }) =>
      [-1, 1].map(side => ({
        x: Math.round(center.x + side * openingApproachReach(depth) * outward.x),
        y: Math.round(center.y + side * openingApproachReach(depth) * outward.y),
      })).filter(point => snowballCanStandInMap(point, map)));
    landmarks = [...(map.royale[8] ?? []), ...approaches];
    searchLandmarks.set(map, landmarks);
  }
  // Offset the legs so seats leave each landmark on different ticks.
  const leg = Math.floor((tick + slot * 29) / SEARCH_LEG_TICKS);
  return landmarks[(leg + slot * 3 + 1) % landmarks.length];
}

function modularRetreatWaypoint(p: Point, target: Point, distance: number, away: Point, map: CompiledSnowballMap) {
  // Aim just beyond packing range. If cover blocks the straight retreat,
  // either tangent can increase separation without stepping toward the target.
  const goalRange = RETREAT_RANGE + F;
  const straight = goalRange - distance;
  const sideways = Math.sqrt(goalRange ** 2 - distance ** 2);
  for (const offset of [
    { x: away.x * straight, y: away.y * straight },
    { x: -away.y * sideways, y: away.x * sideways },
    { x: away.y * sideways, y: -away.x * sideways },
  ]) {
    const goal = { x: p.x + Math.round(offset.x), y: p.y + Math.round(offset.y) };
    if (length(goal.x - target.x, goal.y - target.y) > RETREAT_RANGE &&
        snowballContains(goal, SNOW_BODY_RADIUS, false, map) && navigationSweepClear(p, goal, map.blockers))
      return goal;
  }
}

function evadeShot(s: State, p: Player, rank: number, map: CompiledSnowballMap): SnowballCommand | undefined {
  if (!canSnowballDive(p, s.tick) || s.snowball!.athletes[p.id].invulnerableUntil > s.tick)
    return;
  for (const shot of s.snowball!.shots) {
    if (shot.ownerId === p.id) continue;
    const signal = s.snowballConcealment
      ? shot.spawnTick
      : shot.sequence * 13 + Number(shot.ownerId.at(-1)) * 17;
    const chance = (signal + rank * 7) % 11;
    // D can react to an incoming flight, like the anonymous HUD warning.
    // The threat query uses its trajectory and cover without looking up the thrower.
    if (chance > 3 || s.tick - shot.spawnTick < 3 + rank % 4) continue;
    const threat = snowballThreat({
      ...shot, age: s.tick - 1 - shot.spawnTick, duration: shot.expiresTick - shot.spawnTick,
      launch: shot.launchX === undefined ? undefined : { x: shot.launchX, y: shot.launchY! },
    }, p, SNOWBALL_DIVE_TICKS - chance, SNOW_BODY_RADIUS, s.snowball!.athletes[p.id].ducking, map);
    if (!threat) continue;
    if (s.snowball!.athletes[p.id].ducking && threat.shelter) return { aim: p.heading, duckHeld: true };
    const side = normalized(-shot.vy, shot.vx);
    const preferred = chance % 2 ? 1 : -1;
    for (const sign of [preferred, -preferred]) {
      const moveX = side.x * sign, moveY = side.y * sign;
      const travel = {
        x: Math.round(moveX * SNOWBALL_DIVE_DISTANCE), y: Math.round(moveY * SNOWBALL_DIVE_DISTANCE),
      };
      if (snowballContains({ x: p.x + travel.x, y: p.y + travel.y }, SNOW_BODY_RADIUS, false, map) &&
        coverTime(p, travel, 0, SNOW_BODY_RADIUS, map) === Infinity) {
        return { aim: p.heading, moveX, moveY, slide: true };
      }
    }
  }
}

export function snowballBot(s: State, p: Player, map: CompiledSnowballMap): SnowballCommand {
  const snow = s.snowball!;
  const a = snow.athletes[p.id];
  const rank = snow.tieOrder.indexOf(p.id);
  const visible = s.snowballConcealment && observeSnowballOpponents(s, p,
    s.players.filter(q => q !== p && snow.athletes[q.id].health), map);
  if (a.phase === "throw" || snowballDodgePhase(p) || p.staggerTicks > 1) return {};
  const dodge = evadeShot(s, p, rank, map);
  if (dodge) return dodge;
  if (visible && !visible.length) {
    if (a.phase === "charge") return { cancel: true };
    if (a.phase === "gather") return {};
    if (a.primaryHeld) return { strikeReleased: true };
    if (a.phase === "empty") return { strikePressed: true };
    const goal = lastSeenSnowballOpponent(s, p, a.targetId) ?? snowballSearchGoal(
      map, s.tick, isHighlandMap(map.identity.id) ? passRoyaleSlot(snow, p.id) : snow.activeIds.indexOf(p.id),
    );
    return snowballModularBotSteering(p, goal, s.tick, map);
  }
  let target = (visible ?? s.players).find((q) => q.id === a.targetId && snow.athletes[q.id].health);
  if (!target || s.tick >= a.retargetTick || snow.athletes[target.id].invulnerableUntil > s.tick) {
    const candidates = visible ?? s.players.filter((q) => q !== p && snow.athletes[q.id].health);
    const cost = (q: Player) =>
      (snow.athletes[q.id].invulnerableUntil > s.tick ? 600 * F : 0) + length(q.x - p.x, q.y - p.y) +
      ((snow.tieOrder.indexOf(q.id) * (rank * 2 + 1) + rank * 3) % 9) * 14 * F;
    target = candidates.sort((q, r) => cost(q) - cost(r))[0];
    a.targetId = target?.id ?? null;
    a.retargetTick = s.tick + 95 + rank * 7;
  }
  if (!target) return {};
  if (a.phase === "gather") return {};
  if (a.phase !== "charge" && a.primaryHeld) return { strikeReleased: true };
  const delta = { x: target.x - p.x, y: target.y - p.y };
  const distance = length(delta.x, delta.y);
  const duckHeld = distance <= 110 * F && snow.athletes[target.id].ducking &&
    coverTime(p, delta, SNOWBALL_DUCK_HEIGHT, undefined, map) === Infinity;
  const posture = duckHeld ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
  const aim = aimHeading(delta.x, delta.y);
  const charge = 4 + (rank % 4) * 4;
  const projectedCharge = p.chargeTicks + Number(!a.ducking || !duckHeld);
  const open = snowballAttack(p, target, aim, Math.max(charge, projectedCharge),
    posture, snow.athletes[target.id].ducking, false, [], map);
  if (a.phase === "charge") {
    if (!open || distance > 225 * F) return { cancel: true };
    return projectedCharge >= charge
      ? { aim, duckHeld, strikeReleased: true }
      : { aim, strikeHeld: true };
  }
  const elapsed = SNOWBALL_CLOCK_TICKS - snow.clock;
  const duel = s.players.filter((player) => snow.athletes[player.id].health).length === 2;
  // Spread the opening volley and reposition while empty. In an eight-seat
  // yard immediate perfect returns let several bots eliminate a new player
  // before they can learn the gather gesture.
  if (elapsed < 100 + rank * 5 || (!duel && a.phase === "empty" && s.tick - a.actionStart < 28 + rank * 3)) {
    const nearest = map.cover.reduce<SnowballCover | undefined>((best, prop) =>
      !best || length(p.x - prop.x * F, p.y - prop.y * F) < length(p.x - best.x * F, p.y - best.y * F) ? prop : best,
    undefined);
    const goal = nearest && snowballHideGoal(nearest, target, map);
    if (!goal) return {};
    if (map.routing === "modular") {
      const steering = snowballModularBotSteering(p, goal, s.tick, map);
      if (steering.waypoint?.x === goal.x && steering.waypoint.y === goal.y &&
          length(goal.x - p.x, goal.y - p.y) <= RULES.runSpeed / RULES.hz) return {};
      return steering;
    }
    const waypoint = routeSnowball(p, goal, map);
    // Nearby targets can shift the shelter point each tick. Settle once close
    // enough to the destination, while still reaching any intervening corner.
    if (waypoint === goal && length(goal.x - p.x, goal.y - p.y) <= RULES.runSpeed / RULES.hz)
      return {};
    return snowballTraversalShortcut(p, goal, s.tick, map) ?? { waypoint };
  }
  if (a.phase === "empty") {
    if (distance > RETREAT_RANGE || !open || s.tick > a.actionStart + 60)
      return { strikePressed: true };
    const away = normalized(-delta.x, -delta.y);
    if (map.routing === "modular") {
      const waypoint = modularRetreatWaypoint(p, target, distance, away, map);
      return waypoint ? { waypoint } : { strikePressed: true };
    }
    return { moveX: away.x, moveY: away.y };
  }
  // Close the distance in the final duel so repeated long-range exchanges
  // cannot keep both players retreating to the same refuges.
  if (s.tick >= p.actionReady && open && distance < (duel ? 85 + rank * 4 : 132 + rank * 7) * F)
    return { aim, strikePressed: true, strikeHeld: true };
  if (map.routing === "modular") return snowballModularBotSteering(p, target, s.tick, map);
  return snowballTraversalShortcut(p, target, s.tick, map) ?? { waypoint: routeSnowball(p, target, map) };
}
