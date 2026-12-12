import { MonotonicSampleBuffer } from "../../../../packages/game-runtime/src/presentation/monotonic-samples";
import { TICK_MS } from "../../protocol";
import type { Observation } from "../contract";
import { applyPoses, extractPoses, interpolatedSnowballAge, sameGeneration, type PoseFrame } from "./poses";

type Sample = { state: Observation; poses: PoseFrame; at: number };

/** Detached authoritative snapshots only. The covered court never consumes prediction. */
export class CoveredViewBuffer {
  private samples = new MonotonicSampleBuffer<Sample>();
  private identity = "";
  private delay = 100;
  private stalled = false;
  private underruns = 0;
  private anchorTick = 0;
  private anchorAt = 0;

  reset() {
    this.samples.reset();
    this.identity = "";
    this.delay = 100;
    this.stalled = false;
  }

  ingest(state: Observation, at: number, identity: string) {
    const poses = extractPoses(state), last = this.samples.latest?.value;
    if (identity !== this.identity || (last &&
      (poses.key !== last.poses.key || state.tick < last.state.tick))) this.reset();
    this.identity = identity;
    if (this.samples.latest?.time === state.tick) return;
    const latest = this.samples.latest?.value;
    if (!latest || at - latest.at > 1000) {
      this.anchorTick = state.tick;
      this.anchorAt = at;
      this.samples.reset();
    }
    // Session observations are already detached from the simulation.
    this.samples.push(state.tick, { state, poses, at });
  }

  draw(now: number): { state: Observation; tick: number } | null {
    const desired = this.anchorTick + Math.max(0, now - this.anchorAt) / TICK_MS - this.delay / TICK_MS;
    const sample = this.samples.read(desired);
    if (!sample) return null;
    if (sample.underrun && !this.stalled) {
      this.underruns++;
      this.delay = Math.min(150, this.delay + 25);
      this.stalled = true;
    } else if (!sample.caughtUp) this.stalled = false;
    const { previous: a, next: b, blend: t, time: tick } = sample;
    if (sample.caughtUp) return { state: b.state, tick };
    const poses = new Map(a.poses.entities);
    for (const [id, previous] of poses) {
      const next = b.poses.entities.get(id);
      // Ownership/contact/life changes remain entirely on the older timeline
      // until the new authoritative sample is reached.
      if (!next || !sameGeneration(previous, next)) continue;
      const mix = (axis: "x" | "y" | "z") => Math.round(previous[axis] + (next[axis] - previous[axis]) * t);
      poses.set(id, { ...previous, x: mix("x"), y: mix("y"), z: mix("z"),
        snowballAge: interpolatedSnowballAge(previous, next, t) });
    }
    return { state: applyPoses(a.state, poses), tick };
  }

  get diagnostics() {
    return { coveredBufferUnderruns: this.underruns, coveredBufferDelayMs: this.delay,
      coveredBufferTick: Number.isFinite(this.samples.time) ? this.samples.time : -1 };
  }
}
