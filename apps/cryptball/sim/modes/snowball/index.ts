import { circleSweepCircle } from "@onepage/game-simulation/circle-geometry";
import { event } from "../../actions";
import type { CommandFrame, Player, State } from "../../contract";
import { aimHeading, FIXED as F, headingVector, length, normalized, RULES } from "../../rules";
import { resolveSnowballMap, type CompiledSnowballMap } from "./maps";
import { snowballBot, type SnowballCommand } from "./ai";
import { abandonSnowballCharge, isSnowballFakeCommand } from "./actions";
import { snowballBodyPosture, snowballBodyTime } from "./body-height";
import { rankSnowball } from "./results";
import { clampSnowballPoint, snowballBoundaryTime } from "./boundary";
import { coverContact, moveSnowballBody, snowballShelterContact, type Point } from "./geometry";
import {
  snowballContactHeight, snowballHeightAt, snowballLaunch, snowballMuzzleShare,
  snowballPointAt as pointAt, snowballStepBoundary, snowballStepCover,
} from "./flight";
import {
  SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS,
  SNOWBALL_CHARGE_TICKS, SNOWBALL_CLOCK_TICKS, SNOWBALL_COMBO_CAP, SNOWBALL_DEAD_ZONE, SNOWBALL_DUCK_HEIGHT,
  SNOWBALL_GATHER_TICKS, SNOWBALL_HEALTH, SNOWBALL_IMMUNITY_TICKS,
  SNOWBALL_RECOVERY_TICKS, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS,
  snowballDodgePhase, snowballFlightTicks,
} from "./spec";
import {
  advanceSnowballDive, canSnowballDive, snowballGroundSpeed, snowballUphillScale,
  moveSnowballTraversal, snowballComboHeight, snowballComboOpen, snowballMoveSpeed, snowballTraversal,
  startSnowballMove, startSnowballTraversal, stopSnowballMove, stopSnowballTraversal,
} from "./movement";
import type { SnowballAthlete, SnowballShot } from "./types";
import { clearSnowballSightings } from "./vision";

export type * from "./types";
export * from "./spec";

const distanceSquared = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

