import type { Observation, Player } from "../../apps/cryptball/sim/contract";
import { aimHeading, FIXED, length } from "../../apps/cryptball/sim/rules";
import {
  snowballLaunch, snowballSpeed, snowballThreat, type SnowballFlight,
} from "../../apps/cryptball/sim/modes/snowball/flight";
import { snowballComboHeight, snowballComboOpen, snowballMoveRecovery } from "../../apps/cryptball/sim/modes/snowball/movement";
import {
  SNOW_BLOCKERS, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, SNOWBALL_CHARGE_TICKS, SNOWBALL_COMBO_CAP,
  SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS, snowballFlightTicks,
} from "../../apps/cryptball/sim/modes/snowball/spec";
import { health, HZ, isEnemy, loadedIds } from "./session";

const tall = SNOW_BLOCKERS.filter(block => block.height > 30 * FIXED);

export function sees(a: { x: number; y: number }, b: { x: number; y: number }, padding = 0) {
  const blocked = tall.some(({ rect }) => {
    let near = 0, far = 1;
    const pad = padding * FIXED;
    for (const [start, end, min, max] of [
      [a.x, b.x, rect.x - pad, rect.x + rect.width + pad],
      [a.y, b.y, rect.y - pad, rect.y + rect.height + pad],
    ]) {
      const delta = end - start;
      if (!delta) {
        if (start < min || start > max) return false;
        continue;
      }
      const entry = (min - start) / delta, exit = (max - start) / delta;
      near = Math.max(near, Math.min(entry, exit));
      far = Math.min(far, Math.max(entry, exit));
    }
    return near <= far;
  });
  return !blocked;
}

export const yard = { id: "yard", trial: "A", blockers: SNOW_BLOCKERS };

const ducking = (state: Observation, p: Player) =>
  (state.snowball?.athletes[p.id] ?? state.dodge!.athletes[p.id]).ducking;

function bodyAt(state: Observation, p: Player, delay: number) {
  return { x: p.x, y: p.y, traverse: p.traverse, snowMove: p.snowMove, ducking: ducking(state, p),
    slideTicks: Math.max(0, p.slideTicks - delay) };
}

export type Arc = { shooter: string; heading: number; charge: number; height: number; delay: number; flightTicks: number; hitIn: number };
type Tell = { heading: number; charge: number; height: number; delay: number };

