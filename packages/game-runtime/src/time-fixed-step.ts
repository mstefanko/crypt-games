/** Fixed-step accounting in milliseconds. The caller chooses when to stop, keep, or discard debt. */
export class FixedStepTimeline {
  private highWater: number | undefined;
  private debt = 0;

  constructor(readonly stepMs: number) {
    if (!Number.isFinite(stepMs) || stepMs <= 0)
      throw new RangeError("Invalid fixed step");
  }

  reset(): void {
    this.highWater = undefined;
    this.debt = 0;
  }

  addTime(now: number, rate = 1): void {
    if (!Number.isFinite(now)) throw new Error("Invalid animation timestamp");
    if (!Number.isFinite(rate) || rate <= 0)
      throw new RangeError("Invalid clock rate");
    if (this.highWater !== undefined) {
      if (now <= this.highWater) return;
      this.debt += (now - this.highWater) * rate;
    }
    this.highWater = now;
  }

  get hasStep(): boolean {
    return this.debt + Math.min(1e-7, this.stepMs * 1e-6) >= this.stepMs;
  }

  takeStep(): boolean {
    if (!this.hasStep) return false;
    this.debt -= this.stepMs;
    return true;
  }

  get fraction(): number {
    return Math.max(0, this.debt / this.stepMs);
  }
}
