import { sportTeamSize } from "../../sports-spec";
import { isSnowballId, SNOWBALL_MAX_SHOTS } from "../snowball/spec";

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

// Each athlete can hold or throw a second ball while their first remains in flight.
export const SNOW_TEAM_BALL_LIMIT = SNOWBALL_MAX_SHOTS;
