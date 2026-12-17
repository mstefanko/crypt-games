import { YARD_MAP, type SnowballCover } from "./maps";
import type { YARD_COVER_ORDER } from "./maps/catalogue";
import type { Player } from "../../contract";
import { FIXED as F } from "../../rules";

// Yard adapters for Teams and the current Yard-only presenters.
export const SNOW_HALF_LENGTH = YARD_MAP.bounds.halfLength / F;
export const SNOW_HALF_WIDTH = YARD_MAP.bounds.halfWidth / F;
export const SNOW_CORNER_CUT = YARD_MAP.bounds.cornerCut / F;
export const SNOW_CLEARING = Object.freeze(YARD_MAP.boundary.map(({ x, y }) =>
  Object.freeze({ x: x / F, y: y / F })));
export const SNOW_BODY_RADIUS = 7 * F;
export const SNOW_SHOT_RADIUS = 3 * F;
export const SNOWBALL_SEATS = 8;
export const SNOWBALL_GATHER_TICKS = 30;
export const SNOWBALL_CLOCK_TICKS = 5400;
export const SNOWBALL_THROW_TICKS = 6;
export const SNOWBALL_CHARGE_TICKS = 30;
export const SNOWBALL_COMBO_CAP = 14;
export const SNOWBALL_FAKE_RESET_TICKS = 12;
export const SNOWBALL_FLIGHT_TICKS = 60;
export const SNOWBALL_MAX_FLIGHT_TICKS = 84;
export const SNOWBALL_LOW_FLIGHT_TICKS = SNOWBALL_FLIGHT_TICKS / 2;
// At most one launch every gather period plus the throw tell.
export const SNOWBALL_MAX_SHOTS_PER_OWNER = Math.ceil(
  SNOWBALL_MAX_FLIGHT_TICKS / (SNOWBALL_GATHER_TICKS + SNOWBALL_THROW_TICKS),
);
export const SNOWBALL_MAX_SHOTS = SNOWBALL_SEATS * SNOWBALL_MAX_SHOTS_PER_OWNER;
export const SNOWBALL_HEALTH = 3;
export const SNOWBALL_RECOVERY_TICKS = 12;
export const SNOWBALL_DIVE_TICKS = 18;
export const SNOWBALL_DIVE_RECOVERY_TICKS = 15;
export const SNOWBALL_DIVE_REUSE_TICKS = 66;
export const SNOWBALL_IMMUNITY_TICKS = 120;
export const SNOWBALL_DEAD_ZONE = 0.16;
export const SNOWBALL_STANDING_HEIGHT = 18 * F;
export const SNOWBALL_DUCK_HEIGHT = 10 * F;
export const SNOWBALL_JUMP_HEIGHT = 24 * F;
export const SNOWBALL_APEX_HEIGHT = 30 * F;

export function snowballDodgePhase(p: Pick<Player, "slideTicks" | "slideRecovery">) {
  if (p.slideTicks) return "travel";
  return p.slideRecovery ? "recover" : null;
}

export function snowballFlightTicks(posture: number, charge = 0) {
  return posture === SNOWBALL_DUCK_HEIGHT ? SNOWBALL_LOW_FLIGHT_TICKS :
    SNOWBALL_FLIGHT_TICKS + Math.floor(24 * Math.max(0, charge - 15) / 15);
}

export function validSnowballRelease(height: number | undefined, charge: number) {
  return height === SNOWBALL_DUCK_HEIGHT || height === SNOWBALL_STANDING_HEIGHT ||
    ((height === SNOWBALL_JUMP_HEIGHT || height === SNOWBALL_APEX_HEIGHT) && charge <= SNOWBALL_COMBO_CAP);
}
export function snowballSpawnMarks(activeCount: number) {
  return YARD_MAP.royale[activeCount === SNOWBALL_SEATS ? SNOWBALL_SEATS : 2]!
    .map(({ x, y }) => ({ x: x / F, y: y / F }));
}

type YardKind = typeof YARD_COVER_ORDER[number];
type YardCover = { [Kind in YardKind]: SnowballCover & { readonly kind: Kind } }[YardKind];
export const SNOW_COVER = YARD_MAP.cover as readonly YardCover[];
export const SNOW_BLOCKERS = YARD_MAP.blockers;

export const isSnowballId = (id: unknown): id is string =>
  typeof id === "string" && /^player-[0-7]$/.test(id);
