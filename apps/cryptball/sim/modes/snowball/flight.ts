import { CIRCLE_LIMITS, circleSweepCircle } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F, headingVector, length, RULES } from "../../rules";
import { snowballBodyPosture, snowballBodyTime, type SnowballDefense } from "./body-height";
import { snowballBoundaryTime } from "./boundary";
import { coverContact, snowballShelterContact, type Point } from "./geometry";
import {
  SNOWBALL_CHARGE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, snowballFlightTicks,
} from "./spec";

const SPEED_SPAN = 140 * F;
const QUICK_SPEED = 210 * F;
const MUZZLE = 11 * F;

export function snowballSpeed(charge: number) {
  return QUICK_SPEED + Math.round(SPEED_SPAN * charge / SNOWBALL_CHARGE_TICKS);
}

export function snowballLaunch(heading: number, charge: number, stepsPerSecond: number) {
  const direction = headingVector(heading);
  const speed = snowballSpeed(charge) / stepsPerSecond;
  return {
    muzzle: {
      x: Math.round(direction.x * MUZZLE / 65536),
      y: Math.round(direction.y * MUZZLE / 65536),
    },
    velocity: {
      x: Math.round(direction.x * speed / 65536),
      y: Math.round(direction.y * speed / 65536),
    },
  };
}

// Charge speeds are at least 19 fixed units apart even after rounding to a
// per-tick velocity. Heading lookup and component rounding stay within two.
export function snowballChargeFromSpeed(vx: number, vy: number, stepsPerSecond: number) {
  return Math.round((length(vx, vy) * stepsPerSecond - QUICK_SPEED) * SNOWBALL_CHARGE_TICKS / SPEED_SPAN) || 0;
}

export function snowballHeightAt(posture: number, duration: number, age: number) {
  const t = Math.max(0, Math.min(1, age / duration));
  const lift = posture === SNOWBALL_DUCK_HEIGHT ? 16 : 42;
  return Math.round((1 - t) * (posture + F * lift * t));
}

export function snowballPointAt(start: Point, motion: Point, time: number): Point {
  return {
    x: start.x + Math.trunc(motion.x * time / 65536),
    y: start.y + Math.trunc(motion.y * time / 65536),
  };
}

export type SnowballFlight = {
  x: number; y: number; z: number; vx: number; vy: number; age: number; duration: number;
  // Teams retains native velocity and substep carry in its existing ball state.
  carry?: { rx: number; ry: number };
  launch?: Point;
  boundaryInset?: number;
};

export function teamSnowballFlight(
  ball: { x: number; y: number; z: number; vx: number; vy: number; rx: number; ry: number },
  age: number, launch: Point,
): SnowballFlight {
  return {
    ...ball, age, duration: snowballFlightTicks(ball.z, snowballChargeFromSpeed(ball.vx, ball.vy, 1)),
    carry: ball, launch, boundaryInset: SNOW_SHOT_RADIUS,
  };
}

/** Trace a public trajectory against a stationary target. Only the authority
 * tests moving bodies and awards damage. */
export function snowballThreat(
  flight: SnowballFlight, target: Point & SnowballDefense, lookahead: number,
  radius = SNOW_BODY_RADIUS, ducking = target.ducking,
) {
  const { vx, vy, age, duration, z, carry, launch, boundaryInset } = flight;
  const steps = carry ? 4 : 1;
  const divisor = carry ? 240 : 1;
  const maxSteps = Math.min(lookahead, duration - age) * steps;
  if (maxSteps <= 0) return null;
  let start = launch && age === 0 ? launch : flight;
  const targetRadius = Math.min(radius, CIRCLE_LIMITS.radius);
  const shotRadius = SNOW_SHOT_RADIUS + radius - targetRadius;
  const reach = radius + SNOW_SHOT_RADIUS;
  const dx = target.x - start.x, dy = target.y - start.y;
  const speed = length(vx, vy);
  if (!speed || Math.abs(dx * vy - dy * vx) > (reach + 2) * speed ||
      dx * vx + dy * vy < -reach * speed ||
      length(dx, dy) > speed * maxSteps / divisor + reach + MUZZLE + 2) return null;
  const muzzle = start === launch ? flight : start;
  // A target can be a whole player. Keep the stationary circle out of the
  // substep loop so we never copy player and loadout state for a point test.
  const targetCircle = { x: target.x, y: target.y, radius: targetRadius };
  for (let step = 1; step <= Math.ceil(maxSteps); step++) {
    const elapsed = Math.min(step, maxSteps);
    const end = {
      x: flight.x + Math.trunc((vx * elapsed + (carry?.rx ?? 0)) / divisor),
      y: flight.y + Math.trunc((vy * elapsed + (carry?.ry ?? 0)) / divisor),
    };
    const motion = { x: end.x - start.x, y: end.y - start.y };
    const before = snowballHeightAt(z, duration, age + (step - 1) / steps);
    const after = snowballHeightAt(z, duration, age + elapsed / steps);
    const shotCircle = { x: start.x, y: start.y, radius: shotRadius };
    const entry = circleSweepCircle(shotCircle, motion, targetCircle);
    const firstStep = step === 1 && start === launch;
    const cover = snowballStepCover(start, muzzle, end, before, after, firstStep);
    const stop = Math.min(cover?.time ?? Infinity, snowballStepBoundary(start, muzzle, end, firstStep, boundaryInset));
    if (entry !== null && entry < stop) {
      const point = snowballPointAt(start, motion, entry);
      const traveled = launch ? length(point.x - launch.x, point.y - launch.y) :
        speed * (age * steps + step - 1) / divisor + length(point.x - start.x, point.y - start.y);
      const shelter = z !== SNOWBALL_DUCK_HEIGHT && !!snowballShelterContact(point, { x: vx, y: vy }, traveled);
      const posture = snowballBodyPosture(target, Math.floor((step - 1) / steps), ducking);
      const t = posture.crouched && shelter ? entry : snowballBodyTime(
        entry, shotCircle, motion, targetCircle, z, before, after,
        firstStep ? snowballMuzzleShare(start, muzzle, end) : 0,
        posture, (step - 1) % steps, steps, elapsed - step + 1,
      );
      if (t !== null && t < stop)
        return { ticks: (step - 1 + (elapsed - step + 1) * t / 65536) / steps, shelter };
    }
    if (stop !== Infinity) return null;
    start = end;
  }
  return null;
}

