export type SampleLoopBuffer = AudioBuffer | ((signal: AbortSignal) => Promise<AudioBuffer>);

interface SampleLoopOptions {
  gain?: number;
  /** Absolute device time. Older origins join at the matching loop phase. */
  origin?: number;
  /** Recheck scene or transport ownership after asynchronous loading. */
  canStart?: () => boolean;
}

/** Owns one looping sample and its gain. The caller owns the context and transport. */
export function createSampleLoop() {
  let pending: AbortController | undefined;
  let voice: {
    source: AudioBufferSourceNode;
    gain: GainNode;
    startedAt: number;
    offset: number;
  } | undefined;

  function stop() {
    const load = pending;
    const playing = voice;
    pending = undefined;
    voice = undefined;
    load?.abort();
    if (!playing) return;
    try {
      playing.source.stop();
    } finally {
      playing.source.disconnect();
      playing.gain.disconnect();
    }
  }

  return {
    get active() { return voice !== undefined; },
    get loading() { return pending !== undefined; },
    get timing() { return voice && { startedAt: voice.startedAt, offset: voice.offset }; },
    /** Replaces the previous request. A cancelled load resolves false when it settles. */
    async start(destination: AudioNode, sample: SampleLoopBuffer, options: SampleLoopOptions = {}) {
      stop();
      const context = destination.context;
      if (context.state !== 'running') return false;
      const load = new AbortController();
      pending = load;
      try {
        const buffer = typeof sample === 'function' ? await sample(load.signal) : sample;
        if (load.signal.aborted || context.state !== 'running' || options.canStart?.() === false) return false;
        const gainValue = options.gain ?? 1;
        const origin = options.origin ?? context.currentTime;
        if (!Number.isFinite(gainValue) || gainValue < 0 || !Number.isFinite(origin) ||
            !Number.isFinite(buffer.duration) || buffer.duration <= 0) {
          throw new RangeError('Invalid loop gain, origin or buffer duration');
        }
        const startedAt = Math.max(origin, context.currentTime);
        const offset = (startedAt - origin) % buffer.duration;
        const gain = context.createGain();
        const source = context.createBufferSource();
        try {
          source.buffer = buffer;
          source.loop = true;
          gain.gain.value = gainValue;
          source.connect(gain);
          gain.connect(destination);
          source.start(startedAt, offset);
        } catch (error) {
          source.disconnect();
          gain.disconnect();
          throw error;
        }
        voice = { source, gain, startedAt, offset };
        return true;
      } catch (error) {
        if (load.signal.aborted) return false;
        throw error;
      } finally {
        if (pending === load) pending = undefined;
      }
    },
    setGain(target: number, timeConstant: number) {
      if (!voice) return;
      if (!Number.isFinite(target) || target < 0 || !Number.isFinite(timeConstant) || timeConstant <= 0) {
        throw new RangeError('Invalid loop gain target or time constant');
      }
      const { gain } = voice;
      gain.gain.setTargetAtTime(target, gain.context.currentTime, timeConstant);
    },
    stop,
  };
}
