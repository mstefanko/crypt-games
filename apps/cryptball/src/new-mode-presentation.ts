import type { ControlDevice } from "./opening-guide";
import { isSnowballSport } from "../sim/sports-spec";
import { TEAMS } from "../sim/team-identities";
import type { Observation, SportId } from './contract';
import { SNOWBALL_DUCK_HEIGHT, SNOWBALL_GATHER_TICKS, SNOWBALL_STANDING_HEIGHT } from '../sim/modes/snowball/spec';
import { coverContact } from "../sim/modes/snowball/geometry";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { snowballInputState } from "./snowball-input";

export const isNewMode = (sport: SportId) => sport === 'crypt-dodge' || sport === 'crypt-guardian' || isSnowballSport(sport);
export function guardianPose(s: Observation): string {
  const g = s.guardian;
  if (!g) return 'idle-a';
  if (g.outcome === 'victory') return 'defeat'; // Presenter owns the bounded cosmetic finale clock.
  if (g.staggerUntil > s.tick) return 'stun';
  if (g.elapsed < 30) return 'wake';
  if (g.transitionTicks > 0) return 'roar';
  const a = g.attack;
  if (!a) return Math.floor(s.tick / 24) % 2 ? 'idle-b' : 'idle-a';
  const ranged = a.kind === 'shot' || a.kind === 'fan';
  if (a.elapsed < a.timing.tell) return ranged ? a.locked ? 'ranged-aim' : 'ranged-tell' : 'melee-tell';
  if (a.elapsed >= a.timing.tell + a.timing.active) return ranged ? 'ranged-recover' : 'melee-recover';
  return ranged ? 'ranged-recoil' : a.kind === 'hook' || a.kind === 'sweep' ? 'sweep' : 'slam';
}
export function teamPackProgress(until: number, tick: number) {
  return Math.min(1, Math.max(0, 1 - (until - tick) / SNOWBALL_GATHER_TICKS));
}

function emptySnowballHint(device: ControlDevice) {
  return device === "touch" ? "STAND STILL · TAP ACTION HALF TO PACK"
    : device === "gamepad" ? "STAND STILL · A / RT / X TO PACK" : "STAND STILL · LEFT CLICK / J / E TO PACK";
}

export function snowballLocalStatus(state: Observation, recovering = false) {
  const action = snowballInputState(state);
  if (!action.live || !action.player) return "";
  if (action.interrupted) return "";
  if (action.packing) return "Packing";
  if (!action.held || action.committed) return "";
  const { player } = action;
  if (recovering || player.actionReady > state.tick) return "Recovering";
  const height = action.ducking ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
  const { muzzle } = snowballLaunch(player.heading, player.chargeTicks, 1);
  if (coverContact(player, muzzle, height)) return "Blocked";
  return action.ducking ? "Low shot" : action.charging ? "Release" : "Ready";
}

function snowballThrowHint(device: ControlDevice) {
  return device === "touch" ? "TAP TO THROW · HOLD TO CHARGE"
    : device === "gamepad" ? "A / RT · TAP TO THROW, HOLD TO CHARGE"
    : "LEFT CLICK / J · TAP TO THROW, HOLD TO CHARGE";
}

