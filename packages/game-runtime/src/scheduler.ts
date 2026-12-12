import { FixedStepTimeline } from "./time-fixed-step.ts";

/** The browser player executes up to five ticks before pausing on unresolved debt. */
export class FixedScheduler {
  static readonly tickMs = 1000 / 60;
  private readonly timeline = new FixedStepTimeline(FixedScheduler.tickMs);
  paused = true;

  constructor(
    private readonly tick: () => void,
    private readonly onDebt: () => void,
  ) {}

  resume(): void {
    this.timeline.reset();
    this.paused = false;
  }

  pause(): void {
    this.paused = true;
    this.timeline.reset();
  }

  advance(now: number, rate = 1): number {
    if (this.paused) return 0;
    if (!Number.isFinite(now)) throw new Error("Invalid animation timestamp");
    if (!Number.isFinite(rate) || rate < 0.95 || rate > 1.05)
      throw new RangeError(
        "Clock rate must be within five percent of real time",
      );
    // Online clock alignment slews elapsed time, never the deterministic dt.
    this.timeline.addTime(now, rate);
    for (let count = 0; count < 5 && this.timeline.hasStep; count++) {
      this.tick();
      if (this.paused) return 0;
      this.timeline.takeStep();
    }
    if (this.timeline.hasStep) {
      this.pause();
      this.onDebt();
      return 0;
    }
    return this.timeline.fraction;
  }
}
