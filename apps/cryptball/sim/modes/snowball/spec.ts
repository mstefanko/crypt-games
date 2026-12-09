import { FIXED as F } from "../../rules";

export const SNOW_HALF_LENGTH = 240;
export const SNOW_HALF_WIDTH = 82;
export const SNOW_BODY_RADIUS = 7 * F;
export const SNOW_SHOT_RADIUS = 3 * F;
export const SNOWBALL_SEATS = 8;
export const SNOWBALL_GATHER_TICKS = 30;
export const SNOWBALL_CLOCK_TICKS = 5400;
export const SNOWBALL_THROW_TICKS = 6;
export const SNOWBALL_FLIGHT_TICKS = 60;
// At most one launch every gather period plus the throw tell.
export const SNOWBALL_MAX_SHOTS_PER_OWNER = Math.ceil(
  SNOWBALL_FLIGHT_TICKS / (SNOWBALL_GATHER_TICKS + SNOWBALL_THROW_TICKS),
);
export const SNOWBALL_MAX_SHOTS = SNOWBALL_SEATS * SNOWBALL_MAX_SHOTS_PER_OWNER;
export const SNOWBALL_HEALTH = 3;
export const SNOWBALL_RECOVERY_TICKS = 12;
export const SNOWBALL_IMMUNITY_TICKS = 45;
export const SNOWBALL_DEAD_ZONE = 0.16;
export const SNOWBALL_STANDING_HEIGHT = 18 * F;
export const SNOWBALL_DUCK_HEIGHT = 10 * F;
export const SNOW_SPAWNS = [
  { x: -205, y: 0 }, { x: 205, y: 0 },
  { x: -116, y: -66 }, { x: 116, y: 66 },
  { x: -116, y: 66 }, { x: 116, y: -66 },
  { x: -10, y: -67 }, { x: 10, y: 67 },
] as const;
export const SNOW_COVER = [
  { id: "pine-west", kind: "pine", x: -49, y: -24, width: 12, depth: 11, height: 48 },
  { id: "pine-east", kind: "pine", x: 49, y: 24, width: 12, depth: 11, height: 48 },
  { id: "fort-west", kind: "fort", x: -112, y: 37, width: 31, depth: 22, height: 16 },
  { id: "woodpile-east", kind: "woodpile", x: 112, y: -37, width: 24, depth: 19, height: 14 },
] as const;

export const SNOW_BLOCKERS = SNOW_COVER.map((cover) => ({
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
