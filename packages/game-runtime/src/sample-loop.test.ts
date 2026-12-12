import { describe, expect, it, vi } from 'vitest';
import { createSampleLoop } from './sample-loop';

function device() {
  const source = {
    buffer: null as AudioBuffer | null,
    loop: false,
    start: vi.fn(),
    stop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const context = {
    state: 'running',
    currentTime: 12,
    createBufferSource: vi.fn(() => source),
    createGain: vi.fn(() => gain),
  };
  const gain = {
    context,
    gain: { value: 1, setTargetAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const destination = { context } as unknown as AudioNode;
  const buffer = { duration: 4 } as AudioBuffer;
  return { context, destination, gain, source, buffer };
}

describe('sample loop', () => {
  it('can fade a decoded sample in and out without replacing it', async () => {
    const { destination, context, gain, source, buffer } = device();
    const rain = createSampleLoop();

    await expect(rain.start(destination, buffer, { gain: 0 })).resolves.toBe(true);
    expect(source.buffer).toBe(buffer);
    expect(source.loop).toBe(true);
    expect(source.start).toHaveBeenCalledWith(12, 0);
    expect(gain.gain.value).toBe(0);
    expect(source.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalledWith(destination);
    rain.setGain(.13, .3);
    context.currentTime++;
    rain.setGain(0, .3);
    expect(gain.gain.setTargetAtTime.mock.calls).toEqual([[.13, 12, .3], [0, 13, .3]]);
    expect(context.createBufferSource).toHaveBeenCalledOnce();
    expect(rain.active).toBe(true);

    rain.stop();
    rain.stop();
    expect(rain.active).toBe(false);
    expect(source.stop).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(gain.disconnect).toHaveBeenCalledOnce();
  });

  it('joins the device clock and never allows an older decode to overwrite a replacement', async () => {
    const { destination, context, source, buffer } = device();
    const loop = createSampleLoop();
    let finish!: (buffer: AudioBuffer) => void;
    const load = vi.fn((_signal: AbortSignal) => new Promise<AudioBuffer>(resolve => { finish = resolve; }));
    const stale = loop.start(destination, load);
    expect(loop.loading).toBe(true);

    await expect(loop.start(destination, buffer, { origin: 3 })).resolves.toBe(true);
    expect(load.mock.calls[0]![0].aborted).toBe(true);
    finish({ duration: 1 } as AudioBuffer);
    await expect(stale).resolves.toBe(false);
    expect(context.createBufferSource).toHaveBeenCalledOnce();
    expect(source.start).toHaveBeenCalledWith(12, 1);
    expect(loop.timing).toEqual({ startedAt: 12, offset: 1 });
  });

  it('ignores playback requests on a suspended device, including a decode already in flight', async () => {
    const { destination, context, source, buffer } = device();
    const loop = createSampleLoop();
    let finish!: (buffer: AudioBuffer) => void;
    const pending = loop.start(destination, () => new Promise(resolve => { finish = resolve; }));
    context.state = 'suspended';
    finish(buffer);
    await expect(pending).resolves.toBe(false);

    const load = vi.fn(async () => buffer);
    await expect(loop.start(destination, load)).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(source.start).not.toHaveBeenCalled();

    context.state = 'running';
    await expect(loop.start(destination, buffer, { origin: 15 })).resolves.toBe(true);
    expect(source.start).toHaveBeenCalledWith(15, 0);
  });

  it('disconnects a failed graph and remains available for retry', async () => {
    const { destination, gain, source, buffer } = device();
    const loop = createSampleLoop();
    source.start.mockImplementationOnce(() => { throw new Error('Device error'); });
    await expect(loop.start(destination, buffer)).rejects.toThrow('Device error');
    expect(loop.active).toBe(false);
    expect(loop.loading).toBe(false);
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(gain.disconnect).toHaveBeenCalledOnce();
    await expect(loop.start(destination, buffer)).resolves.toBe(true);
  });
});
