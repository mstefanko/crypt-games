import { CIRCLE_LIMITS, circleSweepOverlapsAt, type GeometryCircle } from "@onepage/game-simulation/circle-geometry";
import type { Player } from "../../contract";
import { FIXED as F } from "../../rules";
import type { Point } from "./geometry";
import { snowballMoveDuration } from "./movement";
import { SNOW_SHOT_RADIUS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT } from "./spec";

const TIME = CIRCLE_LIMITS.timeScale;
const JUMP_LIFT = 16 * F;
const DUCK_CLEARANCE = 19 * F + SNOW_SHOT_RADIUS;

type Move = Pick<Player, "snowMove" | "traverse" | "slideTicks">;
export type SnowballDefense = Partial<Move> & { ducking?: boolean };

function soleLift(spent: number, duration: number) {
  return 4 * JUMP_LIFT * spent * (duration - spent) / (duration * duration);
}

export function snowballSoleLift(p: Move) {
  if (p.snowMove !== "jump" && p.snowMove !== "hop") return 0;
  const duration = snowballMoveDuration(p);
  return soleLift(duration - p.slideTicks, duration);
}

type Posture = { crouched: boolean; lowered: boolean; jump?: { spent: number; duration: number } };

/** The counters mark the beginning of movement. Crouch is sampled from the
 * current input for the entire tick. The fourth travel tick is the first
 * lowered one, and the last three-tick window begins after duration minus 3. */
export function snowballBodyPosture(defense: SnowballDefense, futureTicks = 0, ducking = defense.ducking): Posture {
  if (defense.traverse) return { crouched: false, lowered: false };
  const remaining = (defense.slideTicks ?? 0) - futureTicks;
  if (remaining <= 0) return { crouched: !!ducking, lowered: !!ducking };
  const duration = snowballMoveDuration(defense);
  const spent = duration - remaining;
  if (defense.snowMove === "jump" || defense.snowMove === "hop")
    return { crouched: false, lowered: false, jump: { spent, duration } };
  return { crouched: false, lowered: spent + 1 >= 4 && spent + 1 <= duration - 3 };
}

function firstEligible(start: number, end: number, allowed: (time: number) => boolean): number | null {
  if (start > end) return null;
  if (allowed(start)) return start;
  if (!allowed(end)) return null;
  // On this piece, a blocked start can become eligible only once. Snap the
  // transition up to the first fixed-time bucket that satisfies the matchup.
  while (end - start > 1) {
    const middle = (start + end) >>> 1;
    if (allowed(middle)) end = middle;
    else start = middle;
  }
  return end;
}

/** Refine an existing horizontal entry. Flat entries retain their original
 * tangent and endpoint semantics. A later vertical entry requires a closed
 * horizontal overlap at that time, with no position rounding. */
export function snowballBodyTime(
  entry: number, shot: GeometryCircle, relative: Point, target: GeometryCircle,
  releaseHeight: number, before: number, after: number, muzzleFraction: number,
  posture: Posture, substep: number, substeps: number, stepLength = 1,
): number | null {
  const jump = releaseHeight === SNOWBALL_DUCK_HEIGHT ? posture.jump : undefined;
  const high = releaseHeight > SNOWBALL_STANDING_HEIGHT && posture.lowered;
  if (!jump && !high) return entry;
  const allowed = (time: number) => {
    const fraction = time / TIME;
    const flight = Math.max(0, fraction - muzzleFraction) / (1 - muzzleFraction);
    const centre = before + (after - before) * flight;
    if (!jump) return centre <= DUCK_CLEARANCE;
    const spent = jump.spent + (substep + fraction * stepLength) / substeps;
    return soleLift(spent, jump.duration) <= centre + SNOW_SHOT_RADIUS;
  };
  // The muzzle is constant-height. After it, the shot is linear within the
  // substep and the jump is concave, so a blocked start has at most one exit.
  const muzzleEnd = Math.floor(muzzleFraction * TIME);
  const time = firstEligible(entry, muzzleEnd, allowed) ??
    firstEligible(Math.max(entry, muzzleEnd + 1), TIME, allowed);
  if (time === null || time === entry) return time;
  return circleSweepOverlapsAt(shot, relative, target, time) ? time : null;
}
