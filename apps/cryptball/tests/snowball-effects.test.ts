import { afterEach, describe, expect, it, vi } from "vitest";
import type { CryptballEvent } from "../sim/contract";
import { FIXED as F, aimHeading, RULES } from "../sim/rules";
import { createInitialState } from "../sim/session";
import { SNOW_HALF_LENGTH } from "../sim/modes/snowball/spec";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { SnowballEffectMix } from "../src/snowball-effect-mix";
import { snowballAudioEvent } from "../src/snowball-audio-events";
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

function fixture(sportId: "snowball" | "snowball-teams" = "snowball") {
  const state = createInitialState("practice", {}, sportId, undefined, 7);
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

const select = (mix: SnowballEffectMix, events: CryptballEvent[], listener: string | null = local, sportId: "snowball" | "snowball-teams" = "snowball") =>
  mix.select(fixture(sportId), events.map(event => ({ event: snowballAudioEvent(event, sportId)!, key: String(event.counter) })), listener);

describe("snowball listening perspective", () => {
  it("replaces the splat and damage with a single knockout cue in either player's mix", () => {
    const events = collision(local, rival, true);
    for (const [listener, perspective] of [[local, "target"], [rival, "thrower"], [null, "remote"]] as const) {
      const chosen = select(new SnowballEffectMix(), [...events].reverse(), listener);
      expect(chosen.map(cue => [cue.event.type, cue.perspective])).toEqual([["snowball-eliminated", perspective]]);
    }
  });

  it("leaves another shot's cover impact eligible and compares contacts within each simulation tick", () => {
    const cover = event("snowball-splat", 10, 4, { ownerId: local, x: 72 * F, sequence: 3, coverId: "yard-cabin" });
    const events = [...collision(rival, local), cover];
    const chosen = select(new SnowballEffectMix(), events);
    expect(chosen.map(cue => cue.event.counter)).toEqual([2, 4]);
    const earlier = { ...events[0]!, tick: 9 };
    expect(select(new SnowballEffectMix(), [events[1]!, earlier]).map(cue => cue.event.counter)).toEqual([2, 1]);
  });

  it("uses the terminal cue when a release is blocked at the muzzle", () => {
    const shot = { playerId: local, ownerId: local, sequence: 4 };
    const events = [event("snowball-throw", 10, 1, shot), event("snowball-splat", 10, 2, { ownerId: local, sequence: 4 })];
    expect(select(new SnowballEffectMix(), events).map(cue => cue.event.type)).toEqual(["snowball-splat"]);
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
    const distant = throwAt(10, (80 - SNOW_HALF_LENGTH) * F);
    const near = throwAt(20, 75 * F);
    const first = select(mix, [distant, event("snowball-gather", 10, 8, { playerId: other })]);
    expect(first).toMatchObject([{ perspective: "remote", gain: .2, panX: -SNOW_HALF_LENGTH * F }]);
    expect(select(mix, [throwAt(17, 75 * F)])).toEqual([]);
    const next = select(mix, [near, throwAt(19, 75 * F)]);
    expect(next).toHaveLength(1);
    expect(next[0]!.gain).toBeGreaterThan(first[0]!.gain);
    mix.reset();
    expect(select(mix, [distant])).toHaveLength(1);
  });

  it("uses the authoritative Teams launch serial for a later knockout after slot reuse", () => {
    const mix = new SnowballEffectMix();
    const earlier = { ballId: "ball-1", throwId: 14 };
    const later = { ballId: "ball-1", throwId: 15 };
    const choose = (events: CryptballEvent[]) => select(mix, events, local, "snowball-teams");
    choose([event("dodge-throw", 10, 1, { ...earlier, playerId: local })]);
    const contact = 66 * F;
    expect(choose([
      event("dodge-throw", 20, 5, { ...later, playerId: other }),
      event("dodge-out", 20, 4, { ballId: "ball-1", playerId: rival, x: 200 * F }),
      event("dodge-ding", 20, 3, { ...earlier, playerId: rival, x: contact, lives: 0 }),
      event("snow-splat", 20, 2, { ...earlier, playerId: rival, x: contact + 7 * F, contact: "body" }),
    ])).toMatchObject([{
      event: { type: "snowball-eliminated", ownerId: local, playerId: rival, x: contact },
      perspective: "thrower", panX: contact - 80 * F,
    }]);
  });

  it("does not give a nearby unrelated BR muzzle block the hit cue", () => {
    const blocked = { ownerId: local, sequence: 5 };
    const events = [
      ...collision(rival, local),
      event("snowball-throw", 10, 4, { ...blocked, playerId: local }),
      event("snowball-splat", 10, 5, { ...blocked, x: 82 * F }),
    ];
    expect(select(new SnowballEffectMix(), events).map(cue => cue.event.counter)).toEqual([2, 5]);
  });
});

it("uses the snow step for both dives and a neutral deflection for uncredited Teams body contacts", () => {
  for (const sportId of ["snowball", "snowball-teams"] as const)
    expect(eventCue(event("slide", 10, 1), sportId)?.voices.map(voice => voice.patch.id)).toEqual(["snow-step"]);
  expect(eventCue(event("snow-splat", 10, 1, { contact: "body" }), "snowball-teams")?.voices.map(voice => voice.patch.id))
    .toEqual(["snow-deflect"]);
  expect(eventCue(event("snow-splat", 10, 1, { contact: "body", playerId: local }), "snowball-teams")).toBeNull();
});

it("shares charged throw, wood and powder timbres while preserving other Dodge effects", () => {
  const heading = aimHeading(1, 1);
  const ids = (e: CryptballEvent, sport: Parameters<typeof eventCue>[1]) =>
    eventCue(e, sport)?.voices.map(voice => voice.patch.id);
  for (const charge of [0, 30]) {
    const { velocity } = snowballLaunch(heading, charge, RULES.hz);
    const expected = [charge ? "snow-charged-whoosh" : "snow-whoosh"];
    expect(ids(event("snowball-throw", 10, 1, { vx: velocity.x, vy: velocity.y }), "snowball")).toEqual(expected);
    expect(ids(event("dodge-throw", 10, 1, { charge }), "snowball-teams")).toEqual(expected);
  }
  for (const [sport, type] of [["snowball", "snowball-splat"], ["snowball-teams", "snow-splat"]] as const) {
    expect(ids(event(type, 11, 2, { coverId: "yard-cabin" }), sport)).toEqual(["snow-wood"]);
    expect(ids(event(type, 11, 2, { coverId: "yard-mound" }), sport)).toEqual(["snow-powder"]);
    expect(ids(event(type, 11, 2), sport)).toEqual(["snow-powder"]);
    expect(ids(event(type, 11, 2, { contact: "wall" }), sport)).toEqual(["snow-powder"]);
    expect(ids(event(type, 11, 2, { coverId: "yard-crib" }), sport)).toEqual(["snow-wood"]);
  }
  expect(ids(event("dodge-throw", 10, 1, { charge: 30 }), "crypt-dodge")).toEqual(["ball-strike"]);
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
    expect(device.renders.map(render => [render.patch, render.pan])).toEqual([["snow-thump", 0], ["snow-out", 0]]);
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

  it("pans the Teams throw with its heading, ignores predicted impacts and deduplicates authoritative ones", async () => {
    const audio = await start();
    const state = fixture("snowball-teams");
    const flight = { ballId: "ball-0", throwId: 3 };
    const launch = event("dodge-throw", 20, 1, { ...flight, playerId: local, heading: aimHeading(-1, 0), charge: 0 });
    const contact = event("snow-splat", 22, 2, { ...flight, playerId: rival, contact: "body", x: 37 * F });
    const hit = event("dodge-ding", 22, 3, { ...flight, playerId: rival, x: 30 * F, lives: 2 });
    audio.tick(state, [{ ...launch, predicted: true }, { ...hit, predicted: true }], true);
    expect(device.renders).toEqual([]);
    audio.tick(state, [launch], true);
    audio.tick(state, [contact, hit], true);
    audio.tick(state, [launch, contact, hit], true);
    expect(device.renders.map(render => render.patch)).toEqual(["snow-whoosh", "snow-thump"]);
    expect(device.renders.map(render => render.pan)).toEqual([-.25, -50 / 240]);
  });

  it("matches packing and visible local Battle Royale inventory without replaying receipts", async () => {
    const audio = await start();
    const state = fixture();
    const hand = state.snowball!.athletes[local]!;
    const origin = { epoch: 1, generation: 2, participantId: "local", seq: 4, eventKind: "snowball-gather", ordinal: 0 };
    const pack = event("snowball-gather", 10, 1, { playerId: local, origin });
    Object.assign(hand, { phase: "gather", actionEnd: 40 });
    state.tick = 10;
    audio.tick(state, [{ ...pack, predicted: true }], true);
    expect(device.renders[0]?.patch).toBe("snow-pack");
    state.tick = 39;
    audio.tick(state, [pack], true);
    hand.phase = "ready";
    state.tick++;
    audio.tick(state, [], true);
    expect(device.renders[1]?.patch).toBe("snow-ready");
    state.tick++;
    const shot = { ownerId: local, sequence: 4, spawnTick: 41, expiresTick: 60,
      launchX: 0, launchY: 0, x: 0, y: 0, vx: F, vy: 0, z: F };
    state.snowball!.shots.push(shot);
    audio.tick(state, [], true);
    expect(device.renders[2]?.patch).toBe("snow-whoosh");
    audio.tick(state, [event("snowball-ready", 42, 2, { playerId: local }),
      event("snowball-throw", 43, 3, { ...shot, playerId: local })], true);
    expect(device.renders).toHaveLength(3);
  });

  it("plays an admitted local slide once if confirmation also reaches audio", async () => {
    const audio = await start();
    const state = fixture();
    const origin = { epoch: 1, generation: 2, participantId: "local", seq: 3, eventKind: "slide", ordinal: 0 };
    const slide = event("slide", 21, 2, { playerId: local, origin });
    audio.tick(state, [{ ...slide, predicted: true }], true);
    audio.tick(state, [{ ...slide, counter: 10 }], true);
    expect(device.renders.map(render => render.patch)).toEqual(["snow-step"]);
  });
});
