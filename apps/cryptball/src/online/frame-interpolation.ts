import type { Observation } from "../contract";
import { FIXED } from "../../sim/rules";
import { SPORT_BALL_PROFILES } from "../../sim/sports-spec";
import { coverContact, snowballCanStand, type Point } from "../../sim/modes/snowball/geometry";
import { SNOW_BODY_RADIUS } from "../../sim/modes/snowball/spec";
import {
  applyPoses,
  extractPoses,
  sameGeneration,
  type EntityPose,
  type PoseFrame,
} from "./poses";

type HandoffCorrection = {
  started: readonly string[];
  ended: readonly string[];
  reset?: boolean;
};
type HandoffOffset = { offset: EntityPose; at: number; limit: number };
const STATIONARY_HANDOFF_LIMIT = 32 * FIXED;
// A moving controller can diverge farther during replay. Use half the
// 96-unit/s walking speed, expressed as fixed displacement per 60 Hz tick.
const MOVING_HANDOFF_MIN_SPEED = 48 * FIXED / 60;
const MOVING_HANDOFF_LIMIT = 56 * FIXED;
const HANDOFF_MINIMUM = FIXED;
const correctionDecay = (now: number, at: number) => Math.exp(-Math.max(0, now - at) / 65);

function clearBodyTravel(from: Point, to: Point) {
  return snowballCanStand(from) && snowballCanStand(to) &&
    !coverContact(from, { x: to.x - from.x, y: to.y - from.y }, 0, SNOW_BODY_RADIUS);
}

