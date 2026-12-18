import { YARD_MAP, type CompiledSnowballMap, type SnowballBlocker } from "./maps";
import type { CommandFrame, Player } from "../../contract";
import { FIXED as F, headingVector, RULES } from "../../rules";
import { clampSnowballPoint } from "./boundary";
import { coverTime, type Point } from "./geometry";
import { isHighlandMap } from "./maps/types";
import { routeSnowballModular } from "./navigation";
import { TRAVERSAL_EXIT, TRAVERSAL_RECOVERY_TICKS, traversalPath } from "./navigation-geometry";
import { timberGround } from "./terrain";
import {
  SNOW_BODY_RADIUS, SNOWBALL_APEX_HEIGHT, SNOWBALL_COMBO_CAP, SNOWBALL_DEAD_ZONE,
  SNOWBALL_DIVE_RECOVERY_TICKS, SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_DIVE_TICKS,
  SNOWBALL_DUCK_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS,
} from "./spec";

export const SNOWBALL_SPRINT_SPEED = 120 * F;
const CROUCH_SCALE = 0.48;
const CHARGE_SCALE = 0.65;

type GroundPace = {
  sprintHeld?: boolean;
  bot: boolean;
  ducking?: boolean;
  packing: boolean;
  chargeTicks?: number;
  throwing: boolean;
};

export function snowballGroundSpeed(p: Player, pace: GroundPace) {
  if (p.staggerTicks || pace.packing) return 0;
  const target = pace.sprintHeld ? SNOWBALL_SPRINT_SPEED : RULES.runSpeed;
  if (p.slideRecovery) {
    if (pace.bot) return RULES.runSpeed * 0.4;
    const dive = !p.snowMove;
    const landing = (dive ? 25 : p.snowMove === "slide" ? 60 : 80) * F;
    const elapsed = snowballMoveRecovery(p) - p.slideRecovery + 1;
    const progress = Math.min(1, elapsed / (dive ? 9 : 6));
    // Give the belly landing a little more weight so repeated dives cover
    // less ground than staying in a sprint.
    const blend = dive ? (progress + progress * progress) / 2 : progress;
    return Math.round(landing + (target - landing) * blend);
  }
  if (pace.ducking) return RULES.runSpeed * CROUCH_SCALE;
  const chargedSpeed = RULES.runSpeed * CHARGE_SCALE;
  if (pace.throwing) return chargedSpeed;
  if (pace.chargeTicks !== undefined) {
    // Charge ticks count upright aim. Use them to shed the remaining jog pace
    // when entering a sprint throw, without recording a second charge timer.
    if (pace.sprintHeld && pace.chargeTicks < 6)
      return Math.round(chargedSpeed + (RULES.runSpeed - chargedSpeed) * (6 - pace.chargeTicks) / 6);
    return chargedSpeed;
  }
  return target;
}

/** Sample the grade one world unit ahead in the runner's direction. */
export function snowballUphillScale(p: Point, direction: Point, map: CompiledSnowballMap) {
  if (!isHighlandMap(map.identity.id)) return 1;
  const x = p.x / F, y = p.y / F;
  const rise = timberGround(x + direction.x, y + direction.y) - timberGround(x, y);
  return 1 - Math.min(0.18, Math.max(0, rise) * 0.6);
}

type Traversal = NonNullable<Player["traverse"]>;
type TraversalPath = NonNullable<ReturnType<typeof traversalPath>>;
function traversalBlocker(id: string, map: CompiledSnowballMap) {
  const prop = map.vaults.find(prop => prop.id === id);
  if (!prop) throw Error("Unknown Snowball traversal");
  return prop;
}

export function snowballTraversalTicks(id: Traversal["id"], map = YARD_MAP) {
  return traversalBlocker(id, map).vault!.ticks;
}

/** Static approach test. The caller owns command edges and live action eligibility. */
export function snowballTraversal(p: Pick<Player, "x" | "y">, moveX: number, moveY: number, map = YARD_MAP) {
  if (!Number.isFinite(moveX) || !Number.isFinite(moveY) ||
    moveX ** 2 + moveY ** 2 <= SNOWBALL_DEAD_ZONE ** 2 || moveX ** 2 * 3 > moveY ** 2) return null;
  for (const prop of map.vaults) {
    const path = traversalPath(p.x, p.y, prop, map);
    if (path && Math.sign(path.endY - path.startY) === Math.sign(moveY)) return path;
  }
  return null;
}

/** Use an aligned crossing only if the landing opens a direct route to the goal.
 * Steering toward a distant bank sent the same Teams starter over the mound every round. */
export function snowballTraversalShortcut(p: Player, goal: Point, tick: number, map = YARD_MAP) {
  if (!canSnowballDive(p, tick)) return null;
  const moveY = Math.sign(goal.y - p.y);
  if (!moveY || Math.abs(goal.x - p.x) > Math.abs(goal.y - p.y) * 0.75) return null;
  const path = snowballTraversal(p, 0, moveY, map);
  // Ignore a moving target skimming the landing. Commit when it has cleared
  // the exit so that small changes of aim do not send bots straight back.
  if (!path || (goal.y - path.endY) * moveY < 3 * F) return null;
  const exit = { x: p.x, y: path.endY };
  const onward = { x: goal.x - exit.x, y: goal.y - exit.y };
  return coverTime(exit, onward, 0, SNOW_BODY_RADIUS, map) === Infinity ? { moveX: 0, moveY, slide: true } : null;
}

