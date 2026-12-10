import type { Player } from "../../contract";
import { FIXED as F, RULES } from "../../rules";

export const SNOW_HALF_LENGTH = 240;
export const SNOW_HALF_WIDTH = 82;
export const SNOW_BODY_RADIUS = 7 * F;
export const SNOW_SHOT_RADIUS = 3 * F;
export const SNOWBALL_SEATS = 8;
export const SNOWBALL_GATHER_TICKS = 30;
export const SNOWBALL_CLOCK_TICKS = 5400;
export const SNOWBALL_THROW_TICKS = 6;
export const SNOWBALL_FLIGHT_TICKS = 60;
export const SNOWBALL_LOW_FLIGHT_TICKS = SNOWBALL_FLIGHT_TICKS / 2;
// At most one launch every gather period plus the throw tell.
export const SNOWBALL_MAX_SHOTS_PER_OWNER = Math.ceil(
  SNOWBALL_FLIGHT_TICKS / (SNOWBALL_GATHER_TICKS + SNOWBALL_THROW_TICKS),
);
export const SNOWBALL_MAX_SHOTS = SNOWBALL_SEATS * SNOWBALL_MAX_SHOTS_PER_OWNER;
export const SNOWBALL_HEALTH = 3;
export const SNOWBALL_RECOVERY_TICKS = 12;
export const SNOWBALL_DODGE_CLEARANCE_TICKS = 7;
export const SNOWBALL_DODGE_RECOVERY_TICKS = 9;
export const SNOWBALL_IMMUNITY_TICKS = 45;
export const SNOWBALL_DEAD_ZONE = 0.16;
export const SNOWBALL_STANDING_HEIGHT = 18 * F;
export const SNOWBALL_DUCK_HEIGHT = 10 * F;

export function snowballDodgePhase(p: Pick<Player, "dashTicks" | "dashCooldown" | "slideRecovery">) {
  const elapsed = RULES.dashReuse - p.dashCooldown;
  // Final travel already spent its movement tick and primed recovery.
  if (p.dashTicks || (p.slideRecovery && elapsed < RULES.dashTicks)) {
    return elapsed < SNOWBALL_DODGE_CLEARANCE_TICKS ? "clearance" : "travel";
  }
  return p.slideRecovery ? "recover" : null;
}

export function snowballFlightTicks(height: number) {
  return height === SNOWBALL_DUCK_HEIGHT ? SNOWBALL_LOW_FLIGHT_TICKS : SNOWBALL_FLIGHT_TICKS;
}
export const SNOW_SPAWNS = [
  { x: -205, y: 0 }, { x: 205, y: 0 },
  { x: -223, y: -66 }, { x: 116, y: 66 },
  { x: -116, y: 66 }, { x: 116, y: -66 },
  { x: 172, y: -63 }, { x: 10, y: 67 },
] as const;
export const SNOW_COVER = [
  { id: "yard-mound", kind: "yard-mound", x: -126, y: 39, width: 55, depth: 22, height: 16 },
  { id: "yard-snowman", kind: "yard-snowman", x: 19, y: 14, width: 18, depth: 14, height: 47 },
  { id: "yard-crib", kind: "yard-crib", x: 145, y: -37, width: 45, depth: 19, height: 16 },
  { id: "yard-spruce", kind: "yard-spruce", x: -145, y: -24, width: 16, depth: 14, height: 96 },
  { id: "yard-birch", kind: "yard-birch", x: 83, y: 31, width: 11, depth: 13, height: 89 },
  { id: "yard-cabin", kind: "yard-cabin", x: -29, y: -44, width: 123, depth: 26, height: 94 },
] as const;

export const SNOW_BLOCKERS = SNOW_COVER.map((cover) => ({
  id: cover.id,
  height: cover.height * F,
  rect: {
    x: (cover.x - cover.width / 2) * F,
    y: (cover.y - cover.depth / 2) * F,
    width: cover.width * F,
    height: cover.depth * F,
  },
}));

export const isSnowballId = (id: unknown): id is string =>
  typeof id === "string" && /^player-[0-7]$/.test(id);