function earliestArc(state: Observation, shooter: Player, target: Player, allies: Player[], hypothetical: boolean) {
  if (state.dodge?.subphase === "settling") return null;
  const teams = !!state.dodge;
  const athlete = state.snowball?.athletes[shooter.id];
  const teamAthlete = state.dodge?.athletes[shooter.id];
  const heading = aimHeading(target.x - shooter.x, target.y - shooter.y);
  const surfaceDistance = Math.max(0, length(target.x - shooter.x, target.y - shooter.y) -
    SNOW_BODY_RADIUS - SNOW_SHOT_RADIUS - 11 * FIXED - 2);
  let best: Arc | null = null;
  function tryArc(shot: Tell) {
    const { charge, height, delay } = shot;
    const speed = snowballSpeed(charge);
    const duration = snowballFlightTicks(height, charge);
    if (surfaceDistance > speed * duration / HZ + duration ||
      (best && delay + surfaceDistance / (speed / HZ + 1) >= best.hitIn)) return;
    const { muzzle, velocity } = snowballLaunch(shot.heading, charge, teams ? 1 : HZ);
    const flight: SnowballFlight = {
      x: shooter.x + muzzle.x, y: shooter.y + muzzle.y, z: height, age: 0, duration,
      vx: velocity.x, vy: velocity.y, launch: shooter,
      ...(teams && { carry: { rx: 0, ry: 0 }, boundaryInset: SNOW_SHOT_RADIUS }),
    };
    const body = bodyAt(state, target, delay);
    const hit = snowballThreat(flight, body, duration);
    if (!hit || (body.ducking && hit.shelter) || (best && delay + hit.ticks >= best.hitIn)) return;
    for (const ally of allies) {
      const interception = snowballThreat(flight, bodyAt(state, ally, delay), hit.ticks);
      if (interception && interception.ticks <= hit.ticks) return;
    }
    best = { ...shot, shooter: shooter.id, flightTicks: hit.ticks, hitIn: delay + hit.ticks };
  }
  if (!hypothetical && athlete?.phase === "throw") {
    tryArc({
      heading: athlete.heading, charge: athlete.charge, height: athlete.releaseHeight,
      delay: Math.max(1, athlete.actionEnd - state.tick),
    });
    return best;
  }
  if (!hypothetical && teamAthlete?.pendingThrow) {
    const shot = teamAthlete.pendingThrow;
    tryArc({ ...shot, height: shot.height ?? SNOWBALL_STANDING_HEIGHT, delay: Math.max(1, shot.releaseTick - state.tick) });
    return best;
  }
  const existingCharge = hypothetical || !shooter.charging ? -1 : shooter.chargeTicks;
  const combo = snowballComboOpen(shooter);
  const readyIn = Math.max(1, shooter.actionReady - state.tick, shooter.staggerTicks,
    !hypothetical && teamAthlete?.needsRelease ? 2 : 1);
  // Royale and Teams both use the active move's recovery, then permit a
  // new ground action on the tick after its final recovery tick.
  const recovery = shooter.slideTicks ? snowballMoveRecovery(shooter) : 0;
  const groundIn = Math.max(readyIn, shooter.slideTicks + shooter.slideRecovery + recovery + 1);
  const wasDucking = !!ducking(state, shooter);
  // Combined press/release gives a fresh zero at either height. For an
  // existing charge the release edge adds one unless already ducking low.
  const standingMin = Math.min(SNOWBALL_CHARGE_TICKS, Math.max(0, existingCharge + 1));
  for (let charge = standingMin; charge <= SNOWBALL_CHARGE_TICKS; charge++) {
    const delay = groundIn + charge - standingMin + SNOWBALL_THROW_TICKS;
    tryArc({ heading, charge, height: SNOWBALL_STANDING_HEIGHT, delay });
  }
  for (let charge = Math.max(0, existingCharge); charge <= SNOWBALL_CHARGE_TICKS; charge++) {
    const added = charge - existingCharge;
    let chargeDelay = charge;
    if (existingCharge >= 0) {
      if (added === 0) chargeDelay = Number(!wasDucking && charge < SNOWBALL_CHARGE_TICKS);
      else if (wasDucking && added === 1 && charge < SNOWBALL_CHARGE_TICKS) chargeDelay = 2;
      else chargeDelay = added - 1 + Number(wasDucking);
    }
    tryArc({ heading, charge, height: SNOWBALL_DUCK_HEIGHT, delay: groundIn + chargeDelay + SNOWBALL_THROW_TICKS });
  }
  const comboMin = existingCharge < 0 ? 0 : Math.min(SNOWBALL_COMBO_CAP, existingCharge + 1);
  for (let charge = comboMin; combo && charge <= SNOWBALL_COMBO_CAP; charge++) {
    const releaseIn = readyIn + charge - comboMin;
    if (releaseIn + SNOWBALL_THROW_TICKS > shooter.slideTicks) break;
    tryArc({
      heading, charge, height: snowballComboHeight({ ...shooter, slideTicks: shooter.slideTicks - releaseIn + 1 }),
      delay: releaseIn + SNOWBALL_THROW_TICKS,
    });
  }
  return best;
}

export function threatRows(state: Observation, activeTick: number) {
  const live = state.players.filter(p => health(state, p.id));
  const loaded = loadedIds(state);
  return live.map(target => {
    const enemies = live.filter(p => isEnemy(state, target, p));
    const currentlyLoaded: Arc[] = [], allReady: Arc[] = [];
    for (const enemy of enemies) {
      const allies = state.dodge ? live.filter(p => p !== enemy && p.team === enemy.team) : [];
      // Reuse identical fresh-press traces. Committed tells and existing charge are different.
      const pending = state.snowball?.athletes[enemy.id]?.phase === "throw" || state.dodge?.athletes[enemy.id]?.pendingThrow;
      const same = !enemy.charging && !pending && !state.dodge?.athletes[enemy.id]?.needsRelease;
      const hypothetical = earliestArc(state, enemy, target, allies, true);
      if (hypothetical) allReady.push(hypothetical);
      if (loaded.has(enemy.id)) {
        const arc = same ? hypothetical : earliestArc(state, enemy, target, allies, false);
        if (arc) currentlyLoaded.push(arc);
      }
    }
    const vulnerable = state.snowball ? state.tick >= state.snowball.athletes[target.id].invulnerableUntil : !target.immunityTicks;
    const earliest = (arcs: Arc[]) => arcs.reduce<Arc | null>((a, b) => !a || b.hitIn < a.hitIn ? b : a, null);
    return {
      activeTick, tick: state.tick, target: target.id, vulnerable,
      visible: enemies.filter(a => sees(a, target)).length,
      loaded: currentlyLoaded.length, allReady: allReady.length,
      firstLoaded: earliest(currentlyLoaded), firstAllReady: earliest(allReady),
    };
  });
}