export function modeStatus(s: Observation, device: ControlDevice = "keyboard", recovering = false) {
  const touch = device === "touch";
  const player = s.players.find(p => p.id === s.controlledId);
  const diveStatus = player?.slideTicks ? "DIVING" : player?.slideRecovery ? "RECOVERING" : "";
  const reset = recovering || (player?.actionReady ?? 0) > s.tick;
  if (s.snowball) {
    const mine = s.snowball.athletes[s.controlledId];
    if (!mine) return "";
    if (!mine.health) return "OUT · SPECTATING";
    if (s.phase === "ready") return `THROWS IN ${Math.max(1, Math.ceil(s.phaseTicks / 60))}`;
    if (diveStatus) return diveStatus;
    if (mine.phase === "gather") {
      const progress = (s.tick - mine.actionStart) / Math.max(1, mine.actionEnd - mine.actionStart);
      return `PACKING ${Math.floor(Math.max(0, Math.min(1, progress)) * 100)}%`;
    }
    if (mine.phase === "throw") return "THROWING";
    if (reset && (mine.phase === "ready" || mine.phase === "charge")) return "RECOVERING";
    if (mine.phase === "charge") return "RELEASE TO THROW";
    if (mine.phase === "ready") return snowballThrowHint(device);
    return emptySnowballHint(device);
  }
  if (s.dodge) {
    const d = s.dodge, mine = d.athletes[s.controlledId];
    const winterTeams = s.sportId === 'snowball-teams';
    if (!winterTeams && !mine?.lives) return touch ? 'OUT · TAP AN ALLY RING TO SWITCH' : 'OUT · Q switches to an eligible surviving ally';
    if (d.subphase === 'countdown') {
      const player = winterTeams && s.players.find(p => p.id === s.controlledId);
      const label = winterTeams && player ? `YOU: ${TEAMS[s.teamIds[player.team]].name.toUpperCase()}` : `ROUND ${d.round}`;
      return `${label} · THROWS IN ${Math.max(1, Math.ceil(s.phaseTicks / 60))}`;
    }
    if (d.subphase === 'round-end') return d.roundWinner === 'draw' ? 'DRAWN ROUND · REPLAYING' : `ROUND ${d.round} WON · ${winterTeams && d.roundWinner !== null ? TEAMS[s.teamIds[d.roundWinner]].name.toUpperCase() : d.roundWinner === 0 ? 'LEFT SIDE' : 'RIGHT SIDE'}`;
    if (!mine?.lives) return "OUT · WATCHING THIS ROUND";
    if (d.subphase === 'settling') return 'TIME · LAST LIVE THROW';
    if (d.subphase === 'sudden-death' && !winterTeams) return `SUDDEN DEATH · NEXT DING WINS · ${Math.ceil(d.suddenDeathTicks / 60)}s`;
    const heldBall = d.balls.find(ball => !ball.retired && ball.mode.state === "held" && ball.mode.holderId === s.controlledId);
    if (winterTeams) {
      const packUntil = mine.packUntil ?? 0;
      const prefix = d.subphase === "sudden-death" ? "SUDDEN DEATH · " : "";
      if (diveStatus) return prefix + diveStatus;
      if (packUntil > 0)
        return `${prefix}PACKING ${Math.floor(teamPackProgress(packUntil, s.tick) * 100)}%`;
      if (!heldBall) return prefix + emptySnowballHint(device);
      if (mine.pendingThrow) return prefix + "THROWING";
      if (reset) return prefix + "RECOVERING";
      if (player?.charging) return prefix + "RELEASE TO THROW";
      return `${prefix}PACKED · ${snowballThrowHint(device)}`;
    }
    const deadline = d.possessionDeadline;
    const possession = deadline > s.tick ? ` · POSSESSION ${Math.ceil((deadline - s.tick) / 60)}s` : "";
    return `${heldBall ? touch ? 'HOLD / RELEASE TO THROW · TAP TO PASS' : 'HOLD J / RELEASE TO THROW · K PASSES' : touch ? 'TAP TO CATCH · FLICK TO DIVE' : 'J CATCHES · SHIFT DIVES'}${possession}`;
  }
  if (s.guardian) {
    const g = s.guardian, mine = g.athletes[s.controlledId];
    if (mine?.status === 'out') return touch ? 'OUT · TAP AN ALLY RING TO SWITCH' : 'OUT · ONE REVIVE USED · Q switches to an eligible ally';
    if (mine?.status === 'down') return 'DOWN · AN ALLY CAN REVIVE YOU BY HOLDING NEAR YOUR SOUL';
    const reviving = Object.values(g.athletes).find(p => p.reviveBy === s.controlledId);
    if (reviving) return `REVIVING ${Math.floor(reviving.reviveTicks / 90 * 100)}% · KEEP HOLDING`;
    if (g.ballResetTicks) return 'ORB RETURN · CLEAR THE CENTER LANE';
    if (g.transitionTicks) return 'GUARDIAN ENRAGED · SECOND PATTERN AWAKENS';
    if (s.mode === 'practice' && g.attack) {
      const a = g.attack;
      return `${a.kind.toUpperCase()} · ${a.elapsed < a.timing.tell ? 'TELL' : a.elapsed < a.timing.tell + a.timing.active ? 'ATTACK' : 'RECOVERY'}`;
    }
    return g.orbs.some(orb=>orb.possessionId===s.controlledId) ? touch ? 'HOLD / RELEASE TO THROW · TAP TO PASS' : 'HOLD J / RELEASE TO THROW · K PASSES' : touch ? 'TAP / FLICK TO EVADE · HOLD TO CATCH · HOLD NEAR SOUL TO REVIVE' : 'J CATCHES · COLLECT LOOSE ORBS · SHIFT DIVES · HOLD K NEAR A SOUL TO REVIVE';
  }
  return '';
}

/** Warnings follow each authoritative orb, including an off-primary rebound. */
export function guardianDeflectionCues(s: Observation) {
  return s.guardian?.orbs.filter(orb=>orb.deflectUntil>s.tick).map(orb=>({id:orb.id,x:orb.ball.x,y:orb.ball.y,z:orb.ball.z,until:orb.deflectUntil})) ?? [];
}
/** The lifted maul visibly reaches the collision plane at contact. */
export function maulApproachLift(approach: number) {
  return 30*Math.sin(Math.max(0,Math.min(1,approach))*Math.PI);
}
