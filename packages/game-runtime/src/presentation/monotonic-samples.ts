interface TimedSample<T> {
  readonly time: number;
  readonly value: T;
}

/** Small, ordered presentation history in a caller-selected time unit. */
export class MonotonicSampleBuffer<T> {
  private samples: TimedSample<T>[] = [];
  private cursor = -Infinity;

  constructor(private readonly capacity = 32) {
    if (!Number.isSafeInteger(capacity) || capacity < 2)
      throw new RangeError("Sample history capacity must be at least two");
  }

  get latest() {
    return this.samples.at(-1);
  }

  get time() {
    return this.cursor;
  }

  reset() {
    this.samples.length = 0;
    this.cursor = -Infinity;
  }

  push(time: number, value: T) {
    const latest = this.latest;
    if (!Number.isFinite(time) || (latest && time < latest.time)) return false;
    const sample = { time, value };
    if (time === latest?.time) this.samples[this.samples.length - 1] = sample;
    else this.samples.push(sample);
    if (this.samples.length > this.capacity) this.samples.shift();
    return true;
  }

  read(desired: number) {
    const latest = this.latest;
    if (!latest) return undefined;
    const target = Math.max(this.cursor, this.samples[0].time, Number.isFinite(desired) ? desired : this.cursor);
    const time = this.cursor = Math.min(target, latest.time);
    while (this.samples.length > 1 && this.samples[1].time <= time) this.samples.shift();
    const previous = this.samples[0];
    const next = this.samples[1] ?? previous;
    return {
      previous: previous.value,
      next: next.value,
      time,
      blend: previous === next ? 1 : (time - previous.time) / (next.time - previous.time),
      underrun: target > latest.time,
      caughtUp: time === latest.time,
    };
  }
}
