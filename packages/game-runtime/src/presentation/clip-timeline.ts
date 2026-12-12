export interface ClipTimeline {
  readonly ends: readonly number[];
  readonly duration: number;
}

/** Durations share a unit and may be fractional for phase-driven art. */
export function createClipTimeline(durations: Iterable<number>): ClipTimeline | undefined;
export function createClipTimeline<T>(frames: Iterable<T>, durationOf: (frame: T) => number): ClipTimeline | undefined;
export function createClipTimeline<T>(frames: Iterable<T>, durationOf?: (frame: T) => number): ClipTimeline | undefined {
  const ends: number[] = [];
  let duration = 0;
  for (const frame of frames) {
    const length = durationOf ? durationOf(frame) : frame as number;
    const end = duration + length;
    if (!Number.isFinite(end) || end <= duration) return undefined;
    ends.push(end);
    duration = end;
  }
  return ends.length ? { ends, duration } : undefined;
}

/** Reuse the time table without retaining discarded atlases. Legacy editors
 * can retime frames in place, so array identity alone is insufficient. */
export function clipTimelineCache<T>(durationOf: (frame: T) => number) {
  const cache = new WeakMap<readonly T[], ClipTimeline>();
  return (frames: readonly T[]): ClipTimeline | undefined => {
    const cached = cache.get(frames);
    if (cached && cached.ends.length === frames.length) {
      let elapsed = 0;
      let i = 0;
      for (; i < frames.length; i++) {
        elapsed += durationOf(frames[i]);
        if (elapsed !== cached.ends[i]) break;
      }
      if (i === frames.length) return cached;
    }
    const clip = createClipTimeline(frames, durationOf);
    if (clip) cache.set(frames, clip);
    return clip;
  };
}

/** Time-driven art floors elapsed ticks or milliseconds before sampling. */
export function sampleClipTime(clip: ClipTimeline, time: number, loop = true): number | undefined {
  if (!Number.isFinite(time)) return undefined;
  const tick = Math.floor(time);
  const local = loop ? ((tick % clip.duration) + clip.duration) % clip.duration : Math.max(0, tick);
  for (let i = 0; i < clip.ends.length; i++) if (local < clip.ends[i]) return i;
  return clip.ends.length - 1;
}

/** Continuous, clamped phase. An initial previousPhase of -1 includes the first frame's markers. */
export function sampleClipPhase(clip: ClipTimeline, phase: number, previousPhase = -1) {
  if (!Number.isFinite(phase)) return undefined;
  const current = Math.max(0, Math.min(1, phase));
  let index = 0;
  const entered: number[] = [];
  for (let i = 0; i < clip.ends.length; i++) {
    const start = i === 0 ? 0 : clip.ends[i - 1] / clip.duration;
    if (start > current) break;
    index = i;
    if (start > previousPhase) entered.push(i);
  }
  return { index, phase: current, entered };
}
