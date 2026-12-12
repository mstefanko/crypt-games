import { quantizeCommand } from "../protocol";
import { canSnowballDive, snowballTraversal } from "../sim/modes/snowball/movement";
import { SNOWBALL_DEAD_ZONE, SNOWBALL_FAKE_RESET_TICKS } from "../sim/modes/snowball/spec";
import type { CommandFrame, Observation } from "./contract";
import { aimHeading, screenVectorToWorld, unprojectCourt } from "./projection";

type Point = { x: number; y: number };
export type SnowballTraversalCue = NonNullable<ReturnType<typeof snowballTraversal>> & { x: number };
type Source = "key" | "pointer" | "pad" | "touch";
type Strike = Pick<CommandFrame, "strikePressed" | "strikeHeld" | "strikeReleased">;
const PACK_INTENT_TICKS = 6;

export function snowballInputState(state: Observation) {
  const player = state.players.find(p => p.id === state.controlledId);
  const solo = state.snowball?.athletes[state.controlledId];
  const team = state.sportId === "snowball-teams" ? state.dodge?.athletes[state.controlledId] : undefined;
  const lives = solo?.health ?? team?.lives ?? 0;
  const held = solo ? ["ready", "charge", "throw"].includes(solo.phase)
    : !!team && !!state.dodge?.balls.some(b => !b.retired && b.mode.state === "held" && b.mode.holderId === state.controlledId);
  const packing = solo?.phase === "gather" || !!team?.packUntil;
  const committed = solo?.phase === "throw" || !!team?.pendingThrow;
  const live = !!(player && lives && state.phase === "play" && (solo ||
    team && (state.dodge?.subphase === "live" || state.dodge?.subphase === "sudden-death")));
  const interrupted = !!(player?.slideTicks || player?.slideRecovery || player?.staggerTicks ||
    (team?.downUntil ?? 0) > state.tick);
  return { player, lives, held, packing, committed, live, interrupted,
    ducking: !!(solo?.ducking || team?.ducking),
    charging: solo ? solo.phase === "charge" : !!player?.charging,
  };
}

export function snowballTraversalAction(id: SnowballTraversalCue["id"]) {
  return id === "yard-shed" ? "climb" : "vault";
}

export function snowballDiveAvailable(state: Observation, input = snowballInputState(state)) {
  const { player, live } = input;
  const tick = state.tick + 1;
  // Both winter modes decrement stun before accepting actions on this tick.
  const upcoming = player?.staggerTicks === 1 ? { ...player, staggerTicks: 0 } : player;
  return !!(upcoming && live && canSnowballDive(upcoming, tick) &&
    (state.dodge?.athletes[upcoming.id]?.downUntil ?? 0) <= tick);
}

export function snowballTraversalCue(state: Observation, movement: Pick<CommandFrame, "moveX" | "moveY">) {
  const input = snowballInputState(state);
  const { player } = input;
  if (!player || !snowballDiveAvailable(state, input)) return null;
  const move = quantizeCommand(movement);
  const path = snowballTraversal(player, move.moveX ?? 0, move.moveY ?? 0);
  return path && { ...path, x: player.x };
}

function sameAthleteAndRound(raw: Observation, confirmed: Observation) {
  return raw.sportId === confirmed.sportId && raw.controlledId === confirmed.controlledId &&
    raw.dodge?.round === confirmed.dodge?.round;
}

export function snowballPointerHeading(
  point: Point, player: Point, sport: Observation["sportId"],
  inverse: (point: Point) => Point, normalize: (point: Point) => Point,
) {
  const art = normalize(inverse(point));
  const world = unprojectCourt(art.x, art.y, sport);
  return aimHeading(world.x - player.x / 256, world.y - player.y / 256);
}

/** Owns one primary gesture across all held sources. Physical events can arrive
 * between ticks, so keep both edges of a quick tap and retain its aim owner. */
export class SnowballInput {
  private held = new Map<Source, Source>();
  private owner?: Source;
  private pressed = false;
  private released = false;
  private suppressed = false;
  private aimSource?: Source;
  private cursor?: Point;
  private mouseUp?: Point;
  private padHeading?: number;
  private previousPadAim?: Point;
  private intentionalPadAim?: Point;
  private touchHeading?: number;
  private waitingForBallUntil?: number;
  private pendingPack?: { expires: number; through: number };
  private fakeRequested = false;
  private fakeRecovery?: { sport: Observation["sportId"]; athlete: string; round?: number; until: number };
  private sample = 0;
  private context?: string;

