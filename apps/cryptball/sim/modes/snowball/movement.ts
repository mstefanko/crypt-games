import type { Player } from "../../contract";
import { FIXED as F } from "../../rules";
import {
  SNOWBALL_DIVE_RECOVERY_TICKS, SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_DIVE_TICKS,
} from "./spec";

export const SNOWBALL_CROUCH_SCALE = 0.48;
export const SNOWBALL_DIVE_RECOVERY_SCALE = 0.4;

export function canSnowballDive(p: Player, tick: number) {
  return !p.slideTicks && !p.slideRecovery && !p.staggerTicks && tick >= p.slideReady;
}

export function startSnowballDive(p: Player, tick: number, heading: number) {
  p.slideTicks = SNOWBALL_DIVE_TICKS;
  p.slideHeading = heading;
  p.slideReady = tick + SNOWBALL_DIVE_REUSE_TICKS;
}

export function snowballDiveSpeed(p: Pick<Player, "slideTicks">) {
  return (120 + 180 * p.slideTicks / SNOWBALL_DIVE_TICKS) * F;
}

export function advanceSnowballDive(p: Player) {
  if (!p.slideTicks) {
    if (p.slideRecovery) p.slideRecovery--;
    return false;
  }
  if (--p.slideTicks) return false;
  p.slideRecovery = SNOWBALL_DIVE_RECOVERY_TICKS;
  return true;
}

/** Checkpoint counters are sampled after the current movement tick. */
export function validSnowballDiveTiming(p: Player, tick: number) {
  if (p.slideReady === 0) return p.slideTicks === 0 && p.slideRecovery === 0;
  const start = p.slideReady - SNOWBALL_DIVE_REUSE_TICKS;
  if (start < 1 || start > tick) return false;
  const spent = tick - start + 1;
  if (p.slideTicks) return p.slideRecovery === 0 && p.slideTicks === SNOWBALL_DIVE_TICKS - spent;
  if (p.slideRecovery) return spent >= SNOWBALL_DIVE_TICKS &&
    p.slideRecovery === SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS - spent;
  return true; // A hit or the end of a round can interrupt travel or recovery.
}
