import type { CommandFrame, Player, State } from "../../contract";
import { aimHeading, FIXED as F, length, normalized, RULES } from "../../rules";
import { coverTime, routeSnowball, snowballCanStand, type Point } from "./geometry";
import {
  SNOWBALL_CLOCK_TICKS, SNOWBALL_DIVE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT,
  SNOW_BODY_RADIUS, SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, snowballDodgePhase,
} from "./spec";
import { snowballAttack, snowballThreat } from "./flight";
import { canSnowballDive, SNOWBALL_DIVE_DISTANCE, snowballTraversalShortcut } from "./movement";

export function snowballHideGoal(prop: typeof SNOW_COVER[number], target: Point) {
  const away = normalized(prop.x * F - target.x, prop.y * F - target.y);
  const rx = prop.width / 2 + 14;
  const ry = prop.depth / 2 + 14;
  const offset = 1 / Math.max(Math.abs(away.x) / rx, Math.abs(away.y) / ry);
  const at = (dx: number, dy: number) => ({
    x: Math.round((prop.x + dx) * F),
    y: Math.round(Math.max(9 - SNOW_HALF_WIDTH, Math.min(SNOW_HALF_WIDTH - 9, prop.y + dy)) * F),
  });
  const ideal = Number.isFinite(offset) ? at(away.x * offset, away.y * offset) : at(-rx, 0);
  if (snowballCanStand(ideal)) return ideal;
  const alternatives = [at(-rx, 0), at(rx, 0), at(0, -ry), at(0, ry)].filter(snowballCanStand);
  return alternatives.sort((p, q) => length(p.x - ideal.x, p.y - ideal.y) -
    length(q.x - ideal.x, q.y - ideal.y))[0];
}

export type SnowballCommand = CommandFrame & { waypoint?: Point };

function evadeShot(s: State, p: Player, rank: number): SnowballCommand | undefined {
  if (!canSnowballDive(p, s.tick) || s.snowball!.athletes[p.id].invulnerableUntil > s.tick)
    return;
  for (const shot of s.snowball!.shots) {
    if (shot.ownerId === p.id) continue;
    const chance = (shot.sequence * 13 + Number(shot.ownerId.at(-1)) * 17 + rank * 7) % 11;
    // React to some visible flights after a short delay, using the current
    // trajectory against the bot's current position.
    if (chance > 3 || s.tick - shot.spawnTick < 3 + rank % 4) continue;
    const threat = snowballThreat({
      ...shot, age: s.tick - 1 - shot.spawnTick, duration: shot.expiresTick - shot.spawnTick,
      launch: shot.launchX === undefined ? undefined : { x: shot.launchX, y: shot.launchY! },
    }, p, SNOWBALL_DIVE_TICKS - chance, SNOW_BODY_RADIUS, s.snowball!.athletes[p.id].ducking);
    if (!threat) continue;
    if (s.snowball!.athletes[p.id].ducking && threat.shelter) return { aim: p.heading, duckHeld: true };
    const side = normalized(-shot.vy, shot.vx);
    const preferred = chance % 2 ? 1 : -1;
    for (const sign of [preferred, -preferred]) {
      const moveX = side.x * sign, moveY = side.y * sign;
      const travel = {
        x: Math.round(moveX * SNOWBALL_DIVE_DISTANCE), y: Math.round(moveY * SNOWBALL_DIVE_DISTANCE),
      };
      if (Math.abs(p.x + travel.x) <= SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS &&
        Math.abs(p.y + travel.y) <= SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS &&
        coverTime(p, travel, 0, SNOW_BODY_RADIUS) === Infinity) {
        return { aim: p.heading, moveX, moveY, slide: true };
      }
    }
  }
}

