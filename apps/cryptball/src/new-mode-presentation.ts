import { observedSnowballMap } from "./snowball-map-view";
import type { ControlDevice } from "./opening-guide";
import { isSnowballSport } from "../sim/sports-spec";
import { TEAMS } from "../sim/team-identities";
import type { CryptballEvent, Observation, SportId } from './contract';
import { SNOWBALL_DUCK_HEIGHT, SNOWBALL_GATHER_TICKS, SNOWBALL_STANDING_HEIGHT } from '../sim/modes/snowball/spec';
import { coverContact } from "../sim/modes/snowball/geometry";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { snowballInputState, snowballTraversalAction } from "./snowball-input";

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

export type SnowballGuide = Readonly<{ launches: number; retryPack: boolean; repacked: boolean }>;
type SnowballControls = {
  device: ControlDevice;
  leftHanded?: boolean;
  mouse?: boolean;
};

const freshGuide: SnowballGuide = { launches: 0, retryPack: false, repacked: false };

export class SnowballPossessionGuide {
  private guide = freshGuide;
  private lastLaunchTick = 0;
  private cursor?: { id: string; sport: SportId; round?: number; tick: number; packing: boolean };

  reset() {
    this.cursor = undefined;
    this.guide = freshGuide;
    this.lastLaunchTick = 0;
  }

  update(state: Observation | null, events: readonly CryptballEvent[]): SnowballGuide {
    // A pause or a neutral input frame can temporarily hide the same seat.
    if (!state) return this.guide;
    const action = snowballInputState(state);
    if (!action.live) return this.guide;
    const { controlledId: id, sportId: sport, tick } = state;
    const { packing, held } = action;
    const round = state.dodge?.round;
    const last = this.cursor;
    this.cursor = { id, sport, round, tick, packing };
    if (!last || last.id !== id || last.sport !== sport || last.round !== round || tick < last.tick) {
      this.lastLaunchTick = tick;
      return this.guide = freshGuide;
    }

    let launches = this.guide.launches;
    if (events.length && launches < 2) {
      const kind = sport === "snowball" ? "snowball-throw" : "dodge-throw";
      const launchTicks = new Set(events.filter(event => event.type === kind && event.playerId === id &&
        event.predicted !== true && event.tick > this.lastLaunchTick && event.tick <= tick).map(event => event.tick));
      for (const launchTick of launchTicks) this.lastLaunchTick = Math.max(this.lastLaunchTick, launchTick);
      launches = Math.min(2, launches + launchTicks.size);
    }
    this.guide = {
      launches,
      retryPack: held ? false : this.guide.retryPack || (last.packing && !packing),
      repacked: held && (last.packing || this.guide.repacked || this.guide.launches > 0),
    };
    return this.guide;
  }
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
  if (coverContact(player, muzzle, height, undefined, height, observedSnowballMap(state))) return "Blocked";
  return action.ducking ? "Low shot" : action.charging ? "Release" : "Ready";
}

function snowballPossessionStatus(s: Observation, recovering: boolean, controls: SnowballControls, guide: SnowballGuide) {
  const action = snowballInputState(s);
  if (!action.live || !action.player) return "";
  if (action.player.slideTicks) {
    const { traverse, snowMove } = action.player;
    if (traverse) return `${snowballTraversalAction(traverse.id, observedSnowballMap(s)).toUpperCase()}ING`;
    return snowMove === "slide" ? "SLIDING" : snowMove ? "JUMPING" : "DIVING";
  }
  if (action.interrupted || recovering || action.player.actionReady > s.tick) return "RECOVERING";
  if (action.packing) {
    const until = s.snowball?.athletes[s.controlledId].actionEnd ?? s.dodge!.athletes[s.controlledId].packUntil!;
    return `PACKING ${Math.floor(teamPackProgress(until, s.tick) * 100)}%`;
  }
  if (action.committed) return "WINDUP";
  if (action.charging) return "RELEASE TO THROW";

  const half = controls.leftHanded ? "LEFT" : "RIGHT";
  const primary = controls.device === "touch" ? `TAP ${half}`
    : controls.device === "gamepad" ? "TAP RT" : controls.mouse ? "CLICK" : "TAP J";
  if (!action.held) return guide.launches >= 2 && !guide.retryPack
    ? "EMPTY" : `EMPTY · STOP · ${primary} TO PACK`;
  if (guide.launches >= 2) return "PACKED";
  if (guide.repacked) return `${primary} AGAIN TO THROW`;
  if (controls.device === "touch") return `${half} SIDE · DRAG TO AIM · TAP TO THROW`;
  const aim = controls.device === "gamepad" ? "RIGHT STICK AIMS" : controls.mouse ? "MOUSE AIMS" : "FACE YOUR TARGET";
  return `${aim} · ${primary} TO THROW`;
}

export function modeStatus(s: Observation, device: ControlDevice = "keyboard", recovering = false,
  guide: SnowballGuide = freshGuide, options: Omit<SnowballControls, "device"> = {}) {
  const touch = device === "touch";
  if (s.snowball) {
    const mine = s.snowball.athletes[s.controlledId];
    if (!mine) return "";
    if (!mine.health) return "OUT · SPECTATING";
    if (s.phase === "ready") return `THROWS IN ${Math.max(1, Math.ceil(s.phaseTicks / 60))}`;
    return snowballPossessionStatus(s, recovering, { device, ...options }, guide);
  }
  if (s.dodge) {
    const d = s.dodge, mine = d.athletes[s.controlledId];
    const winterTeams = s.sportId === 'snowball-teams';
    if (!winterTeams && !mine?.lives) return touch ? 'OUT · TAP AN ALLY RING TO SWITCH' : 'OUT · Q switches to an eligible surviving ally';
    if (d.subphase === 'countdown') {
      const label = `ROUND ${d.round}`;
      return `${label} · THROWS IN ${Math.max(1, Math.ceil(s.phaseTicks / 60))}`;
    }
    if (d.subphase === 'round-end') return d.roundWinner === 'draw' ? 'DRAWN ROUND · REPLAYING' : `ROUND ${d.round} WON · ${winterTeams && d.roundWinner !== null ? TEAMS[s.teamIds[d.roundWinner]].name.toUpperCase() : d.roundWinner === 0 ? 'LEFT SIDE' : 'RIGHT SIDE'}`;
    if (!mine?.lives) return "OUT · WATCHING THIS ROUND";
    if (d.subphase === 'settling') return 'TIME · LAST LIVE THROW';
    if (d.subphase === 'sudden-death' && !winterTeams) return `SUDDEN DEATH · NEXT DING WINS · ${Math.ceil(d.suddenDeathTicks / 60)}s`;
    if (winterTeams) {
      const prefix = d.subphase === "sudden-death" ? "SUDDEN DEATH · " : "";
      return prefix + snowballPossessionStatus(s, recovering, { device, ...options }, guide);
    }
    const heldBall = d.balls.find(ball => !ball.retired && ball.mode.state === "held" && ball.mode.holderId === s.controlledId);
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
