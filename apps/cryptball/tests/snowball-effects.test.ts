import { afterEach, describe, expect, it, vi } from "vitest";
import type { CryptballEvent } from "../sim/contract";
import { FIXED as F } from "../sim/rules";
import { createInitialState } from "../sim/session";
import { SnowballEffectMix } from "../src/snowball-effect-mix";
import { CryptballAudio } from "../src/audio";
import { eventCue } from "../src/audio-effects";

const device = vi.hoisted(() => ({
  time: 0,
  renders: [] as { patch: string; gain: number; pan: number }[],
}));
vi.mock("@onepage/music-web-audio", () => ({
  AudioEngine: class {
    isPlaying = false;
    activeVoiceCount = 0;
    get currentTime() { return device.time; }
    async enable() {}
    async play() { this.isPlaying = true; }
    setTrackGain() {}
    prepareMixCaptureTaps() {}
    readMixTaps() { return { preProtection: { context: { state: "running" } } }; }
    stop() { this.isPlaying = false; }
    async dispose() { this.stop(); }
  },
  renderPerformanceVoice(_context: unknown, _destination: unknown, patch: { id: string }, _pitch: number, _velocity: number, at: number, duration: number, gain: number, pan: number) {
    device.renders.push({ patch: patch.id, gain, pan });
    return { stop: vi.fn(), end: at + duration + .1 };
  },
}));

const local = "player-2";
const rival = "player-7";
const other = "player-5";

function fixture() {
  const state = createInitialState("practice", {}, "snowball", undefined, 7, [local, rival, other]);
  state.controlledId = local;
  for (const player of state.players) {
    player.x = player.id === local ? 80 * F : -50 * F;
    player.y = 0;
  }
  return state;
}

const event = (type: string, tick: number, counter: number, extras: Partial<CryptballEvent> = {}): CryptballEvent =>
  ({ type, tick, counter, epoch: 1, x: 0, y: 0, ...extras });

function collision(target: string, owner: string, out = false, tick = 10, x = 80 * F) {
  return [
    event("snowball-splat", tick, 1, { ownerId: owner, x: x + 7 * F, sequence: 4 }),
    event("snowball-hit", tick, 2, { ownerId: owner, playerId: target, x, health: out ? 0 : 1 }),
    ...(out ? [event("snowball-eliminated", tick, 3, { ownerId: owner, playerId: target, x })] : []),
  ];
}

const select = (mix: SnowballEffectMix, events: CryptballEvent[], listener: string | null = local) =>
  mix.select(fixture(), events.map(event => ({ event, key: String(event.counter) })), listener);

describe("snowball listening perspective", () => {
  it("replaces the splat and damage with a single knockout cue in either player's mix", () => {
    const events = collision(local, rival, true);
    for (const [listener, perspective] of [[local, "target"], [rival, "thrower"], [null, "remote"]] as const) {
      const chosen = select(new SnowballEffectMix(), [...events].reverse(), listener);
      expect(chosen.map(cue => [cue.event.type, cue.perspective])).toEqual([["snowball-eliminated", perspective]]);
    }
  });

  it("leaves another shot's cover impact eligible and compares contacts within each simulation tick", () => {
    const cover = event("snowball-splat", 10, 4, { ownerId: local, x: 72 * F, sequence: 3, coverId: "fence" });
    const events = [...collision(rival, local), cover];
    const chosen = select(new SnowballEffectMix(), events);
    expect(chosen.map(cue => cue.event.counter)).toEqual([2, 4]);
    const earlier = { ...events[0]!, tick: 9 };
    expect(select(new SnowballEffectMix(), [events[1]!, earlier]).map(cue => cue.event.counter)).toEqual([2, 1]);
  });

  it("keeps the local throw over an immediate splat from the same shot", () => {
    const shot = { playerId: local, ownerId: local, sequence: 4 };
    const events = [event("snowball-throw", 10, 1, shot), event("snowball-splat", 10, 2, { ownerId: local, sequence: 4 })];
    expect(select(new SnowballEffectMix(), events).map(cue => cue.event.type)).toEqual(["snowball-throw"]);
  });

  it("admits a remote knockout through recent arena noise and a local ready cue", () => {
    const mix = new SnowballEffectMix();
    select(mix, [event("snowball-throw", 10, 4, { playerId: rival })]);
    const ready = event("snowball-ready", 11, 5, { playerId: local });
    expect(select(mix, [ready, ...collision(rival, other, true, 11)]).map(cue => cue.event.type))
      .toEqual(["snowball-ready", "snowball-eliminated"]);
    expect(select(mix, collision(other, rival, true, 12))).toEqual([]);
  });

  it("limits remote bursts across deliveries and clears the budget between matches", () => {
    const mix = new SnowballEffectMix();
    const throwAt = (tick: number, x: number) => event("snowball-throw", tick, tick, { playerId: rival, ownerId: rival, x });
    const distant = throwAt(10, -160 * F);
    const near = throwAt(20, 75 * F);
    const first = select(mix, [distant, event("snowball-gather", 10, 8, { playerId: other })]);
    expect(first).toMatchObject([{ perspective: "remote", gain: .2, panX: -240 * F }]);
    expect(select(mix, [throwAt(17, 75 * F)])).toEqual([]);
    const next = select(mix, [near, throwAt(19, 75 * F)]);
    expect(next).toHaveLength(1);
    expect(next[0]!.gain).toBeGreaterThan(first[0]!.gain);
    mix.reset();
    expect(select(mix, [distant])).toHaveLength(1);
  });
});

