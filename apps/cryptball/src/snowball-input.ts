import { quantizeCommand } from "../protocol";
import { SNOWBALL_DEAD_ZONE } from "../sim/modes/snowball/spec";
import type { CommandFrame, Observation } from "./contract";
import { aimHeading, screenVectorToWorld, unprojectCourt } from "./projection";

type Point = { x: number; y: number };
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

export function canSnowballFake(state: Observation, online: boolean, command: CommandFrame = {}) {
  const input = snowballInputState(state);
  return !online && state.mode === "practice" && input.live && input.held && input.charging &&
    !input.committed && !input.interrupted && !input.ducking && !command.duckHeld && !command.slide &&
    !command.strikeReleased && !command.cancel;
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
  private sample = 0;
  private context?: string;

  reset() {
    this.held.clear();
    this.owner = this.aimSource = undefined;
    this.pressed = this.released = this.suppressed = false;
    this.cursor = this.mouseUp = this.previousPadAim = this.intentionalPadAim = undefined;
    this.context = undefined;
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
        if (this.suppressed) this.suppressed = false;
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

  disarmPrimary() {
    this.waitingForBallUntil = undefined;
    this.pressed = this.released = false;
    this.owner = undefined;
    this.mouseUp = undefined;
    this.suppressed = this.held.size > 0;
    this.clearPack();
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
  command(frame: CommandFrame, raw: Observation, confirmed: Observation, canControl: boolean, latched: boolean) {
    this.sample++;
    const state = snowballInputState(raw);
    const shown = raw === confirmed ? state : snowballInputState(confirmed);
    const context = JSON.stringify([raw.sportId, raw.controlledId, raw.dodge?.round, raw.dodge?.subphase,
      state.lives, shown.lives, state.live, shown.live]);
    const changed = this.context !== undefined && this.context !== context;
    this.context = context;
    const sameCourt = raw.controlledId === confirmed.controlledId &&
      raw.dodge?.round === confirmed.dodge?.round;
    if (changed || !sameCourt || !canControl || latched || !state.live || !shown.live || frame.cancel) {
      this.disarmPrimary();
      return { ...frame, pack: false };
    }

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