export function snowballBot(s: State, p: Player): SnowballCommand {
  const snow = s.snowball!;
  const a = snow.athletes[p.id];
  const rank = snow.tieOrder.indexOf(p.id);
  if (a.phase === "throw" || snowballDodgePhase(p) || p.staggerTicks > 1) return {};
  const dodge = evadeShot(s, p, rank);
  if (dodge) return dodge;
  let target = s.players.find((q) => q.id === a.targetId && snow.athletes[q.id].health);
  if (!target || s.tick >= a.retargetTick || snow.athletes[target.id].invulnerableUntil > s.tick) {
    const candidates = s.players.filter((q) => q !== p && snow.athletes[q.id].health);
    const cost = (q: Player) =>
      (snow.athletes[q.id].invulnerableUntil > s.tick ? 600 * F : 0) + length(q.x - p.x, q.y - p.y) +
      ((snow.tieOrder.indexOf(q.id) * (rank * 2 + 1) + rank * 3) % 9) * 14 * F;
    target = candidates.sort((q, r) => cost(q) - cost(r))[0];
    a.targetId = target?.id ?? null;
    a.retargetTick = s.tick + 95 + rank * 7;
  }
  if (!target) return {};
  if (a.phase === "gather") return {};
  if (a.phase !== "charge" && a.primaryHeld) return { strikeReleased: true };
  const delta = { x: target.x - p.x, y: target.y - p.y };
  const distance = length(delta.x, delta.y);
  const duckHeld = distance <= 110 * F && snow.athletes[target.id].ducking &&
    coverTime(p, delta, SNOWBALL_DUCK_HEIGHT) === Infinity;
  const posture = duckHeld ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
  const aim = aimHeading(delta.x, delta.y);
  const charge = 4 + (rank % 4) * 4;
  const projectedCharge = p.chargeTicks + Number(!a.ducking || !duckHeld);
  const open = snowballAttack(p, target, aim, Math.max(charge, projectedCharge),
    posture, snow.athletes[target.id].ducking);
  if (a.phase === "charge") {
    if (!open || distance > 225 * F) return { cancel: true };
    return projectedCharge >= charge
      ? { aim, duckHeld, strikeReleased: true }
      : { aim, strikeHeld: true };
  }
  const elapsed = SNOWBALL_CLOCK_TICKS - snow.clock;
  const duel = s.players.filter((player) => snow.athletes[player.id].health).length === 2;
  // Spread the opening volley and reposition while empty. In an eight-seat
  // yard immediate perfect returns let several bots eliminate a new player
  // before they can learn the gather gesture.
  if (elapsed < 100 + rank * 5 || (!duel && a.phase === "empty" && s.tick - a.actionStart < 28 + rank * 3)) {
    const nearest = SNOW_COVER.reduce((best, prop) =>
      length(p.x - prop.x * F, p.y - prop.y * F) < length(p.x - best.x * F, p.y - best.y * F) ? prop : best);
    const goal = snowballHideGoal(nearest, target);
    if (!goal) return {};
    const waypoint = routeSnowball(p, goal);
    // Nearby targets can shift the shelter point each tick. Settle once close
    // enough to the destination, while still reaching any intervening corner.
    if (waypoint === goal && length(goal.x - p.x, goal.y - p.y) <= RULES.runSpeed / RULES.hz)
      return {};
    return snowballTraversalShortcut(p, goal, s.tick) ?? { waypoint };
  }
  if (a.phase === "empty") {
    if (distance > 32 * F || !open || s.tick > a.actionStart + 60)
      return { strikePressed: true };
    const away = normalized(-delta.x, -delta.y);
    return { moveX: away.x, moveY: away.y };
  }
  // Close the distance in the final duel so repeated long-range exchanges
  // cannot keep both players retreating to the same refuges.
  if (s.tick >= p.actionReady && open && distance < (duel ? 85 + rank * 4 : 132 + rank * 7) * F)
    return { aim, strikePressed: true, strikeHeld: true };
  return snowballTraversalShortcut(p, target, s.tick) ?? { waypoint: routeSnowball(p, target) };
}