  reset() {
    this.held.clear();
    this.owner = this.aimSource = undefined;
    this.pressed = this.released = this.suppressed = false;
    this.cursor = this.mouseUp = this.previousPadAim = this.intentionalPadAim = undefined;
    this.context = undefined;
    this.fakeRequested = false;
    this.fakeRecovery = undefined;
    this.waitingForBallUntil = undefined;
    this.padHeading = this.touchHeading = undefined;
    this.clearPack();
  }

  clearPack() { this.pendingPack = undefined; }

  pointer(point: Point) {
    this.cursor = point;
    this.aimSource = "pointer";
  }

  keyboardMove() {
    if (this.aimSource !== "pointer") this.aimSource = "key";
  }

  updatePadAim(point: Point, sport: Observation["sportId"]) {
    this.previousPadAim = point;
    if (!point.x && !point.y) {
      this.intentionalPadAim = undefined;
      return false;
    }
    const direction = screenVectorToWorld(point.x, point.y, sport);
    this.padHeading = aimHeading(direction.x, direction.y);
    const previous = this.intentionalPadAim;
    const intentional = !previous || Math.hypot(point.x - previous.x, point.y - previous.y) >= .08;
    if (intentional) {
      this.intentionalPadAim = point;
      this.aimSource = "pad";
    }
    return intentional;
  }

  touchAim(heading?: number) {
    this.touchHeading = heading;
    this.aimSource = "touch";
  }

  setPrimary(source: Source, held: boolean, point?: Point) {
    if (held) {
      if (this.held.has(source)) return;
      const aim = source === "key" && this.aimSource === "pointer" ? "pointer" : source;
      this.held.set(source, aim);
      if (source !== "key" || aim === "key") this.aimSource = aim;
      if (this.held.size !== 1 || this.released || this.suppressed) return;
      this.owner = aim;
      this.pressed = true;
    } else if (this.held.delete(source)) {
      if (source === "pointer" && point) {
        this.cursor = point;
        this.mouseUp = point;
      }
      if (this.held.size === 0) {
        if (this.suppressed) {
          this.suppressed = false;
          this.owner = undefined;
        }
        else this.released = true;
      }
    }
  }

  dropPad() {
    const mustCancel = this.owner === "pad" || this.held.size === 1 && this.held.has("pad");
    this.held.delete("pad");
    if (this.aimSource === "pad") this.aimSource = undefined;
    this.padHeading = this.previousPadAim = this.intentionalPadAim = undefined;
    this.clearPack();
    if (mustCancel) this.disarmPrimary();
    return mustCancel;
  }

  disarmPrimary(keepAim = false) {
    this.fakeRequested = false;
    this.waitingForBallUntil = undefined;
    this.pressed = this.released = false;
    if (!keepAim) this.owner = undefined;
    this.mouseUp = undefined;
    this.suppressed = this.held.size > 0;
    this.clearPack();
  }

  private inFakeRecovery(state: Observation, sample: number) {
    const recovery = this.fakeRecovery;
    return !!recovery && recovery.sport === state.sportId && recovery.athlete === state.controlledId &&
      recovery.round === state.dodge?.round && sample < recovery.until;
  }

  recovering(state: Observation) {
    return this.inFakeRecovery(state, this.sample) ||
      state.players.some(p => p.id === state.controlledId && p.actionReady > state.tick);
  }

  canFake(raw: Observation, confirmed: Observation | null, canControl: boolean, latched: boolean) {
    if (!confirmed || !canControl || latched || this.pressed || this.released || this.suppressed ||
        !sameAthleteAndRound(raw, confirmed) || this.recovering(raw)) return false;
    const input = snowballInputState(raw);
    const shown = raw === confirmed ? input : snowballInputState(confirmed);
    return input.charging && [input, shown].every(state =>
      state.live && state.held && !state.packing && !state.committed && !state.interrupted && !state.ducking);
  }

  requestFake(raw: Observation, confirmed: Observation | null, canControl: boolean, latched: boolean) {
    if (this.canFake(raw, confirmed, canControl, latched)) this.fakeRequested = true;
  }

  aim(pointerHeading: (point: Point) => number, facing: number) {
    const source = this.owner ?? this.aimSource;
    const cursor = this.mouseUp ?? this.cursor;
    if (source === "pointer" && cursor) return pointerHeading(cursor);
    if (source === "pad") {
      if (this.owner) return this.padHeading ?? facing;
      if (this.previousPadAim?.x || this.previousPadAim?.y) return this.padHeading;
    }
    if (source === "touch" && this.owner) return this.touchHeading ?? facing;
    return undefined;
  }