it("uses the snow step for both dives and powder for a protected team contact", () => {
  for (const sportId of ["snowball", "snowball-teams"] as const)
    expect(eventCue(event("slide", 10, 1), sportId)?.voices.map(voice => voice.patch.id)).toEqual(["snow-step"]);
  expect(eventCue(event("snow-splat", 10, 1, { contact: "body" }), "snowball-teams")?.voices.map(voice => voice.patch.id))
    .toEqual(["snow-powder"]);
  expect(eventCue(event("snow-splat", 10, 1, { contact: "body", playerId: local }), "snowball-teams")).toBeNull();
});

describe("snowball game audio", () => {
  let audio: CryptballAudio | undefined;
  afterEach(async () => {
    await audio?.engine.dispose();
    device.renders.length = 0;
    device.time = 0;
  });

  async function start() {
    audio = new CryptballAudio(() => {});
    await audio.engine.unlock();
    await audio.engine.resume();
    return audio;
  }

  it("plays delayed authoritative local feedback once and accepts counters again on reset", async () => {
    const audio = await start();
    const state = fixture();
    state.tick = 100;
    audio.tick(state, [], true);
    const events = collision(local, rival, true, 96);
    audio.tick(state, events, true);
    expect(device.renders.map(render => [render.patch, render.pan])).toEqual([["snow-powder", 0], ["snow-thump", 0]]);
    audio.tick(state, events, true);
    expect(device.renders).toHaveLength(2);
    audio.resetMatch();
    audio.tick(state, events, true);
    expect(device.renders).toHaveLength(4);
  });

  it("accepts remote activity after an authoritative tick rewind", async () => {
    const audio = await start();
    const state = fixture();
    for (const tick of [100, 10]) {
      state.tick = tick;
      audio.tick(state, [event("snowball-throw", tick, tick, { playerId: rival })], true);
    }
    expect(device.renders.map(render => render.patch)).toEqual(["snow-whoosh", "snow-whoosh"]);
  });

  it("uses arena perspective for a spectator even with a populated controlledId", async () => {
    const audio = await start();
    const state = fixture();
    const events = [
      event("snowball-ready", 30, 1, { playerId: local, x: 80 * F }),
      event("snowball-throw", 30, 2, { playerId: local, ownerId: local, x: 80 * F }),
    ];
    audio.tick(state, events, true, null);
    expect(device.renders.map(render => render.patch)).toEqual(["snow-whoosh"]);
    const spectator = device.renders[0]!;
    expect(spectator.pan).toBeGreaterThan(0);
    device.time = 1;
    audio.tick(state, [event("snowball-throw", 31, 3, { playerId: local, ownerId: local, x: 80 * F })], true);
    expect(device.renders[1]!.gain).toBeGreaterThan(spectator.gain * 2);
    expect(device.renders[1]!.pan).toBe(0);
  });
});