export function resetSnowball(s: State, seed = 0xc7ba11) {
  clearSnowballSightings(s);
  const activeIds = s.players.map((p) => p.id);
  let random = seed >>> 0;
  function shuffle<T>(items: T[]) {
    for (let i = items.length - 1; i > 0; i--) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const j = Math.floor(random / 4294967296 * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  const spawnMarks = resolveSnowballMap(s.snowballMap).royale[activeIds.length];
  if (!spawnMarks) throw Error("Unsupported Snowball roster for map");
  const marks = shuffle<Point>(spawnMarks.slice(2));
  const starts: Point[] = spawnMarks.slice(0, 2);
  while (starts.length < activeIds.length) {
    const separation = (p: Point) => Math.min(...starts.map((q) => distanceSquared(p, q)));
    marks.sort((a, b) => separation(b) - separation(a));
    starts.push(marks.shift()!);
  }
  shuffle(starts);
  const athletes = Object.fromEntries(s.players.map((p, i): [string, SnowballAthlete] => {
    p.x = starts[i].x;
    p.y = starts[i].y;
    p.heading = aimHeading(-p.x, -p.y);
    p.dashTicks = p.dashCooldown = p.slideTicks = p.slideRecovery = p.slideReady = p.slideHeading = 0;
    p.actionReady = 0;
    delete p.traverse;
    delete p.snowMove;
    delete p.motionOrigin;
    return [p.id, {
      health: SNOWBALL_HEALTH, hits: 0, phase: "ready", actionStart: s.tick,
      actionEnd: s.tick, heading: p.heading, ducking: false, primaryHeld: false,
      invulnerableUntil: 0, eliminatedTick: null, sequence: 0, charge: 0,
      targetId: null, retargetTick: 0, releaseHeight: SNOWBALL_STANDING_HEIGHT,
    }];
  }));
  s.remainingTicks = SNOWBALL_CLOCK_TICKS;
  s.snowball = {
    activeIds, tieOrder: shuffle([...activeIds]), athletes, shots: [], winnerId: null,
    placements: [], finishReason: null, tiebreakReason: null, clock: SNOWBALL_CLOCK_TICKS,
  };
}

export function advanceSnowball(s: State) {
  if (s.phase === "ready" && --s.phaseTicks <= 0) {
    s.phase = "play";
    event(s, "whistle");
  }
}

function phase(a: SnowballAthlete, next: SnowballAthlete["phase"], tick: number, duration = 0) {
  a.phase = next;
  a.actionStart = tick;
  a.actionEnd = tick + duration;
  if (next !== "throw") delete a.origin;
}

export function clearSnowballInput(s: State, p: Player) {
  const a = s.snowball!.athletes[p.id];
  if (a.phase === "gather") phase(a, "empty", s.tick);
  if (a.phase === "charge") phase(a, "ready", s.tick);
  a.primaryHeld = a.ducking = p.charging = false;
  p.chargeTicks = 0;
  delete p.chargeOrigin;
}

const clamp = (value: number, bound: number) => Math.min(bound, Math.max(-bound, value));

function move(s: State, p: Player, c: SnowballCommand, a: SnowballAthlete, bot: boolean, map: CompiledSnowballMap) {
  const x = c.waypoint ? c.waypoint.x - p.x : c.moveX ?? 0;
  const y = c.waypoint ? c.waypoint.y - p.y : c.moveY ?? 0;
  const moving = x * x + y * y > SNOWBALL_DEAD_ZONE ** 2;
  const n = moving ? normalized(x, y) : { x: 0, y: 0 };
  if (p.staggerTicks) p.staggerTicks--;
  p.immunityTicks = Math.max(0, a.invulnerableUntil - s.tick);
  if (c.cancel) clearSnowballInput(s, p);
  if (a.phase !== "throw" && !p.traverse && !p.staggerTicks) {
    if (c.aim !== undefined) p.heading = ((Math.round(c.aim) % 256) + 256) % 256;
    else if (moving && !p.slideTicks && a.phase !== "charge") p.heading = aimHeading(x, y);
  }
  if ((c.slide || c.skid || c.jump) && !c.cancel && a.phase !== "throw" && canSnowballDive(p, s.tick)) {
    p.motionOrigin = c.origin ? { ...c.origin } : undefined;
    const traversal = c.slide && snowballTraversal(p, x, y, map);
    if (traversal) {
      clearSnowballInput(s, p);
      a.charge = 0;
      startSnowballTraversal(p, s.tick, traversal);
    } else {
      if (a.phase === "gather") phase(a, "empty", s.tick);
      startSnowballMove(p, s.tick, moving ? aimHeading(x, y) : p.heading, c, moving);
      event(s, "slide", p, { origin: p.motionOrigin });
    }
  }
  if (p.traverse) {
    moveSnowballTraversal(p, 1, 1, map);
    return moving;
  }

  const ducking = !!c.duckHeld && !snowballDodgePhase(p) && !p.staggerTicks;
  // Even a one-tick crouch between snapshots ends the pump pose.
  if (ducking && !a.ducking && s.tick < p.actionReady) event(s, "snowball-fake-interrupt", p);
  a.ducking = ducking;
  if (a.phase === "gather" && (moving || a.ducking)) phase(a, "empty", s.tick);
  const direction = p.slideTicks ? headingVector(p.slideHeading) : null;
  const startingSprintCharge = !!c.sprintHeld && !c.cancel && a.phase === "ready" &&
    c.strikePressed && !a.primaryHeld && s.tick >= p.actionReady;
  const speed = direction ? snowballMoveSpeed(p) / 65536 : snowballGroundSpeed(p, {
    sprintHeld: !c.cancel && c.sprintHeld,
    bot, ducking, packing: a.phase === "gather",
    chargeTicks: a.phase === "charge" || startingSprintCharge ? p.chargeTicks : undefined,
    throwing: a.phase === "throw" || ((a.phase === "charge" || !!startingSprintCharge) && !!c.strikeReleased),
  }) * snowballUphillScale(p, n, map);
  p.vx = Math.round((direction?.x ?? n.x) * speed);
  p.vy = Math.round((direction?.y ?? n.y) * speed);
  const dx = Math.trunc((p.vx + p.rx) / RULES.hz);
  const dy = Math.trunc((p.vy + p.ry) / RULES.hz);
  p.rx += p.vx - dx * RULES.hz;
  p.ry += p.vy - dy * RULES.hz;
  // Land on short waypoints so the next route can continue around the corner.
  const motion = c.waypoint && !direction
    ? { x: clamp(dx, Math.abs(x)), y: clamp(dy, Math.abs(y)) }
    : { x: dx, y: dy };
  const oldX = p.x, oldY = p.y;
  Object.assign(p, moveSnowballBody(p, motion, map));
  p.distance += Math.floor(length(p.x - oldX, p.y - oldY));
  return moving;
}

function emitSplat(s: State, shot: SnowballShot, point: Point, coverId?: string, z = shot.z) {
  event(s, "snowball-splat", undefined, {
    ...point, z, ownerId: shot.ownerId, sequence: shot.sequence, ...(coverId ? { coverId } : {}),
  });
}

/** Contact uses pre-damage eligibility. Cover wins ties, followed by kickoff order. */
function resolveShots(s: State, start: Map<string, Point>, map: CompiledSnowballMap) {
  const snow = s.snowball!;
  const rank = (id: string) => snow.tieOrder.indexOf(id);
  const contacts: { shot: SnowballShot; target: Player; time: number }[] = [];
  snow.shots = snow.shots.filter((shot) => {
    const from = { x: shot.launchX ?? shot.x, y: shot.launchY ?? shot.y };
    const muzzle = { x: shot.x, y: shot.y };
    const endPoint = { x: shot.x + shot.vx, y: shot.y + shot.vy };
    const motion = { x: endPoint.x - from.x, y: endPoint.y - from.y };
    const firstStep = shot.launchX !== undefined;
    const muzzleFraction = firstStep ? snowballMuzzleShare(from, muzzle, endPoint) : 0;
    const age = s.tick - shot.spawnTick;
    const duration = shot.expiresTick - shot.spawnTick;
    const before = snowballHeightAt(shot.z, duration, age - 1);
    const after = snowballHeightAt(shot.z, duration, age);
    delete shot.launchX;
    delete shot.launchY;
    const cover = snowballStepCover(from, muzzle, endPoint, before, after, firstStep, map);
    const boundary = snowballStepBoundary(from, muzzle, endPoint, firstStep, 0, map);
    let stop = Math.min(cover?.time ?? Infinity, boundary);
    let coverId = cover?.time === stop ? cover.id : undefined;
    let shelterPoint: Point | undefined;
    let target: Player | undefined;
    const circle = shotCircle(from);
    for (const p of s.players) {
      const a = snow.athletes[p.id];
      if (!a.health || p.id === shot.ownerId)
        continue;
      const old = start.get(p.id)!;
      const relative = { x: motion.x - (p.x - old.x), y: motion.y - (p.y - old.y) };
      const body = { ...old, radius: SNOW_BODY_RADIUS };
      const entry = circleSweepCircle(circle, relative, body);
      if (entry === null || entry > stop || (entry === stop && !target)) continue;
      const posture = snowballBodyPosture(p, 0, a.ducking);
      // Shelter takes the horizontal entry, even if the shot clears the body.
      let shelter;
      if (posture.crouched && shot.z > SNOWBALL_DUCK_HEIGHT) {
        const point = pointAt(from, motion, entry);
        shelter = snowballShelterContact(point, { x: shot.vx, y: shot.vy },
          length(shot.vx, shot.vy) * Math.max(0, age - 1) + length(point.x - from.x, point.y - from.y), undefined, map);
      }
      const time = shelter ? entry : snowballBodyTime(
        entry, circle, relative, body, shot.z, before, after, muzzleFraction, posture, 0, 1,
      );
      if (time === null || time > stop ||
          (time === stop && (!target || (!shelter && rank(p.id) >= rank(target.id))))) continue;
      stop = time;
      target = shelter ? undefined : p;
      coverId = shelter?.id;
      shelterPoint = shelter?.point;
    }
    const point = pointAt(from, motion, Math.min(stop, 65536));
    // First-step timing follows the muzzle path. Keep the interpolated
    // contact on the snow even if the rounded straight sweep overshoots.
    const end = stop === boundary && stop !== Infinity ? clampSnowballPoint(point, 0, false, map) : point;
    shot.x = end.x;
    shot.y = end.y;
    if (target) contacts.push({ shot, target, time: stop });
    if (stop !== Infinity || s.tick >= shot.expiresTick) {
      const height = shelterPoint ? SNOWBALL_DUCK_HEIGHT :
        stop === Infinity ? 0 : snowballContactHeight(from, muzzle, endPoint, before, after, stop, firstStep);
      emitSplat(s, shot, shelterPoint ?? end, coverId, height);
      return false;
    }
    return true;
  });
  contacts.sort((a, b) => a.time - b.time ||
    rank(a.shot.ownerId) - rank(b.shot.ownerId) || a.shot.sequence - b.shot.sequence);
  const hit = new Set<string>();
  for (const { shot, target: p } of contacts) {
    const a = snow.athletes[p.id];
    if (hit.has(p.id) || s.tick < a.invulnerableUntil) continue;
    hit.add(p.id);
    const healthBefore = a.health--;
    snow.athletes[shot.ownerId].hits++;
    a.invulnerableUntil = s.tick + SNOWBALL_IMMUNITY_TICKS;
    p.immunityTicks = SNOWBALL_IMMUNITY_TICKS;
    p.staggerTicks = SNOWBALL_RECOVERY_TICKS;
    if (!p.traverse) stopSnowballMove(p, map);
    if (a.phase === "throw") phase(a, "empty", s.tick);
    if (a.phase === "gather") phase(a, "empty", s.tick);
    if (a.phase === "charge") phase(a, "ready", s.tick);
    p.charging = false;
    p.chargeTicks = 0;
    a.ducking = false;
    event(s, "snowball-hit", p, { ownerId: shot.ownerId, health: a.health, healthBefore, x: p.x, y: p.y });
    if (!a.health) {
      clearSnowballSightings(s, p.id);
      stopSnowballTraversal(p, map);
      phase(a, "empty", s.tick);
      a.eliminatedTick = s.tick;
      a.eliminatedBy = shot.ownerId;
      a.primaryHeld = false;
      event(s, "snowball-eliminated", p, { ownerId: shot.ownerId });
    }
  }
  return hit;
}

const shotCircle = (p: Point) => ({ x: p.x, y: p.y, radius: SNOW_SHOT_RADIUS });

function launch(s: State, p: Player, a: SnowballAthlete, map: CompiledSnowballMap) {
  const { muzzle, velocity } = snowballLaunch(a.heading, a.charge, RULES.hz);
  const z = a.releaseHeight;
  const shot: SnowballShot = {
    ownerId: p.id, sequence: ++a.sequence, spawnTick: s.tick,
    expiresTick: s.tick + snowballFlightTicks(z, a.charge),
    launchX: p.x, launchY: p.y, x: p.x + muzzle.x, y: p.y + muzzle.y, z,
    vx: velocity.x, vy: velocity.y,
  };
  event(s, "snowball-throw", p, { ...shot, heading: a.heading, origin: a.origin });
  const cover = coverContact(p, muzzle, z, SNOW_SHOT_RADIUS, z, map);
  const stop = Math.min(cover?.time ?? Infinity, snowballBoundaryTime(p, muzzle, 0, map));
  if (stop !== Infinity) {
    const bodyFirst = s.players.some(q => q !== p && s.snowball!.athletes[q.id].health &&
      (circleSweepCircle(shotCircle(p), muzzle, { ...q, radius: SNOW_BODY_RADIUS }) ?? Infinity) < stop);
    if (bodyFirst) {
      // Keep the launch-side pose until the moving-body sweep can resolve it.
      Object.assign(shot, clampSnowballPoint(pointAt(p, muzzle, Math.max(0, stop - 1)), 0, true, map));
      s.snowball!.shots.push(shot);
    } else {
      emitSplat(s, shot, clampSnowballPoint(pointAt(p, muzzle, stop), 0, false, map), cover?.time === stop ? cover.id : undefined);
    }
  } else {
    s.snowball!.shots.push(shot);
  }
  phase(a, "empty", s.tick);
}

function updateAction(
  s: State, p: Player, a: SnowballAthlete, c: CommandFrame, moving: boolean, hit: boolean, wasDucking: boolean,
  map: CompiledSnowballMap,
) {
  const fresh = !!c.strikePressed && !a.primaryHeld;
  if (c.strikeReleased || c.cancel) a.primaryHeld = false;
  else if (c.strikePressed || c.strikeHeld) a.primaryHeld = true;
  else a.primaryHeld = false;
  if (hit || !a.health) return;
  if (a.phase === "throw") {
    if (s.tick >= a.actionEnd) launch(s, p, a, map);
    return;
  }
  if (a.phase === "gather") {
    if (s.tick >= a.actionEnd) {
      phase(a, "ready", s.tick);
      event(s, "snowball-ready", p);
    }
    return;
  }
  const combo = snowballComboOpen(p);
  if (p.staggerTicks || (snowballDodgePhase(p) && !combo) || c.cancel) return;
  if (a.phase === "charge" && (c.strikePressed || (!c.strikeHeld && !c.strikeReleased))) {
    phase(a, "ready", s.tick);
    a.charge = 0;
    abandonSnowballCharge(p, s.tick);
    if (!combo && !wasDucking && !a.ducking && isSnowballFakeCommand(c))
      event(s, "snowball-fake", p, { heading: p.heading, origin: c.origin });
    return;
  }
  if (!combo && (fresh || c.pack) && a.phase === "empty" && !moving && !a.ducking) {
    phase(a, "gather", s.tick, SNOWBALL_GATHER_TICKS);
    p.vx = p.vy = p.rx = p.ry = 0;
    event(s, "snowball-gather", p, { origin: c.origin });
  } else if (fresh && a.phase === "ready" && s.tick >= p.actionReady) {
    phase(a, "charge", s.tick);
  }
  if (a.phase !== "charge") {
    p.charging = false;
    p.chargeTicks = 0;
    return;
  }
  const charging = p.charging;
  p.charging = true;
  // Preserve the release edge's charge sample for a standing charge that
  // switches to a low throw. Holding Duck pauses charge accumulation.
  p.chargeTicks = Math.min(combo ? SNOWBALL_COMBO_CAP : SNOWBALL_CHARGE_TICKS,
    p.chargeTicks + Number(charging && (!a.ducking || (!!c.strikeReleased && !wasDucking))));
  if (c.strikeReleased) {
    a.charge = p.chargeTicks;
    a.heading = p.heading;
    a.releaseHeight = combo ? snowballComboHeight(p) : a.ducking ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
    phase(a, "throw", s.tick, SNOWBALL_THROW_TICKS);
    a.origin = c.origin;
    p.charging = false;
    p.chargeTicks = 0;
    event(s, "snowball-windup", p, { heading: a.heading, origin: a.origin });
  }
}

function finish(s: State, map: CompiledSnowballMap) {
  const snow = s.snowball!;
  if (snow.clock > 0 && snow.activeIds.filter((id) => snow.athletes[id].health).length > 1)
    return false;
  Object.assign(snow, rankSnowball(snow));
  for (const p of s.players) {
    stopSnowballMove(p, map);
    clearSnowballInput(s, p);
    const a = snow.athletes[p.id];
    if (a.phase === "throw") phase(a, "empty", s.tick);
  }
  snow.shots = [];
  clearSnowballSightings(s);
  s.phase = "results";
  s.phaseTicks = 0;
  event(s, "match-end", s.players.find((p) => p.id === snow.winnerId), {
    winnerId: snow.winnerId, finishReason: snow.finishReason, tiebreakReason: snow.tiebreakReason,
  });
  return true;
}

export function stepSnowball(s: State, humans: Map<string, CommandFrame>) {
  const snow = s.snowball!;
  const map = resolveSnowballMap(s.snowballMap);
  const active = s.players.filter((p) => snow.athletes[p.id].health);
  const start = new Map(active.map((p) => [p.id, { x: p.x, y: p.y }]));
  const frames = active.map((p) => ({
    p, c: humans.get(p.id) ?? snowballBot(s, p, map), wasDucking: snow.athletes[p.id].ducking,
  }));
  const moved = frames.map(({ p, c }) => move(s, p, c, snow.athletes[p.id], !humans.has(p.id), map));
  const hit = resolveShots(s, start, map);
  s.remainingTicks = --snow.clock;
  if (finish(s, map)) return;
  for (const [i, { p, c, wasDucking }] of frames.entries()) {
    if (snow.athletes[p.id].health) {
      const a = snow.athletes[p.id];
      updateAction(s, p, a, c, moved[i], hit.has(p.id), wasDucking, map);
      if (advanceSnowballDive(p)) event(s, "slide-recover", p);
      if (a.phase === "charge" && p.slideTicks && !snowballComboOpen(p)) {
        phase(a, "ready", s.tick);
        a.charge = 0;
        p.charging = false;
        p.chargeTicks = 0;
        delete p.chargeOrigin;
      }
    }
  }
}
