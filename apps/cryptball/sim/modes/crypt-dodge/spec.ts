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

export const SNOW_TEAM_REFILL_TICKS = 30;
// Vertical flight starts at z=12, vz=38, with gravity 150. It reaches the
// radius (z=5) within 45 ticks, even accounting for fixed-point quantization.
export const SNOW_TEAM_MAX_FLIGHT_TICKS = 45;
// Between launches a player must complete a fresh tell, even after a catch.
// Eight players can each have at most eight such flights and one held record.
export const SNOW_TEAM_BALL_LIMIT = 8 * (1 + Math.ceil(SNOW_TEAM_MAX_FLIGHT_TICKS / DODGE.throwTell));