/** Walk or issue a live traversal command for the next modular route edge. */
export function snowballModularBotSteering(p: Player, goal: Point, tick: number, map: CompiledSnowballMap) {
  const destination = clampSnowballPoint(goal, SNOW_BODY_RADIUS, false, map);
  const plan = routeSnowballModular(p, destination, map, canSnowballDive(p, tick));
  if (plan.vault && snowballTraversal(p, 0, plan.vault.moveY, map)?.id === plan.vault.id)
    return { moveX: 0, moveY: plan.vault.moveY, slide: true };
  return { waypoint: plan.waypoint };
}

function traversalEnd(traverse: Traversal, prop: SnowballBlocker) {
  const { y, height } = prop.rect;
  return traverse.startY < y ? y + height + TRAVERSAL_EXIT : y - TRAVERSAL_EXIT;
}

export function startSnowballTraversal(p: Player, tick: number, path: TraversalPath) {
  p.traverse = { id: path.id, startY: path.startY };
  p.slideTicks = path.ticks;
  p.slideHeading = p.heading = path.endY > path.startY ? 64 : 192;
  p.slideReady = tick + SNOWBALL_DIVE_REUSE_TICKS;
  p.rx = p.ry = 0;
}

function traverseY(startY: number, endY: number, elapsed: number, duration: number) {
  return startY + Math.trunc((endY - startY) * elapsed / duration);
}

export function moveSnowballTraversal(p: Player, substep = 1, substeps = 1, map = YARD_MAP) {
  const traverse = p.traverse!;
  const prop = traversalBlocker(traverse.id, map);
  const endY = traversalEnd(traverse, prop);
  const duration = prop.vault!.ticks;
  const elapsed = duration - p.slideTicks;
  const previousY = p.y;
  p.y = p.slideTicks ? traverseY(traverse.startY, endY, elapsed * substeps + substep, duration * substeps) : endY;
  p.vx = 0;
  p.vy = p.slideTicks ?
    (traverseY(traverse.startY, endY, elapsed + 1, duration) -
      traverseY(traverse.startY, endY, elapsed, duration)) * RULES.hz : 0;
  p.distance += Math.abs(p.y - previousY);
}

export function stopSnowballTraversal(p: Player, map = YARD_MAP) {
  if (!p.traverse) return;
  p.y = traversalEnd(p.traverse, traversalBlocker(p.traverse.id, map));
  p.vx = p.vy = p.slideTicks = p.slideRecovery = 0;
  delete p.traverse;
}

export function validSnowballTraversal(p: Player, map = YARD_MAP) {
  const record = p.traverse;
  if (record === undefined) return true;
  if (!record || typeof record !== "object" || !Number.isSafeInteger(record.startY) ||
    Object.keys(record).length !== 2 || (!p.slideTicks && !p.slideRecovery) ||
    p.rx || p.ry || p.vx || p.slideBallHit || p.charging || p.chargeTicks || p.chargeOrigin !== undefined ||
    p.action !== null || p.buffer !== null) return false;
  const prop = map.vaults.find(({ id }) => id === record.id);
  const path = prop && traversalPath(p.x, record.startY, prop, map);
  if (!path || p.heading !== p.slideHeading || p.slideHeading !== (path.endY > path.startY ? 64 : 192)) return false;
  const elapsed = path.ticks - p.slideTicks;
  const expectedY = traverseY(path.startY, path.endY, elapsed, path.ticks);
  const previousY = traverseY(path.startY, path.endY, elapsed - 1, path.ticks);
  const travelVelocity = (expectedY - previousY) * RULES.hz;
  return p.y === expectedY && p.vy === (p.slideTicks ? travelVelocity : 0);
}

export function canSnowballDive(p: Player, tick: number) {
  return !p.slideTicks && !p.slideRecovery && !p.staggerTicks && tick >= p.slideReady;
}

export function snowballMoveDuration(p: Pick<Player, "traverse" | "snowMove">, map = YARD_MAP) {
  return p.traverse ? snowballTraversalTicks(p.traverse.id, map) : p.snowMove ? 24 : SNOWBALL_DIVE_TICKS;
}

export function snowballMoveRecovery(p: Pick<Player, "traverse" | "snowMove">) {
  return p.traverse ? TRAVERSAL_RECOVERY_TICKS :
    p.snowMove === "slide" ? 9 : p.snowMove ? 10 : SNOWBALL_DIVE_RECOVERY_TICKS;
}

export function snowballComboOpen(p: Pick<Player, "traverse" | "slideTicks">) {
  return !p.traverse && p.slideTicks > SNOWBALL_THROW_TICKS;
}

