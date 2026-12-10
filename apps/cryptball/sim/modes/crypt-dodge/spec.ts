import { sportTeamSize } from "../../sports-spec";
import { isSnowballId, SNOWBALL_GATHER_TICKS, SNOWBALL_MAX_FLIGHT_TICKS, SNOWBALL_SEATS, SNOWBALL_THROW_TICKS } from "../snowball/spec";

export const SNOWBALL_TEAMS_MIN_PER_SIDE = 2;
export function validSnowTeamRoster(ids: unknown): ids is string[] {
  const teamSize = sportTeamSize("snowball-teams");
  if (!Array.isArray(ids) || ids.length < 2 * SNOWBALL_TEAMS_MIN_PER_SIDE || ids.length > 2 * teamSize ||
      ids.length % 2 || !Array.from(ids).every(isSnowballId) || new Set(ids).size !== ids.length)
    return false;
  return ids.filter(id => Number(id.slice(7)) < teamSize).length === ids.length / 2;
}

/** Authored starting balance. All durations are authoritative 60 Hz ticks. */
export const DODGE = Object.freeze({
  lives: 3,
  roundTicks: 5400,
  suddenDeathTicks: 1800,
  settleTicks: 120,
  countdown: 60,
  roundPause: 90,
  possessionTicks: 360,
  warningTicks: 36,
  halfStrip: 20 * 256,
  ballRadius: 5 * 256,
  bodyRadius: 7 * 256,
  catchTell: 2,
  catchActive: 9,
  catchRecovery: 24,
  catchReach: 17 * 256,
  diveReach: 25 * 256,
  diveTicks: 18,
  diveRecovery: 15,
  diveReuse: 66,
  quickSpeed: 210 * 256,
  chargedSpeed: 350 * 256,
  fireReturnTicks: 300,
  fireSpeedMultiplier: 1.1,
  chargeTicks: 30,
  throwTell: 6,
  assistedTell: 4,
  assistTicks: 48,
  passSpeed: 170 * 256,
  immunity: 45,
  downFall: 6,
  downHold: 8,
  downGetup: 10,
  collectionLockout: 18,
  stuckTicks: 90,
});

export const DODGE_DOWN_TICKS = DODGE.downFall + DODGE.downHold + DODGE.downGetup;

// Packing starts on the tick after launch. Expired and dead records are
// removed before completed packs claim a slot. In the shortest cycle a newer
// held ball can coexist with two older flights, or all three can be in flight.
const snowTeamSupplyCycle = SNOWBALL_GATHER_TICKS + SNOWBALL_THROW_TICKS + 1;
export const SNOW_TEAM_BALL_LIMIT = SNOWBALL_SEATS * Math.ceil(SNOWBALL_MAX_FLIGHT_TICKS / snowTeamSupplyCycle);
