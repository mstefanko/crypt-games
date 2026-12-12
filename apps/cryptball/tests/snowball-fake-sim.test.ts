import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim";
import type { CommandFrame } from "../sim/contract";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import {
  SNOWBALL_FAKE_RESET_TICKS, SNOWBALL_THROW_TICKS,
} from "../sim/modes/snowball/spec";

const ids = ["player-0", "player-4"];
const press = { strikePressed: true, strikeHeld: true };
const tap = { strikePressed: true, strikeReleased: true };
const fake = { fake: true, strikeHeld: false };
type SnowballSport = "snowball" | "snowball-teams";

function fixture(sportId: SnowballSport, mode: "practice" | "match" = "practice") {
  const snowballActiveIds = sportId === "snowball" ? ids : [...ids, "player-1", "player-5"];
  const session = createCryptballSession({ mode, sportId, snowballActiveIds });
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })));
  while (session.getPhase() === "ready") session.stepParticipants();
  session.drainEvents();
  return session;
}

describe.each(["snowball", "snowball-teams"] as const)("%s fake simulation", sportId => {
  it("keeps charge-speed movement on the fake tick and replays the edge with its origin", () => {
    const session = fixture(sportId);
    const control = fixture(sportId);
    const replica = fixture(sportId);
    const id = ids[0];
    const player = (s = session) => s.observe().players.find(p => p.id === id)!;
    const step = (command: CommandFrame) => session.stepParticipants({ [id]: command });
    step(press);
    const checkpoint = session.capture();
    control.restore(checkpoint);
    replica.restore(checkpoint);
    const before = session.observe();
    const motion = { aim: 219, moveY: 1 };
    const origin = { epoch: 1, generation: 2, participantId: id, seq: 3 };
    const command = { ...fake, ...motion, origin };
    step(command);
    const tick = session.getTick();
    replica.stepParticipants({ [id]: command });
    control.stepParticipants({ [id]: { ...motion, strikeHeld: true } });
    expect(player()).toMatchObject({
      x: player(control).x, y: player(control).y, vy: player(control).vy, heading: 219,
      charging: false, chargeTicks: 0, actionReady: tick + SNOWBALL_FAKE_RESET_TICKS,
    });
    expect(player().vy).toBeGreaterThan(0);
    expect(player().chargeOrigin).toBeUndefined();
    const events = session.drainEvents();
    expect(events).toEqual([expect.objectContaining({
      type: "snowball-fake", playerId: id, heading: 219, tick,
      origin: { ...origin, eventKind: "snowball-fake", ordinal: 0 },
    })]);
    expect(replica.drainEvents()).toEqual(events);
    expect(replica.capture()).toEqual(session.capture());
    expect(session.observe().stats).toEqual(before.stats);
    if (sportId === "snowball") {
      expect(session.observe().snowball!.athletes[id]).toMatchObject({ phase: "ready", sequence: 0, charge: 0 });
      expect(session.observe().snowball!.shots).toEqual([]);
    } else {
      expect(session.observe().dodge).toMatchObject({ throwSerial: before.dodge!.throwSerial });
      expect(session.observe().dodge!.balls.map(b => b.mode.holderId)).toEqual(before.dodge!.balls.map(b => b.mode.holderId));
    }
    step(motion);
    expect(player().vy).toBeGreaterThan(player(control).vy);
  });

  it("accepts simultaneous fakes and launches a fresh tap exactly six ticks after the reset", () => {
    const session = fixture(sportId);
    const [a, b] = ids;
    session.stepParticipants({ [a]: press, [b]: press });
    session.stepParticipants({ [a]: fake, [b]: fake });
    const tick = session.getTick();
    expect(session.drainEvents().map(e => [e.type, e.playerId])).toEqual([
      ["snowball-fake", a], ["snowball-fake", b],
    ]);
    for (let i = 1; i < SNOWBALL_FAKE_RESET_TICKS - 1; i++)
      session.stepParticipants({ [b]: fake });
    session.stepParticipants({ [b]: press }); // T+11 is still locked.
    session.restore(JSON.parse(JSON.stringify(session.capture())));
    session.stepParticipants({ [a]: { ...tap, aim: 128 }, [b]: { strikeHeld: true } });
    expect(session.getTick()).toBe(tick + SNOWBALL_FAKE_RESET_TICKS);
    for (let i = 1; i < SNOWBALL_THROW_TICKS; i++)
      session.stepParticipants({ [a]: fake, [b]: { strikeHeld: true } });
    const throwType = sportId === "snowball" ? "snowball-throw" : "dodge-throw";
    expect(session.drainEvents().filter(e => e.type === throwType)).toEqual([]);
    session.stepParticipants({ [a]: fake, [b]: { strikeReleased: true } });
    expect(session.drainEvents().filter(e => e.type === throwType)).toEqual([
      expect.objectContaining({ playerId: a, tick: tick + SNOWBALL_FAKE_RESET_TICKS + SNOWBALL_THROW_TICKS }),
    ]);
    expect(session.observe().players.find(p => p.id === b)!.charging).toBe(false);
  });

  it.each([{ moveX: 1 }, { ...tap, aim: 128 }, press])(
    "silently drops an unresolved charge on %j",
    incoming => {
      const session = fixture(sportId);
      const id = ids[0];
      session.stepParticipants({ [id]: press });
      session.stepParticipants({ [id]: { strikeHeld: true } });
      session.stepParticipants({ [id]: incoming });
      expect(session.observe().players[0]).toMatchObject({
        charging: false, chargeTicks: 0, actionReady: session.getTick() + SNOWBALL_FAKE_RESET_TICKS,
      });
      session.stepParticipants({ [id]: { strikeReleased: true } });
      for (let i = 0; i < SNOWBALL_FAKE_RESET_TICKS; i++) session.stepParticipants();
      expect(session.drainEvents()).toEqual([]);
    },
  );

  it.each([
    { before: {}, during: { strikeReleased: true }, expected: "throw" },
    { before: { duckHeld: true }, during: {}, expected: "quiet" },
    { before: {}, during: { duckHeld: true }, expected: "quiet" },
    { before: {}, during: { slide: true }, expected: "slide" },
    { before: {}, during: { cancel: true }, expected: "quiet" },
  ])("keeps ordinary input precedence for $during after $before", ({ before, during, expected }) => {
    const session = fixture(sportId);
    const id = ids[0];
    session.stepParticipants({ [id]: { ...press, ...before } });
    session.stepParticipants({ [id]: { ...fake, ...during, aim: 128 } });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) session.stepParticipants();
    const events = session.drainEvents().map(e => e.type);
    expect(events).not.toContain("snowball-fake");
    if (expected === "throw") expect(events).toContain(sportId === "snowball" ? "snowball-throw" : "dodge-throw");
    else if (expected === "slide") expect(events).toContain("slide");
    else expect(events).toEqual([]);
  });

  it("ignores a fake without a charge and preserves a completed fake deadline through control changes", () => {
    const session = fixture(sportId);
    const id = ids[0];
    session.stepParticipants({ [id]: fake });
    expect(session.observe().players[0].actionReady).toBe(0);
    session.stepParticipants({ [id]: press });
    expect(session.observe().players[0].charging).toBe(true);
    expect(session.drainEvents()).toEqual([]);
    session.stepParticipants({ [id]: fake });
    const actionReady = session.getTick() + SNOWBALL_FAKE_RESET_TICKS;
    session.setParticipantActive(id, false);
    session.setParticipantActive(id, true);
    expect(session.observe().players[0].actionReady).toBe(actionReady);
    const invalid = session.capture();
    invalid.state.players[0].actionReady = actionReady + 1;
    expect(() => session.restore(invalid)).toThrow();
    session.stepParticipants({ [id]: press });
    expect(session.observe().players[0].charging).toBe(false);
  });

  it("ignores a conflicting fake edge when the primary remains held", () => {
    const session = fixture(sportId);
    const id = ids[0];
    session.stepParticipants({ [id]: { ...press, fake: true } });
    session.stepParticipants({ [id]: { strikeHeld: true, fake: true } });
    expect(session.observe().players[0]).toMatchObject({ charging: true, chargeTicks: 1, actionReady: 0 });
    expect(session.drainEvents()).toEqual([]);
  });

  it("suppresses the cue when the round clock expires", () => {
    const session = fixture(sportId, "match");
    const id = ids[0];
    session.stepParticipants({ [id]: press });
    const checkpoint = session.capture();
    const state = checkpoint.state;
    state.remainingTicks = 1;
    if (state.snowball) state.snowball.clock = 1;
    else {
      state.dodge!.subphase = "sudden-death";
      state.dodge!.suddenDeathTicks = 1;
      state.overtime = true;
    }
    session.restore(checkpoint);
    session.stepParticipants({ [id]: fake });
    expect(session.getPhase()).toBe(sportId === "snowball" ? "results" : "goal");
    expect(session.drainEvents().some(e => e.type === "snowball-fake")).toBe(false);
    if (sportId === "snowball-teams") {
      while (session.getPhase() === "goal") session.stepParticipants();
      expect(session.observe().players.every(p => p.actionReady === 0)).toBe(true);
    }
  });
});

it("accepts fakes during live Snowball Teams sudden death", () => {
  const session = fixture("snowball-teams", "match");
  const checkpoint = session.capture();
  const d = checkpoint.state.dodge!;
  d.subphase = "sudden-death";
  d.suddenDeathTicks = DODGE.suddenDeathTicks;
  checkpoint.state.remainingTicks = d.suddenDeathTicks;
  checkpoint.state.overtime = true;
  session.restore(checkpoint);
  session.stepParticipants({ [ids[0]]: press });
  session.stepParticipants({ [ids[0]]: fake });
  expect(session.observe().dodge!.subphase).toBe("sudden-death");
  expect(session.drainEvents().map(e => e.type)).toEqual(["snowball-fake"]);
});

it("rejects non-boolean fake flags and fake fields in other sports", () => {
  const session = fixture("snowball");
  expect(() => session.stepParticipants({ [ids[0]]: { fake: 1 as unknown as boolean } })).toThrow(/flag/);
  const dodge = createCryptballSession({ mode: "practice", sportId: "crypt-dodge" });
  expect(() => dodge.step({ fake: false })).toThrow(/Invalid command/);
});