  /** Convert an empty-hand press to pack intent before it enters the scheduler.
   * Age on host ticks even when network allocation cannot advance prediction. */
  command(frame: CommandFrame, raw: Observation, confirmed: Observation, canControl: boolean, latched: boolean,
    fakeAuthority: Observation | null = confirmed): CommandFrame {
    this.sample++;
    const state = snowballInputState(raw);
    const shown = raw === confirmed ? state : snowballInputState(confirmed);
    const context = JSON.stringify([raw.sportId, raw.controlledId, raw.dodge?.round, raw.dodge?.subphase,
      state.lives, shown.lives, state.live, shown.live]);
    const changed = this.context !== undefined && this.context !== context;
    this.context = context;
    if (changed || !sameAthleteAndRound(raw, confirmed) || !canControl || latched || !state.live || !shown.live || frame.cancel) {
      this.disarmPrimary();
      return { ...frame, pack: false };
    }

    // Require a fresh primary gesture after a crossing, even if prediction
    // could not allocate the start command immediately.
    if (state.player?.traverse || shown.player?.traverse || (frame.slide && snowballTraversalCue(raw, frame))) {
      this.disarmPrimary();
      return { ...frame, duckHeld: false, pack: false, fake: false,
        strikePressed: false, strikeHeld: false, strikeReleased: false };
    }

    const fake = this.fakeRequested;
    this.fakeRequested = false;
    if (fake && !frame.duckHeld && !frame.slide && this.canFake(raw, fakeAuthority, canControl, latched)) {
      this.disarmPrimary(true);
      // Keep the local rearm delay even if the scheduler drops this edge.
      this.fakeRecovery = { sport: raw.sportId, athlete: raw.controlledId, round: raw.dodge?.round,
        until: this.sample + SNOWBALL_FAKE_RESET_TICKS };
      return { moveX: frame.moveX, moveY: frame.moveY, aim: frame.aim, strikeHeld: false, fake: true };
    }

    // The next command runs on the next simulation tick at the earliest.
    if (state.held && (this.inFakeRecovery(raw, this.sample) || (state.player?.actionReady ?? 0) > raw.tick + 1))
      this.disarmPrimary(true);

    // Teams shows a full packing meter until inventory is confirmed. Preserve
    // a new hold briefly across that boundary. Never queue a released tap,
    // reuse the original pack gesture or fire after a correction/interruption.
    const waiting = raw.sportId === "snowball-teams" && state.held && !state.committed &&
      !state.interrupted && !shown.interrupted && !frame.slide;
    if (this.pressed && waiting && !shown.held && shown.packing && !this.released &&
        confirmed.dodge?.athletes[raw.controlledId]?.packUntil === confirmed.tick) {
      this.waitingForBallUntil = this.sample + PACK_INTENT_TICKS;
    }
    if (this.waitingForBallUntil !== undefined) {
      if (!waiting || this.released || !this.held.size || this.sample > this.waitingForBallUntil ||
          (!shown.held && !shown.packing)) {
        this.disarmPrimary();
        return { ...frame, pack: false };
      }
      if (!shown.held) {
        this.pressed = false;
        return { ...frame, pack: false };
      }
      this.waitingForBallUntil = undefined;
      this.pressed = true;
    }

    const pressed = this.pressed;
    const released = this.released;
    const primary: Strike = {
      strikePressed: pressed,
      strikeReleased: released,
      strikeHeld: !this.suppressed && !released && this.held.size > 0,
    };
    this.pressed = this.released = false;
    this.mouseUp = undefined;
    if (released) {
      this.owner = undefined;
      const next = this.held.values().next().value;
      if (next) {
        this.owner = next;
        this.pressed = true;
      }
    }
    if (this.held.size === 0) this.suppressed = false;

    const validHand = state.held && shown.held && !state.committed && !state.interrupted && !shown.interrupted;
    const eligible = !state.held && !shown.held && !state.packing && !shown.packing &&
      !state.interrupted && !shown.interrupted && !frame.duckHeld && !frame.slide;
    let pack = false;
    if (!validHand && pressed && this.held.size && !released) this.disarmPrimary();
    if (!eligible) this.clearPack();
    else {
      const move = quantizeCommand(frame);
      const moving = Math.hypot(move.moveX ?? 0, move.moveY ?? 0) > SNOWBALL_DEAD_ZONE;
      if ((pressed || frame.pack) && moving)
        this.pendingPack = { expires: this.sample + PACK_INTENT_TICKS, through: raw.tick + PACK_INTENT_TICKS };
      const pending = this.pendingPack && this.sample <= this.pendingPack.expires && raw.tick <= this.pendingPack.through;
      if (!pending) this.clearPack();
      if (!moving && (pressed || frame.pack || pending)) {
        pack = true;
        this.clearPack();
      }
    }
    return { ...frame, ...(validHand && primary), pack };
  }
}