/** One render owner. Adjacent predicted ticks share a coherent timeline; never extrapolate. */
export class FrameInterpolation {
  private previous: PoseFrame | null = null;
  private current: PoseFrame | null = null;
  private source: Observation | null = null;
  private offsets = new Map<string, EntityPose>();
  private handoffOffsets = new Map<string, HandoffOffset>();
  private lastDrawn: Map<string, EntityPose> | null = null;
  private correctedAt = 0;
  private identity: string | number | undefined;
  private time = 0;
  reset() {
    this.previous = null;
    this.current = null;
    this.source = null;
    this.offsets.clear();
    this.resetHandoffs();
    this.identity = undefined;
    this.time = 0;
  }
  resetHandoffs() {
    this.handoffOffsets.clear();
    this.lastDrawn = null;
  }
  capture(state: Observation) {
    const next = extractPoses(state);
    if (
      !this.current ||
      next.key !== this.current.key ||
      next.tick < this.current.tick ||
      next.tick > this.current.tick + 1
    ) {
      this.previous = next;
      this.offsets.clear();
      this.resetHandoffs();
    } else if (next.tick > this.current.tick) this.previous = this.current;
    this.current = next;
    this.source = state;
  }
  /** Reconciliation inputs must represent the same simulated tick, never the last displayed pose. */
  correct(
    before: Observation,
    after: Observation,
    now: number,
    identity: string | number,
    reset = false,
    handoff?: HandoffCorrection,
  ) {
    const a = extractPoses(before),
      b = extractPoses(after);
    const decay = correctionDecay(now, this.correctedAt),
      old = this.offsets,
      oldHandoffs = this.handoffOffsets;
    this.offsets = new Map();
    this.handoffOffsets = new Map();
    this.correctedAt = now;
    const continuous =
      !reset &&
      (this.identity === undefined || this.identity === identity) &&
      a.tick === b.tick &&
      a.key === b.key &&
      (!this.current || this.current.key === a.key);
    const handoffContinuous = continuous && !handoff?.reset && after.sportId === "snowball-teams" &&
      after.phase === "play" &&
      (!this.current || (this.current.tick <= a.tick && this.current.tick >= a.tick - 1));
    if (!handoffContinuous) this.lastDrawn = null;
    if (continuous) {
      for (const [id, next] of b.entities) {
        const previous = a.entities.get(id),
          oldOffset = old.get(id),
          offset =
            oldOffset && sameGeneration(oldOffset, next)
              ? oldOffset
              : undefined;
        if (!previous || !sameGeneration(previous, next)) continue;
        const x = previous.x - next.x + (offset?.x ?? 0) * decay,
          y = previous.y - next.y + (offset?.y ?? 0) * decay,
          z = previous.z - next.z + (offset?.z ?? 0) * decay;
        const playerId = handoffContinuous && id.startsWith("player:") ? id.slice(7) : "";
        if (playerId && playerId !== after.controlledId &&
            after.dodge!.athletes[playerId]?.lives > 0) {
          const started = handoff?.started.includes(playerId);
          const ended = handoff?.ended.includes(playerId);
          const carry = ended ? undefined : oldHandoffs.get(id);
          const weight = carry && sameGeneration(carry.offset, next)
            ? correctionDecay(now, carry.at) : 0;
          const carryX = (carry?.offset.x ?? 0) * weight;
          const carryY = (carry?.offset.y ?? 0) * weight;
          const hasTail = Math.hypot(carryX, carryY) > HANDOFF_MINIMUM;
          if (started || hasTail) {
            const motionLimit = previous.speed >= MOVING_HANDOFF_MIN_SPEED
              ? MOVING_HANDOFF_LIMIT : STATIONARY_HANDOFF_LIMIT;
            const limit = started ? motionLimit : carry!.limit;
            const correctionLimit = started ? motionLimit : 12 * FIXED;
            const dx = x + (hasTail ? carryX : 0);
            const dy = y + (hasTail ? carryY : 0);
            const span = Math.hypot(dx, dy);
            if (span > HANDOFF_MINIMUM && span <= limit &&
                Math.hypot(previous.x - next.x, previous.y - next.y) <= correctionLimit &&
                clearBodyTravel(previous, next) &&
                clearBodyTravel({ x: Math.round(next.x + dx), y: Math.round(next.y + dy) }, next)) {
              // Unchanged checkpoints leave the active offset on its original clock.
              this.handoffOffsets.set(id, hasTail && x === 0 && y === 0
                ? carry!
                : { offset: { ...next, x: dx, y: dy }, at: now, limit });
              continue;
            }
            if (started) continue;
          }
        }
        if (Math.hypot(x, y, z) <= 12 * 256)
          this.offsets.set(id, { ...next, x, y, z });
      }
    }
    this.identity = identity;
    // Rebase the adjacent sample by the same reconciliation delta. An exact
    // checkpoint must not erase the preceding tick at snapshot frequency.
    if (
      continuous &&
      this.current?.tick === a.tick &&
      this.previous?.key === a.key
    ) {
      const entities = new Map<string, EntityPose>();
      for (const [id, next] of b.entities) {
        const prior = this.previous.entities.get(id),
          oldPose = a.entities.get(id);
        entities.set(
          id,
          prior &&
            oldPose &&
            sameGeneration(prior, next) &&
            sameGeneration(oldPose, next)
            ? {
                ...prior,
                x: prior.x + next.x - oldPose.x,
                y: prior.y + next.y - oldPose.y,
                z: prior.z + next.z - oldPose.z,
              }
            : next,
        );
      }
      this.previous = { ...this.previous, entities };
    } else this.previous = b;
    this.current = b;
    this.source = after;
  }
  draw(state: Observation, now: number, alpha = 1): Observation {
    this.capture(state);
    return this.drawCaptured(state, now, alpha);
  }
  /** Host fast path: state is the detached observation just supplied to capture.
   * Reuse that compact pose rather than extracting it again during the same RAF. */
  drawCaptured(state: Observation, now: number, alpha = 1): Observation {
    if (now - this.time > 100 && this.time !== 0) this.reset();
    this.time = now;
    if (this.source !== state || this.current?.tick !== state.tick)
      this.capture(state);
    if (state.phase !== "play") return state;
    const a = this.previous!,
      b = this.current!,
      t = Math.max(0, Math.min(1, alpha)),
      decay = correctionDecay(now, this.correctedAt);
    const poses = new Map<string, EntityPose>();
    for (const [id, next] of b.entities) {
      const previous = a.entities.get(id),
        offset = this.offsets.get(id);
      const continuous =
        previous &&
        sameGeneration(previous, next) &&
        Math.hypot(
          previous.x - next.x,
          previous.y - next.y,
          previous.z - next.z,
        ) <= Math.max(12 * 256, previous.speed * 2, next.speed * 2);
      if (!continuous) this.offsets.delete(id);
      const mix = (key: "x" | "y" | "z") =>
        Math.round(
          (continuous
            ? previous[key] + (next[key] - previous[key]) * t
            : next[key]) +
            (continuous && offset && sameGeneration(offset, next)
              ? offset[key] * decay
              : 0),
        );
      const base = {
        ...next,
        x: mix("x"),
        y: mix("y"),
        z: Math.max(
          state.sportId === "rift-volley" && id.startsWith("ball:")
            ? SPORT_BALL_PROFILES["rift-volley"].radius * 256
            : 0,
          mix("z"),
        ),
      };
      const handoff = this.handoffOffsets.get(id);
      let drawn = base;
      if (handoff) {
        const weight = correctionDecay(now, handoff.at);
        const dx = handoff.offset.x * weight, dy = handoff.offset.y * weight;
        const candidate = { ...base, x: Math.round(base.x + dx), y: Math.round(base.y + dy) };
        const last = this.lastDrawn?.get(id);
        if (continuous && sameGeneration(handoff.offset, next) &&
            Math.hypot(dx, dy) > HANDOFF_MINIMUM && clearBodyTravel(candidate, base) &&
            (!last || clearBodyTravel(last, candidate))) drawn = candidate;
        else this.handoffOffsets.delete(id);
      }
      poses.set(id, drawn);
    }
    if (state.sportId === "snowball-teams") this.lastDrawn = poses;
    return applyPoses(state, poses);
  }
}