export function snowballMuzzleShare(start: Point, muzzle: Point, end: Point) {
  const offset = length(muzzle.x - start.x, muzzle.y - start.y);
  return offset / (offset + length(end.x - muzzle.x, end.y - muzzle.y));
}

export function snowballStepBoundary(start: Point, muzzle: Point, end: Point, firstStep: boolean, inset = 0) {
  if (!firstStep) return snowballBoundaryTime(start, { x: end.x - start.x, y: end.y - start.y }, inset);
  const muzzleStop = snowballBoundaryTime(start, { x: muzzle.x - start.x, y: muzzle.y - start.y }, inset);
  const muzzleFraction = snowballMuzzleShare(start, muzzle, end);
  if (muzzleStop !== Infinity) return muzzleStop * muzzleFraction;
  const flightStop = snowballBoundaryTime(muzzle, { x: end.x - muzzle.x, y: end.y - muzzle.y }, inset);
  return flightStop === Infinity ? Infinity : 65536 * muzzleFraction + flightStop * (1 - muzzleFraction);
}

export function snowballContactHeight(start: Point, muzzle: Point, end: Point,
  before: number, after: number, time: number, firstStep: boolean) {
  const muzzleFraction = firstStep ? snowballMuzzleShare(start, muzzle, end) : 0;
  const flightFraction = Math.max(0, time / 65536 - muzzleFraction) / (1 - muzzleFraction);
  return before + Math.round((after - before) * flightFraction);
}

export function snowballStepCover(start: Point, muzzle: Point, end: Point,
  before: number, after: number, firstStep: boolean) {
  if (!firstStep)
    return coverContact(start, { x: end.x - start.x, y: end.y - start.y }, before, SNOW_SHOT_RADIUS, after);
  const muzzleMotion = { x: muzzle.x - start.x, y: muzzle.y - start.y };
  const flightMotion = { x: end.x - muzzle.x, y: end.y - muzzle.y };
  const muzzleFraction = snowballMuzzleShare(start, muzzle, end);
  const contact = coverContact(start, muzzleMotion, before);
  if (contact) return { ...contact, time: contact.time * muzzleFraction };
  const cover = coverContact(muzzle, flightMotion, before, SNOW_SHOT_RADIUS, after);
  return cover && { ...cover, time: 65536 * muzzleFraction + cover.time * (1 - muzzleFraction) };
}

export function snowballAttack(start: Point, target: Point & SnowballDefense, heading: number, charge: number,
  posture: number, ducking: boolean, teams = false, allies: readonly (Point & SnowballDefense)[] = []) {
  const { muzzle, velocity } = snowballLaunch(heading, charge, teams ? 1 : RULES.hz);
  const duration = snowballFlightTicks(posture, charge);
  const flight: SnowballFlight = {
    x: start.x + muzzle.x, y: start.y + muzzle.y, vx: velocity.x, vy: velocity.y,
    z: posture, age: 0, duration, launch: start,
    ...(teams ? { carry: { rx: 0, ry: 0 }, boundaryInset: SNOW_SHOT_RADIUS } : {}),
  };
  const threat = snowballThreat(flight, target, duration, SNOW_BODY_RADIUS, ducking);
  if (!threat || (ducking && threat.shelter)) return false;
  return !allies.some(ally => {
    if (ally === start) return false;
    const interception = snowballThreat(flight, ally, duration);
    return interception !== null && interception.ticks <= threat.ticks;
  });
}