export function snowballComboHeight(p: Pick<Player, "snowMove" | "traverse" | "slideTicks">) {
  if (p.snowMove !== "jump" && p.snowMove !== "hop") return SNOWBALL_DUCK_HEIGHT;
  const launch = snowballMoveDuration(p) - p.slideTicks + 1 + SNOWBALL_THROW_TICKS;
  return launch >= 10 && launch <= 15 ? SNOWBALL_APEX_HEIGHT : SNOWBALL_JUMP_HEIGHT;
}

export function startSnowballMove(p: Player, tick: number, heading: number, c: CommandFrame, moving: boolean) {
  if (!c.slide) p.snowMove = c.skid ? "slide" : moving ? "jump" : "hop";
  p.slideTicks = snowballMoveDuration(p);
  p.slideHeading = heading;
  p.slideReady = tick + SNOWBALL_DIVE_REUSE_TICKS;
  if (p.snowMove === "hop") p.rx = p.ry = 0;
}

function snowballDiveSpeed(p: Pick<Player, "slideTicks">) {
  const remaining = (p.slideTicks - 1) / (SNOWBALL_DIVE_TICKS - 1);
  // Brake sharply from takeoff to the belly landing.
  return Math.round(F * (25 + 345 * remaining * remaining));
}

export function snowballMoveSpeed(p: Pick<Player, "snowMove" | "slideTicks" | "traverse">) {
  if (!p.slideTicks || p.traverse || p.snowMove === "hop") return 0;
  if (p.snowMove === "jump") return 80 * F;
  if (p.snowMove === "slide")
    return Math.round(F * (60 + 105 * (p.slideTicks - 1) / (snowballMoveDuration(p) - 1)));
  return snowballDiveSpeed(p);
}

export const SNOWBALL_DIVE_DISTANCE = Array.from({ length: SNOWBALL_DIVE_TICKS }, (_, i) =>
  snowballDiveSpeed({ slideTicks: i + 1 }),
).reduce((total, speed) => total + speed, 0) / RULES.hz;

export function advanceSnowballDive(p: Player) {
  if (!p.slideTicks) {
    if (p.slideRecovery && !--p.slideRecovery) {
      delete p.traverse;
      delete p.snowMove;
    }
    return false;
  }
  if (--p.slideTicks) return false;
  p.slideRecovery = snowballMoveRecovery(p);
  if (!p.traverse) return true;
  p.vy = 0;
  return false;
}

/** Checkpoint counters are sampled after the current movement tick. */
export function validSnowballDiveTiming(p: Player, tick: number, map = YARD_MAP) {
  if (p.snowMove !== undefined && (!["slide", "jump", "hop"].includes(p.snowMove) ||
    p.traverse || (!p.slideTicks && !p.slideRecovery))) return false;
  if (p.snowMove && p.slideTicks) {
    const speed = snowballMoveSpeed({ ...p, slideTicks: p.slideTicks + 1 });
    const direction = headingVector(p.slideHeading);
    if (p.vx !== Math.round(direction.x * speed / 65536) ||
      p.vy !== Math.round(direction.y * speed / 65536) ||
      (p.snowMove === "hop" && (p.rx || p.ry))) return false;
  }
  if (p.slideReady === 0) return p.slideTicks === 0 && p.slideRecovery === 0;
  const start = p.slideReady - SNOWBALL_DIVE_REUSE_TICKS;
  if (start < 1 || start > tick) return false;
  const spent = tick - start + 1;
  const duration = snowballMoveDuration(p, map);
  const recovery = snowballMoveRecovery(p);
  if (p.slideTicks) return p.slideRecovery === 0 && p.slideTicks === duration - spent;
  if (p.slideRecovery) return spent >= duration &&
    p.slideRecovery === duration + recovery - spent;
  return true; // A hit or the end of a round can interrupt travel or recovery.
}

/** A pending tell is recorded after movement advances its counters. */
export function validSnowballComboTell(p: Player, elapsed: number, height: number | undefined, charge: number) {
  if (!Number.isInteger(elapsed) || elapsed < 0 || elapsed >= SNOWBALL_THROW_TICKS || !p.slideTicks) return false;
  const release = { ...p, slideTicks: p.slideTicks + elapsed + 1 };
  return release.slideTicks <= snowballMoveDuration(p) &&
    snowballComboOpen(release) && height === snowballComboHeight(release) && charge <= SNOWBALL_COMBO_CAP;
}

export function validSnowballLaunch(p: Player, height: number, charge: number) {
  if (!p.slideTicks && !p.slideRecovery)
    return height === SNOWBALL_DUCK_HEIGHT || height === SNOWBALL_STANDING_HEIGHT;
  if (p.traverse || (!p.slideTicks && p.slideRecovery !== snowballMoveRecovery(p))) return false;
  const release = { ...p, slideTicks: p.slideTicks + SNOWBALL_THROW_TICKS + 1 };
  return release.slideTicks <= snowballMoveDuration(p) &&
    height === snowballComboHeight(release) && charge <= SNOWBALL_COMBO_CAP;
}

export function stopSnowballMove(p: Player, map = YARD_MAP) {
  stopSnowballTraversal(p, map);
  p.vx = p.vy = p.slideTicks = p.slideRecovery = 0;
  delete p.snowMove;
}
