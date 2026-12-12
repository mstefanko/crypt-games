/** Cosmetic scheduling for committed results. Consumers: card reveals, narrative checks,
 * arena feedback and settlement notices. Callbacks must never apply gameplay effects. */
export interface PresentationEvent {
  id: string;
  transactionId?: string | number;
  kind?: string;
  payload?: Readonly<Record<string, unknown>>;
  lane?: string;
  epoch?: number;
  /** Times must be finite so snapshots round-trip through JSON. */
  delay?: number;
  duration?: number;
  blocking?: boolean;
  blockable?: boolean;
  timeout?: number;
  condition?: () => boolean;
  run?: (skipped?: boolean) => void;
  ease?: (phase: number) => void;
  cancel?: () => void;
}
interface EventTiming {
  delay: number;
  duration: number;
}

export interface PresentationQueueSnapshot {
  epoch: number;
  paused: string[];
  seen: string[];
  pending: {
    id: string;
    time: number;
    started: boolean;
    timing?: EventTiming;
  }[];
}
interface Pending {
  event: PresentationEvent;
  time: number;
  started: boolean;
  timing?: EventTiming;
}

function effectiveTiming(
  event: PresentationEvent,
  speed: number,
): EventTiming | undefined {
  const rawDelay = event.delay ?? 0;
  const rawDuration = event.duration ?? 0;
  if (
    !Number.isFinite(speed) ||
    !Number.isFinite(rawDelay) ||
    !Number.isFinite(rawDuration) ||
    (event.timeout !== undefined && !Number.isFinite(event.timeout))
  )
    return;
  const scale = Math.max(0.1, speed);
  const delay = Math.max(0, rawDelay) / scale;
  const duration = Math.max(0, rawDuration) / scale;
  if (!Number.isFinite(delay) || !Number.isFinite(duration)) return;
  return { delay, duration };
}

export class PresentationQueue {
  private queue: Pending[] = [];
  private batch?: Set<Pending>;
  private seen = new Set<string>();
  private paused = new Set<string>();
  private epoch = 0;
  private disposing = false;

  constructor(readonly capacity = 256) {
    if (!Number.isSafeInteger(capacity) || capacity < 0)
      throw new RangeError("Invalid presentation queue capacity");
  }
  enqueue(event: PresentationEvent, speed = 1): boolean {
    if (
      this.disposing ||
      typeof event.id !== "string" ||
      this.seen.has(event.id) ||
      (event.epoch !== undefined && event.epoch !== this.epoch) ||
      this.queue.length + (this.batch?.size ?? 0) >= this.capacity ||
      this.pending().some((item) => item.event.id === event.id)
    )
      return false;
    const timing = effectiveTiming(event, speed);
    if (!timing) return false;
    const adjusted =
      timing.delay !== Math.max(0, event.delay ?? 0) ||
      timing.duration !== Math.max(0, event.duration ?? 0);
    this.seen.add(event.id);
    if (this.seen.size > 4096)
      this.seen.delete(this.seen.values().next().value!);
    this.queue.push({
      event: { ...event, ...timing },
      time: 0,
      started: false,
      timing: adjusted ? timing : undefined,
    });
    return true;
  }

  private pending(): Pending[] {
    return this.batch ? [...this.batch, ...this.queue] : this.queue;
  }

  private dispatch(visit: (item: Pending, batch: Set<Pending>) => void) {
    // Reentrant dispatch leaves callback-created work for the next update or fast-forward.
    if (this.batch) return;
    const batch = new Set(this.queue);
    this.queue = [];
    this.batch = batch;
    try {
      for (const item of batch) visit(item, batch);
    } finally {
      this.queue = this.pending();
      this.batch = undefined;
    }
  }

  pause(lane = "*") {
    this.paused.add(lane);
  }
  resume(lane = "*") {
    this.paused.delete(lane);
  }
  update(dt: number) {
    const blocked = new Set<string>();
    const elapsed = Math.max(0, Number.isFinite(dt) ? dt : 0);
    this.dispatch((item, batch) => {
      const e = item.event,
        lane = e.lane ?? "main";
      if (
        this.paused.has("*") ||
        this.paused.has(lane) ||
        (blocked.has(lane) && e.blockable !== false)
      )
        return;
      item.time = Math.min(Number.MAX_VALUE, item.time + elapsed);
      const ready = !e.condition || e.condition();
      if (!batch.has(item)) return;
      if (!ready && item.time >= (e.timeout ?? 5)) {
        batch.delete(item);
        e.cancel?.();
        return;
      }
      if (!ready || item.time < (e.delay ?? 0)) {
        if (e.blocking) blocked.add(lane);
        return;
      }
      if (!item.started) {
        item.started = true;
        e.run?.(false);
        if (!batch.has(item)) return;
      }
      const phase = Math.min(
        1,
        (item.time - (e.delay ?? 0)) / Math.max(0.00001, e.duration ?? 0),
      );
      e.ease?.(phase);
      if (phase >= 1) batch.delete(item);
      else if (e.blocking && batch.has(item)) blocked.add(lane);
    });
  }

