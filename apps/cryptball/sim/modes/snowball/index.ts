import { circleSweepCircle } from "@onepage/game-simulation/circle-geometry";
import { event } from "../../actions";
import type { CommandFrame, Player, State } from "../../contract";
import { aimHeading, FIXED as F, headingVector, length, normalized, RULES } from "../../rules";
import { snowballBot, type SnowballCommand } from "./ai";
import { rankSnowball } from "./results";
import { coverContact, movePastCover, type Point } from "./geometry";
import {
  SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, SNOW_SHOT_RADIUS, SNOW_SPAWNS,
  SNOWBALL_CLOCK_TICKS, SNOWBALL_DEAD_ZONE, SNOWBALL_DODGE_RECOVERY_TICKS, SNOWBALL_DUCK_HEIGHT,
  SNOWBALL_GATHER_TICKS, SNOWBALL_HEALTH, SNOWBALL_IMMUNITY_TICKS,
  SNOWBALL_RECOVERY_TICKS, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS, snowballDodgePhase, snowballFlightTicks,
} from "./spec";
import type { SnowballAthlete, SnowballShot } from "./types";

export type * from "./types";
export * from "./spec";

const distanceSquared = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

export function resetSnowball(s: State, seed = 0xc7ba11) {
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

  const marks = shuffle(SNOW_SPAWNS.slice(2));
  const starts: Point[] = SNOW_SPAWNS.slice(0, 2);
  while (starts.length < activeIds.length) {
    const separation = (p: Point) => Math.min(...starts.map((q) => distanceSquared(p, q)));
    marks.sort((a, b) => separation(b) - separation(a));
    starts.push(marks.shift()!);
  }
  shuffle(starts);
  const athletes = Object.fromEntries(s.players.map((p, i): [string, SnowballAthlete] => {
    p.x = starts[i].x * F;
    p.y = starts[i].y * F;
    p.heading = aimHeading(-p.x, -p.y);
    p.dashTicks = p.dashCooldown = p.slideRecovery = 0;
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
}

const clamp = (value: number, bound: number) => Math.min(bound, Math.max(-bound, value));

function move(s: State, p: Player, c: SnowballCommand, a: SnowballAthlete) {
  const x = c.waypoint ? c.waypoint.x - p.x : c.moveX ?? 0;
  const y = c.waypoint ? c.waypoint.y - p.y : c.moveY ?? 0;
  const moving = x * x + y * y > SNOWBALL_DEAD_ZONE ** 2;
  const n = moving ? normalized(x, y) : { x: 0, y: 0 };
  if (snowballDodgePhase(p) === "recover") p.slideRecovery--;
  if (p.dashCooldown) p.dashCooldown--;
  if (p.staggerTicks) p.staggerTicks--;
  p.immunityTicks = Math.max(0, a.invulnerableUntil - s.tick);
  if (c.cancel) clearSnowballInput(s, p);
  if (a.phase !== "throw" && !p.dashTicks && !p.staggerTicks) {
    if (c.aim !== undefined) p.heading = ((Math.round(c.aim) % 256) + 256) % 256;
    else if (moving && a.phase !== "charge") p.heading = aimHeading(x, y);
  }
  if (c.dash && !c.cancel && !p.dashCooldown && !p.staggerTicks && a.phase !== "throw") {
    clearSnowballInput(s, p);
    p.dashTicks = RULES.dashTicks;
    p.dashCooldown = RULES.dashReuse;
    p.dashHeading = moving ? aimHeading(x, y) : p.heading;
    event(s, "dash", p, { origin: c.origin });
  }

  a.ducking = !!c.duckHeld && !p.dashTicks && !p.slideRecovery && !p.staggerTicks;
  if (a.phase === "gather" && (moving || a.ducking)) phase(a, "empty", s.tick);
  const direction = p.dashTicks ? headingVector(p.dashHeading) : null;
  const scale = p.staggerTicks || a.phase === "gather" ? 0 : p.slideRecovery || a.ducking ? 0.48 :
    a.phase === "charge" || a.phase === "throw" ? 0.65 : 1;
  p.vx = Math.round(direction ? direction.x * RULES.dashSpeed / 65536 : n.x * RULES.runSpeed * scale);
  p.vy = Math.round(direction ? direction.y * RULES.dashSpeed / 65536 : n.y * RULES.runSpeed * scale);
  const dx = Math.trunc((p.vx + p.rx) / RULES.hz);
  const dy = Math.trunc((p.vy + p.ry) / RULES.hz);
  p.rx += p.vx - dx * RULES.hz;
  p.ry += p.vy - dy * RULES.hz;
  // Land on short waypoints so the next route can continue around the corner.
  const motion = c.waypoint && !direction
    ? { x: clamp(dx, Math.abs(x)), y: clamp(dy, Math.abs(y)) }
    : { x: dx, y: dy };
  const next = movePastCover({ x: p.x, y: p.y }, motion);
  const oldX = p.x, oldY = p.y;
  p.x = clamp(next.x, SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS);
  p.y = clamp(next.y, SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS);
  p.distance += Math.floor(length(p.x - oldX, p.y - oldY));
  if (p.dashTicks && --p.dashTicks === 0) p.slideRecovery = SNOWBALL_DODGE_RECOVERY_TICKS;
  return moving;
}

function emitSplat(s: State, shot: SnowballShot, point: Point, coverId?: string, z = shot.z) {
  event(s, "snowball-splat", undefined, {
    ...point, z, ownerId: shot.ownerId, sequence: shot.sequence, ...(coverId ? { coverId } : {}),
  });
}

function pointAt(start: Point, motion: Point, time: number): Point {
  return {
    x: start.x + Math.trunc(motion.x * time / 65536),
    y: start.y + Math.trunc(motion.y * time / 65536),
  };
}

function boundaryTime(start: Point, motion: Point) {
  let first = Infinity;
  for (const [axis, limit] of [["x", SNOW_HALF_LENGTH * F], ["y", SNOW_HALF_WIDTH * F]] as const) {
    if (Math.abs(start[axis] + motion[axis]) >= limit && motion[axis])
      first = Math.min(first, Math.floor((Math.sign(motion[axis]) * limit - start[axis]) * 65536 / motion[axis]));
  }
  return first;
}

/** Contact uses pre-damage eligibility. Cover wins ties, followed by kickoff order. */
function resolveShots(s: State, start: Map<string, Point>) {
  const snow = s.snowball!;
  const rank = (id: string) => snow.tieOrder.indexOf(id);
  const contacts: { shot: SnowballShot; target: Player; time: number }[] = [];
  snow.shots = snow.shots.filter((shot) => {
    const from = { x: shot.launchX ?? shot.x, y: shot.launchY ?? shot.y };
    const motion = { x: shot.x + shot.vx - from.x, y: shot.y + shot.vy - from.y };
    delete shot.launchX;
    delete shot.launchY;
    const cover = coverContact(from, motion, shot.z);
    const boundary = boundaryTime(from, motion);
    let stop = Math.min(cover?.time ?? Infinity, boundary);
    let coverId = cover?.time === stop ? cover.id : undefined;
    let shelterPoint: Point | undefined;
    let target: Player | undefined;
    for (const p of s.players) {
      const a = snow.athletes[p.id];
      if (!a.health || p.id === shot.ownerId)
        continue;
      if (shot.z > SNOWBALL_DUCK_HEIGHT && snowballDodgePhase(p) === "clearance") continue;
      const old = start.get(p.id)!;
      const relative = { x: motion.x - (p.x - old.x), y: motion.y - (p.y - old.y) };
      const time = circleSweepCircle(shotCircle(from), relative, { ...old, radius: SNOW_BODY_RADIUS });
      if (time !== null && (time < stop || (time === stop && target && rank(p.id) < rank(target.id)))) {
        stop = time;
        target = p;
        coverId = undefined;
        shelterPoint = undefined;
        // High throws can reach a crouching athlete in open snow. A low wall
        // intercepts the downward part of a throw directed into its shelter.
        if (a.ducking && shot.z > SNOWBALL_DUCK_HEIGHT) {
          const contact = pointAt(from, motion, time);
          const speed = length(shot.vx, shot.vy);
          const traveled = speed * Math.max(0, s.tick - shot.spawnTick - 1) +
            length(contact.x - from.x, contact.y - from.y);
          const reach = Math.min(traveled, 22 * F);
          const behind = { x: Math.round(-shot.vx * reach / speed), y: Math.round(-shot.vy * reach / speed) };
          const shelter = coverContact(contact, behind, SNOWBALL_DUCK_HEIGHT);
          if (shelter) {
            target = undefined;
            coverId = shelter.id;
            shelterPoint = pointAt(contact, behind, shelter.time);
          }
        }
      }
    }
    const end = pointAt(from, motion, Math.min(stop, 65536));
    shot.x = end.x;
    shot.y = end.y;
    if (target) contacts.push({ shot, target, time: stop });
    if (stop !== Infinity || s.tick >= shot.expiresTick) {
      emitSplat(s, shot, shelterPoint ?? end, coverId, shelterPoint ? SNOWBALL_DUCK_HEIGHT : shot.z);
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
    p.vx = p.vy = p.dashTicks = p.slideRecovery = 0;
    if (a.phase === "throw") phase(a, "empty", s.tick);
    if (a.phase === "gather") phase(a, "empty", s.tick);
    if (a.phase === "charge") phase(a, "ready", s.tick);
    p.charging = false;
    p.chargeTicks = 0;
    a.ducking = false;
    event(s, "snowball-hit", p, { ownerId: shot.ownerId, health: a.health, healthBefore, x: p.x, y: p.y });
    if (!a.health) {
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

function launch(s: State, p: Player, a: SnowballAthlete) {
  const direction = headingVector(a.heading);
  const speed = (210 + Math.round(140 * a.charge / 30)) * F / RULES.hz;
  const z = a.releaseHeight;
  const muzzle = {
    x: Math.round(direction.x * 11 * F / 65536),
    y: Math.round(direction.y * 11 * F / 65536),
  };
  const shot: SnowballShot = {
    ownerId: p.id, sequence: ++a.sequence, spawnTick: s.tick,
    expiresTick: s.tick + snowballFlightTicks(z), launchX: p.x, launchY: p.y, x: p.x + muzzle.x, y: p.y + muzzle.y, z,
    vx: Math.round(direction.x * speed / 65536), vy: Math.round(direction.y * speed / 65536),
  };
  event(s, "snowball-throw", p, { ...shot, heading: a.heading, origin: a.origin });
  const cover = coverContact(p, muzzle, z);
  const stop = Math.min(cover?.time ?? Infinity, boundaryTime(p, muzzle));
  if (stop !== Infinity) {
    emitSplat(s, shot, pointAt(p, muzzle, stop), cover?.time === stop ? cover.id : undefined);
  } else {
    s.snowball!.shots.push(shot);
  }
  phase(a, "empty", s.tick);
}

function updateAction(s: State, p: Player, a: SnowballAthlete, c: CommandFrame, moving: boolean, hit: boolean) {
  const fresh = !!c.strikePressed && !a.primaryHeld;
  if (c.strikeReleased || c.cancel) a.primaryHeld = false;
  else if (c.strikePressed || c.strikeHeld) a.primaryHeld = true;
  else a.primaryHeld = false;
  if (hit || !a.health) return;
  if (a.phase === "throw") {
    if (s.tick >= a.actionEnd) launch(s, p, a);
    return;
  }
  if (a.phase === "gather") {
    if (s.tick >= a.actionEnd) {
      phase(a, "ready", s.tick);
      event(s, "snowball-ready", p);
    }
    return;
  }
  if (p.staggerTicks || snowballDodgePhase(p) || c.cancel) return;
  if ((fresh || c.pack) && a.phase === "empty" && !moving && !a.ducking) {
    phase(a, "gather", s.tick, SNOWBALL_GATHER_TICKS);
    p.vx = p.vy = p.rx = p.ry = 0;
    event(s, "snowball-gather", p, { origin: c.origin });
  } else if (fresh && a.phase === "ready") {
    phase(a, "charge", s.tick);
  }
  if (a.phase !== "charge") {
    p.charging = false;
    p.chargeTicks = 0;
    return;
  }
  p.charging = true;
  p.chargeTicks = Math.min(30, s.tick - a.actionStart);
  if (c.strikeReleased) {
    a.charge = p.chargeTicks;
    a.heading = p.heading;
    a.releaseHeight = a.ducking ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
    phase(a, "throw", s.tick, SNOWBALL_THROW_TICKS);
    a.origin = c.origin;
    p.charging = false;
    p.chargeTicks = 0;
    event(s, "snowball-windup", p, { heading: a.heading, origin: a.origin });
  }
}

function finish(s: State) {
  const snow = s.snowball!;
  if (snow.clock > 0 && snow.activeIds.filter((id) => snow.athletes[id].health).length > 1)
    return false;
  Object.assign(snow, rankSnowball(snow));
  for (const p of s.players) {
    p.vx = p.vy = p.dashTicks = p.slideRecovery = 0;
    clearSnowballInput(s, p);
    const a = snow.athletes[p.id];
    if (a.phase === "throw") phase(a, "empty", s.tick);
  }
  snow.shots = [];
  s.phase = "results";
  s.phaseTicks = 0;
  event(s, "match-end", s.players.find((p) => p.id === snow.winnerId), {
    winnerId: snow.winnerId, finishReason: snow.finishReason, tiebreakReason: snow.tiebreakReason,
  });
  return true;
}

export function stepSnowball(s: State, humans: Map<string, CommandFrame>) {
  const snow = s.snowball!;
  const active = s.players.filter((p) => snow.athletes[p.id].health);
  const start = new Map(active.map((p) => [p.id, { x: p.x, y: p.y }]));
  const frames = active.map((p) => ({ p, c: humans.get(p.id) ?? snowballBot(s, p) }));
  const moved = frames.map(({ p, c }) => move(s, p, c, snow.athletes[p.id]));
  const hit = resolveShots(s, start);
  s.remainingTicks = --snow.clock;
  if (finish(s)) return;
  for (const [i, { p, c }] of frames.entries()) {
    if (snow.athletes[p.id].health)
      updateAction(s, p, snow.athletes[p.id], c, moved[i], hit.has(p.id));
  }
}
