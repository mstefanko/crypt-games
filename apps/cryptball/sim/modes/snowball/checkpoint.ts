import { circleOverlapsRect } from "@onepage/game-simulation/circle-geometry";
import {
  snowballComboOpen, validSnowballComboTell, validSnowballDiveTiming, validSnowballLaunch, validSnowballTraversal,
} from "./movement";
import { rankSnowball } from "./results";
import type { State } from "../../contract";
import { snowballChargeFromSpeed, snowballHeightAt, snowballSpeed } from "./flight";
import { FIXED as F, RULES, length } from "../../rules";
import {
  SNOW_BLOCKERS, SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, SNOW_SHOT_RADIUS,
  SNOWBALL_CHARGE_TICKS, SNOWBALL_CLOCK_TICKS, SNOWBALL_COMBO_CAP,
  SNOWBALL_DUCK_HEIGHT, SNOWBALL_GATHER_TICKS,
  SNOWBALL_HEALTH, SNOWBALL_IMMUNITY_TICKS, SNOWBALL_MAX_SHOTS, SNOWBALL_MAX_SHOTS_PER_OWNER,
  SNOWBALL_RECOVERY_TICKS, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS, snowballFlightTicks, validSnowballRelease,
} from "./spec";

export function validateSnowball(s: State, origin: (o: unknown) => void) {
  const snow = s.snowball;
  const fail = () => { throw Error("Invalid Snowball checkpoint"); };
  const integer = (n: number, lo: number, hi: number) => Number.isSafeInteger(n) && n >= lo && n <= hi;
  if (s.sportId !== "snowball") {
    if (snow !== null) fail();
    return;
  }
  if (!snow) throw Error("Invalid Snowball checkpoint");
  const ids = s.players.map((p) => p.id);
  const isPermutation = (list: string[]) => Array.isArray(list) &&
    list.length === ids.length && new Set(list).size === ids.length && list.every((id) => ids.includes(id));
  if (!Array.isArray(snow.activeIds) || snow.activeIds.join(",") !== ids.join(",") ||
    !isPermutation(snow.tieOrder) || !snow.athletes || !isPermutation(Object.keys(snow.athletes)) ||
    !Array.isArray(snow.shots) || snow.shots.length > SNOWBALL_MAX_SHOTS ||
    !Array.isArray(snow.placements) || !integer(snow.clock, 0, SNOWBALL_CLOCK_TICKS) ||
    snow.clock !== s.remainingTicks || s.winner !== null || s.score.some(Boolean) ||
    s.phase === "goal" || s.possessionId !== null || s.restartTeam !== null || s.overtime) fail();

  let survivors = 0;
  let hits = 0;
  let eliminated = 0;
  for (const p of s.players) {
    const a = snow.athletes[p.id];
    if (!a || !integer(a.health, 0, SNOWBALL_HEALTH) ||
      !integer(a.hits, 0, (ids.length - 1) * SNOWBALL_HEALTH) ||
      !["ready", "empty", "gather", "charge", "throw"].includes(a.phase) ||
      !integer(a.actionStart, 0, s.tick) ||
      !integer(a.heading, 0, 255) || !integer(a.charge, 0, 30) ||
      !validSnowballRelease(a.releaseHeight, a.charge) ||
      !integer(a.sequence, 0, Math.ceil(SNOWBALL_CLOCK_TICKS / SNOWBALL_GATHER_TICKS)) ||
      !integer(a.invulnerableUntil, 0, s.tick + SNOWBALL_IMMUNITY_TICKS) ||
      !integer(a.retargetTick, 0, s.tick + 150) ||
      (a.targetId !== null && (a.targetId === p.id || !ids.includes(a.targetId))) ||
      typeof a.primaryHeld !== "boolean" || typeof a.ducking !== "boolean" ||
      p.charging !== (a.phase === "charge") || (a.phase !== "throw" && a.origin !== undefined) ||
      p.dashTicks !== 0 || p.dashCooldown !== 0 ||
      !validSnowballTraversal(p) || !validSnowballDiveTiming(p, s.tick) ||
      (p.traverse && a.charge !== 0) ||
      ((p.slideTicks || p.slideRecovery) &&
        (s.phase !== "play" || (!p.traverse && p.staggerTicks) ||
          a.ducking || a.phase === "gather" ||
          (a.phase === "charge" && (!snowballComboOpen(p) || p.chargeTicks > SNOWBALL_COMBO_CAP)) ||
          (a.phase === "throw" && !validSnowballComboTell(p, s.tick - a.actionStart, a.releaseHeight, a.charge)))) ||
      (a.phase === "throw" && !p.slideTicks &&
        a.releaseHeight !== SNOWBALL_DUCK_HEIGHT && a.releaseHeight !== SNOWBALL_STANDING_HEIGHT) ||
      !integer(p.staggerTicks, 0, SNOWBALL_RECOVERY_TICKS) ||
      !integer(p.immunityTicks, 0, SNOWBALL_IMMUNITY_TICKS) ||
      (s.phase === "play" && a.health > 0 && p.immunityTicks !== Math.max(0, a.invulnerableUntil - s.tick)) ||
      p.action !== null || p.buffer !== null ||
      Math.abs(p.x) > SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS ||
      Math.abs(p.y) > SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS ||
      (!p.traverse && SNOW_BLOCKERS.some(({ rect }) =>
        circleOverlapsRect({ ...p, radius: SNOW_BODY_RADIUS - 1 }, rect)))) fail();
    origin(a.origin);
    const duration = a.phase === "gather" ? SNOWBALL_GATHER_TICKS : a.phase === "throw" ? SNOWBALL_THROW_TICKS : 0;
    if (a.actionEnd !== a.actionStart + duration || (duration > 0 && a.actionEnd <= s.tick)) fail();
    if (a.health > 0) {
      if (a.eliminatedTick !== null || a.eliminatedBy !== undefined) fail();
      survivors++;
    } else if (a.eliminatedTick === null || !integer(a.eliminatedTick, 1, s.tick) ||
      a.phase !== "empty" || a.ducking || p.vx || p.vy || p.slideTicks || p.slideRecovery) fail();
    if (a.eliminatedBy !== undefined) {
      if (a.eliminatedBy === p.id || !ids.includes(a.eliminatedBy) ||
        !snow.athletes[a.eliminatedBy]?.hits) fail();
    }
    hits += a.hits;
    eliminated += SNOWBALL_HEALTH - a.health;
  }
  if (hits !== eliminated) fail();

  const previous = new Map<string, { sequence: number; spawnTick: number; count: number }>();
  for (const shot of snow.shots) {
    const owner = shot && snow.athletes[shot.ownerId];
    const last = shot && previous.get(shot.ownerId);
    const flight = shot && shot.expiresTick - shot.spawnTick;
    if (!shot || !integer(shot.vx, -1494, 1494) || !integer(shot.vy, -1494, 1494))
      throw Error("Invalid Snowball checkpoint");
    const charge = snowballChargeFromSpeed(shot.vx, shot.vy, RULES.hz);
    if (!ids.includes(shot.ownerId) || !owner ||
      !integer(shot.sequence, (last?.sequence ?? 0) + 1, owner.sequence) ||
      !integer(shot.spawnTick, Math.max(1, s.tick - flight + 1,
        last ? last.spawnTick + SNOWBALL_GATHER_TICKS + SNOWBALL_THROW_TICKS : 1), s.tick) ||
      !integer(charge, 0, SNOWBALL_CHARGE_TICKS) ||
      Math.abs(length(shot.vx, shot.vy) - snowballSpeed(charge) / RULES.hz) > 2 ||
      flight !== snowballFlightTicks(shot.z, charge) ||
      !integer(shot.x, -SNOW_HALF_LENGTH * F + 1, SNOW_HALF_LENGTH * F - 1) ||
      !integer(shot.y, -SNOW_HALF_WIDTH * F + 1, SNOW_HALF_WIDTH * F - 1) ||
      !validSnowballRelease(shot.z, charge) ||
      shot.vx ** 2 + shot.vy ** 2 < 895 ** 2 || shot.vx ** 2 + shot.vy ** 2 > 1495 ** 2 ||
      (last?.count ?? 0) >= SNOWBALL_MAX_SHOTS_PER_OWNER ||
      (owner.eliminatedTick !== null && shot.spawnTick >= owner.eliminatedTick)) fail();
    if (SNOW_BLOCKERS.some(({ height, rect }) =>
      snowballHeightAt(shot.z, flight, s.tick - shot.spawnTick) <= height &&
      circleOverlapsRect({ ...shot, radius: SNOW_SHOT_RADIUS - 1 }, rect))) fail();
    if (shot.spawnTick === s.tick) {
      if (!validSnowballLaunch(s.players.find(p => p.id === shot.ownerId)!, shot.z, charge) ||
        shot.launchX === undefined || shot.launchY === undefined ||
        !integer(shot.launchX, -SNOW_HALF_LENGTH * F + SNOW_BODY_RADIUS, SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS) ||
        !integer(shot.launchY, -SNOW_HALF_WIDTH * F + SNOW_BODY_RADIUS, SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS) ||
        (shot.x - shot.launchX) ** 2 + (shot.y - shot.launchY) ** 2 > (11 * F + 1) ** 2) fail();
    } else if (shot.launchX !== undefined || shot.launchY !== undefined) fail();
    previous.set(shot.ownerId, { sequence: shot.sequence, spawnTick: shot.spawnTick, count: (last?.count ?? 0) + 1 });
  }

  if (s.phase !== "results") {
    if (snow.winnerId !== null || snow.finishReason !== null || snow.tiebreakReason !== null ||
      snow.placements.length || survivors < 2 || snow.clock === 0 ||
      (s.phase === "ready" && (snow.clock !== SNOWBALL_CLOCK_TICKS || hits || snow.shots.length))) fail();
    return;
  }
  const result = rankSnowball(snow);
  if (snow.winnerId !== result.winnerId || snow.finishReason !== result.finishReason ||
    snow.tiebreakReason !== result.tiebreakReason ||
    (result.finishReason === "timeout" && snow.clock !== 0) ||
    (result.finishReason === "simultaneous" &&
      snow.athletes[result.placements[0].playerId].eliminatedTick !==
        snow.athletes[result.placements[1].playerId].eliminatedTick) ||
    snow.shots.length || snow.placements.length !== result.placements.length) fail();
  for (const [i, expected] of result.placements.entries()) {
    const placement = snow.placements[i];
    if (!placement || placement.playerId !== expected.playerId || placement.place !== expected.place ||
      placement.health !== expected.health || placement.hits !== expected.hits) fail();
  }
}