  fastForward(lane?: string) {
    this.dispatch((item, batch) => {
      const { event } = item;
      if (lane && (event.lane ?? "main") !== lane) return;
      if (!item.started) {
        item.started = true;
        event.run?.(true);
        if (!batch.has(item)) return;
      }
      event.ease?.(1);
      batch.delete(item);
    });
  }
  snapshot(): PresentationQueueSnapshot {
    return {
      epoch: this.epoch,
      paused: [...this.paused],
      seen: [...this.seen],
      pending: this.pending().map(({ event, time, started, timing }) => ({
        id: event.id,
        time,
        started,
        ...(timing ? { timing: { ...timing } } : {}),
      })),
    };
  }
  /** Rebind descriptors from the committed trace; never serialize closures. */
  restore(
    snapshot: PresentationQueueSnapshot,
    descriptors: readonly PresentationEvent[],
  ) {
    if (this.disposing) return;
    const validated = readSnapshot(snapshot, Math.max(256, this.capacity));
    const byId = new Map(descriptors.map((event) => [event.id, event]));
    const restored = validated.pending
      .slice(0, this.capacity)
      .flatMap((item) => {
        const event = byId.get(item.id);
        if (!event) return [];
        const timing = item.timing ?? effectiveTiming(event, 1);
        if (!timing) throw Error("Invalid presentation event timing");
        return [
          {
            event: { ...event, ...timing },
            time: item.time,
            started: item.started,
            timing: item.timing,
          },
        ];
      });
    const previous = this.detachPending();
    this.epoch = validated.epoch;
    this.paused = new Set(validated.paused);
    this.seen = new Set(validated.seen);
    this.queue = restored;
    this.cancel(previous);
  }

  cancelEpoch(nextEpoch = this.epoch + 1) {
    if (!Number.isSafeInteger(nextEpoch) || nextEpoch < 0)
      throw new RangeError("Invalid presentation queue epoch");
    const previous = this.detachPending();
    this.seen.clear();
    this.epoch = nextEpoch;
    this.cancel(previous);
  }

  clear() {
    this.cancel(this.detachPending());
  }

  dispose() {
    if (this.disposing) return;
    this.disposing = true;
    try {
      this.clear();
    } finally {
      this.seen.clear();
      this.paused.clear();
      this.disposing = false;
    }
  }

  private detachPending(): Pending[] {
    const pending = this.pending();
    this.batch?.clear();
    this.queue = [];
    return pending;
  }

  private cancel(pending: Pending[]) {
    const errors: unknown[] = [];
    for (const { event } of pending) {
      try {
        event.cancel?.();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1)
      throw new AggregateError(
        errors,
        "Presentation event cancellation failed",
      );
  }
}

/** Detached serialized queue validation; descriptor callbacks are rebound separately. */
export function validatePresentationQueueSnapshot(
  value: unknown,
): PresentationQueueSnapshot {
  return readSnapshot(value, 256);
}

function readSnapshot(
  value: unknown,
  pendingLimit: number,
): PresentationQueueSnapshot {
  const q = structuredClone(value) as PresentationQueueSnapshot;
  const dense = (v: unknown): v is unknown[] =>
    Array.isArray(v) && Object.keys(v).length === v.length;
  if (
    !q ||
    !Number.isSafeInteger(q.epoch) ||
    q.epoch < 0 ||
    !dense(q.paused) ||
    q.paused.length > 256 ||
    !dense(q.seen) ||
    q.seen.length > 4096 ||
    !dense(q.pending) ||
    q.pending.length > pendingLimit ||
    q.paused.some((v) => typeof v !== "string") ||
    q.seen.some((v) => typeof v !== "string") ||
    new Set(q.paused).size !== q.paused.length ||
    new Set(q.seen).size !== q.seen.length ||
    q.pending.some(
      (v) =>
        !v ||
        typeof v.id !== "string" ||
        !Number.isFinite(v.time) ||
        v.time < 0 ||
        typeof v.started !== "boolean" ||
        (v.timing !== undefined &&
          (!v.timing ||
            !Number.isFinite(v.timing.delay) ||
            v.timing.delay < 0 ||
            !Number.isFinite(v.timing.duration) ||
            v.timing.duration < 0)),
    ) ||
    new Set(q.pending.map((v) => v.id)).size !== q.pending.length
  )
    throw Error("Invalid presentation queue checkpoint");
  return q;
}
