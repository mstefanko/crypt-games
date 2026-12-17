import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  BUILD, PROTOCOL, decodeSnapshot, encodeSnapshot, heldCommand, MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS, NETWORK_LIMITS, validateInput, type InputPacket,
} from "../protocol";
import type { CommandFrame } from "../sim/contract";
import { SNOWBALL_APEX_HEIGHT } from "../sim/modes/snowball/spec";
import { SNOWBALL_SPRINT_SPEED } from "../sim/modes/snowball/movement";
import { RULES, FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { confirmedCombatPresentation } from "../src/online/confirmed-combat";
import { InputScheduler, replaySchedule } from "../src/online/input-scheduler";

describe.each(["snowball", "snowball-teams"] as const)("%s moving throws online", sportId => {
  function fixture() {
    const room = new MatchAuthority("moving-throw", false, sportId);
    for (let i = 0; i < room.capacity; i++) {
      room.join(`p${i}`, "Player");
      room.ready(`p${i}`);
    }
    room.start();
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) room.advance();
    const peer = room.peers.get("p0")!;
    const id = peer.playerId;
    const saved = room.session.capture();
    Object.assign(saved.state.players.find(p => p.id === id)!, { x: -180 * F, y: -62 * F });
    room.session.restore(saved);
    room.session.drainEvents();
    const outgoing = (seq: number, tick: number, command: CommandFrame): InputPacket => ({
      epoch: room.epoch, generation: peer.generation, revision: room.session.getControllerRevision("p0")!,
      seq, tick, command,
    });
    const player = () => room.session.observe().players.find(p => p.id === id)!;
    return { room, id, outgoing, player };
  }

  it("replays reordered timing from a late start, retains held input and launches once for all viewers", () => {
    const { room, id, player, outgoing } = fixture();
    const base = room.session.getTick();
    const start = outgoing(1, base, { jump: true, moveX: 1, aim: 128, strikePressed: true, strikeHeld: true, sprintHeld: true });
    expect(room.receive("p0", start)).toBe(true);
    const scheduled = room.snapshot("p0", []);
    expect(replaySchedule([start], scheduled.dispositions)[0].tick).toBe(base + 1);
    room.advance();

    const release = outgoing(2, base + 4, { moveX: -1, aim: 128, strikeReleased: true, sprintHeld: true });
    expect(room.receive("p0", release)).toBe(true);
    const during = decodeSnapshot(encodeSnapshot(room.snapshot("p0", [])));
    expect(during).toMatchObject({ build: BUILD, version: PROTOCOL });
    expect(during.remote.p0).toMatchObject({ moveX: 1, strikeHeld: true, sprintHeld: true });
    expect(during.remote.p0.jump).toBeUndefined();
    const sim = createCryptballSession({ sportId });
    sim.restore(during.checkpoint);
    const [replay] = replaySchedule([release], during.dispositions);
    let held = during.remote.p0;
    for (let tick = base + 2; tick <= base + 10; tick++) {
      const command = tick === replay.tick ? {
        ...replay.command,
        origin: { epoch: replay.epoch, generation: replay.generation, seq: replay.seq, participantId: "p0" },
      } : held;
      sim.stepParticipants({ ...during.remote, p0: command });
      held = heldCommand(command, sportId);
      room.advance();
      expect(sim.capture()).toEqual(room.session.capture());
    }
    expect(player()).toMatchObject({ snowMove: "jump", slideTicks: 14, slideHeading: 0, heading: 128 });
    const events = room.session.drainEvents();
    const launches = events.filter(e => e.playerId === id && (e.type === "snowball-throw" || e.type === "dodge-throw"));
    expect(launches).toEqual([expect.objectContaining({ tick: base + 10, origin: expect.objectContaining({ seq: 2 }) })]);
    const state = room.session.observe();
    expect(state.snowball?.shots.find(b => b.ownerId === id)?.z ??
      state.dodge?.balls.find(b => b.mode.passerId === id)?.physical.z).toBe(SNOWBALL_APEX_HEIGHT);
    for (const snapshot of [room.snapshot("p0", events), room.snapshot("p1", events), room.observerSnapshot(events)]) {
      const wire = decodeSnapshot(encodeSnapshot(snapshot));
      const restored = createCryptballSession({ sportId });
      restored.restore(wire.checkpoint);
      expect(restored.capture()).toEqual(room.session.capture());
      expect(wire.remote.p0?.strikeReleased).toBeUndefined();
      if (wire.observer) expect(wire.remote).toEqual({});
    }
    expect(room.receive("p0", release)).toBe(false);
    for (let i = 0; i < 12; i++) room.advance();
    expect(room.session.drainEvents().some(e => e.type === launches[0].type && e.playerId === id)).toBe(false);
  });

  it("holds sprint across empty packet slots and sheds it on old or expired releases", () => {
    const { room, outgoing, player } = fixture();
    const jog = { moveX: 1, aim: 128 };
    const sprint = { ...jog, sprintHeld: true };
    expect(validateInput(outgoing(1, room.session.getTick() + 1, sprint), "crypt-dodge")).toBeNull();
    const packet = outgoing(1, room.session.getTick() + 1, sprint);
    expect(validateInput({ ...packet, command: { ...sprint, sprintHeld: 1 } }, sportId)).toBeNull();
    expect(validateInput({ ...packet, command: { fake: true, sprintHeld: true } }, sportId)).toBeTruthy();

    expect(room.receive("p0", outgoing(1, room.session.getTick() + 1, sprint))).toBe(true);
    for (let i = 0; i < 3; i++) {
      room.advance();
      expect(player()).toMatchObject({ vx: SNOWBALL_SPRINT_SPEED, heading: 128, slideTicks: 0 });
    }
    const wire = decodeSnapshot(encodeSnapshot(room.snapshot("p1", [])));
    expect(wire.remote.p0).toMatchObject(sprint);
    expect(room.receive("p0", outgoing(2, room.session.getTick() + 1, jog))).toBe(true);
    room.advance();
    expect(player().vx).toBe(RULES.runSpeed);

    expect(room.receive("p0", outgoing(3, room.session.getTick() + 1, sprint))).toBe(true);
    room.advance();
    expect(player().vx).toBe(SNOWBALL_SPRINT_SPEED);
    for (let i = 0; i <= NETWORK_LIMITS.lateGraceTicks; i++) room.advance();
    expect(player().vx).toBe(SNOWBALL_SPRINT_SPEED);
    expect(room.receive("p0", outgoing(4, room.session.getTick() - NETWORK_LIMITS.lateGraceTicks, { ...jog, sprintHeld: false }))).toBe(false);
    room.advance();
    expect(player().vx).toBe(RULES.runSpeed);
    expect(room.snapshot("p1", []).remote.p0).toMatchObject({ ...jog, sprintHeld: false });
  });

  it("keeps the charge and queued throw when a rejected future frame releases sprint", () => {
    const { room, outgoing, player } = fixture();
    const tick = room.session.getTick();
    const charge = { moveX: 1, strikeHeld: true, sprintHeld: true };
    expect(room.receive("p0", outgoing(1, tick + 1, { ...charge, strikePressed: true }))).toBe(true);
    room.advance();
    expect(player().charging).toBe(true);
    expect(room.receive("p0", outgoing(2, tick + 3, { strikeReleased: true }))).toBe(true);
    expect(room.receive("p0", outgoing(3, tick + NETWORK_LIMITS.maxFutureTicks + 2, { ...charge, sprintHeld: false }))).toBe(false);
    room.advance();
    expect(player().charging).toBe(true);
    expect(room.snapshot("p1", []).remote.p0).toMatchObject({ strikeHeld: true, sprintHeld: false });
    room.advance();
    expect(player().charging).toBe(false);
    for (let i = 0; i < 6; i++) room.advance();
    expect(room.session.drainEvents().filter(event => event.playerId === player().id &&
      (event.type === "snowball-throw" || event.type === "dodge-throw"))).toHaveLength(1);
  });

  it("withholds a stop estimate while accelerating out of a slide", () => {
    const { room, outgoing, player } = fixture();
    const run = { moveX: 1, sprintHeld: true };
    expect(room.receive("p0", outgoing(1, room.session.getTick() + 1, { ...run, skid: true }))).toBe(true);
    for (let i = 0; i < 24; i++) room.advance();
    expect(room.receive("p0", outgoing(2, room.session.getTick() + 1, run))).toBe(true);
    room.advance();
    expect(player().slideRecovery).toBeGreaterThan(0);
    expect(room.receive("p0", outgoing(3, room.session.getTick() + 3, {}))).toBe(true);
    expect(room.snapshot("p1", []).snowStops).toBeUndefined();
  });

  it("draws exactly one ball across a late confirmation on the landing tick", () => {
    const { room, outgoing, id } = fixture();
    const base = room.session.getTick();
    expect(room.receive("p0", outgoing(1, base + 1, { jump: true, aim: 0 }))).toBe(true);
    for (let i = 0; i < 17; i++) room.advance();
    expect(room.receive("p0", outgoing(2, base + 18, {
      strikePressed: true, strikeReleased: true, aim: 0,
    }))).toBe(true);
    for (let i = 0; i < 6; i++) room.advance();
    const before = room.session.observe();
    expect(before.players.find(p => p.id === id)?.slideTicks).toBe(1);
    room.advance();
    const landing = room.session.observe();
    for (const authority of [before, landing]) {
      const view = confirmedCombatPresentation(landing, authority);
      const held = view.snowball ? Number(view.snowball.athletes[id].phase === "throw") :
        view.dodge!.balls.filter(b => b.mode.state === "held" && b.mode.holderId === id).length;
      const flying = view.snowball ? view.snowball.shots.filter(b => b.ownerId === id).length :
        view.dodge!.balls.filter(b => b.mode.state === "hostile-flight" && b.mode.passerId === id).length;
      expect(held + flying).toBe(1);
      if (authority === landing) expect(flying).toBe(1);
    }
  });

  it("replays a one-tick duck and confirms the hit when Duck is released during overlap", () => {
    const { room, outgoing, id } = fixture();
    const shooter = room.peers.get("p0")!;
    const [peerId, target] = [...room.peers].find(([key, peer]) =>
      key !== "p0" && (sportId === "snowball" || peer.team !== shooter.team))!;
    const saved = room.session.capture();
    for (const [i, p] of saved.state.players.entries()) {
      p.x = (p.id === id ? -225 : p.id === target.playerId ? -185 : 200 + (i % 2) * 16) * F;
      p.y = (p.id === id || p.id === target.playerId ? 69 : -65 + Math.floor(i / 2) * 16) * F;
    }
    room.session.restore(saved);
    const base = room.session.getTick();
    expect(room.receive("p0", outgoing(1, base + 1, {
      jump: true, aim: 0, strikePressed: true, strikeReleased: true,
    }))).toBe(true);
    for (let tick = 0; tick < 12; tick++) room.advance();
    room.session.drainEvents();
    const resumed = createCryptballSession({ sportId });
    const lives = (state: ReturnType<typeof resumed.observe>) =>
      state.snowball?.athletes[target.playerId].health ?? state.dodge!.athletes[target.playerId].lives;
    const start = decodeSnapshot(encodeSnapshot(room.snapshot(peerId, [])));
    resumed.restore(start.checkpoint);
    const initialLives = lives(resumed.observe());
    for (const [i, duckHeld] of [true, false].entries()) {
      const packet = {
        epoch: room.epoch, generation: target.generation, revision: room.session.getControllerRevision(peerId)!,
        seq: i + 1, tick: base + 13 + i, command: { duckHeld },
      };
      expect(room.receive(peerId, packet)).toBe(true);
      const wire = decodeSnapshot(encodeSnapshot(room.snapshot(peerId, [])));
      const [replay] = replaySchedule([packet], wire.dispositions);
      const before = resumed.observe();
      resumed.stepParticipants({
        ...wire.remote, [peerId]: {
          ...replay.command, origin: { epoch: replay.epoch, generation: replay.generation, seq: replay.seq, participantId: peerId },
        },
      });
      room.advance();
      const events = room.session.drainEvents();
      const confirmed = room.session.observe();
      expect(resumed.capture()).toEqual(room.session.capture());
      expect(lives(confirmedCombatPresentation(resumed.observe(), before))).toBe(initialLives);
      expect(lives(confirmedCombatPresentation(resumed.observe(), confirmed))).toBe(initialLives - i);
      const hits = events.filter(e => e.type === "snowball-hit" || e.type === "dodge-ding");
      expect(hits).toHaveLength(i);
      if (i) expect(hits[0]).toMatchObject({ playerId: target.playerId, tick: packet.tick });
    }
  });

  it("consumes an accepted release reassigned past the combo window without launching later", () => {
    const { room, outgoing, player } = fixture();
    const base = room.session.getTick();
    expect(room.receive("p0", outgoing(1, base + 1, { skid: true, aim: 0, strikePressed: true, strikeHeld: true }))).toBe(true);
    room.advance();
    for (let i = 2; i < 18; i++) {
      expect(room.receive("p0", outgoing(i, base + i, { strikeHeld: true }))).toBe(true);
      room.advance();
    }
    expect(player().charging).toBe(true);
    room.advance();
    expect(player()).toMatchObject({ snowMove: "slide", slideTicks: 6, charging: false, chargeTicks: 0 });
    expect(room.receive("p0", outgoing(18, base + 18, { strikeReleased: true, aim: 0 }))).toBe(true);
    expect(room.snapshot("p0", []).dispositions).toContainEqual(expect.objectContaining({
      seq: 18, status: "accepted", executionTick: base + 19,
    }));
    for (let i = 0; i < 33; i++) room.advance();
    expect(room.session.drainEvents().some(e => e.type === "snowball-throw" || e.type === "dodge-throw")).toBe(false);
  });
});

it("rejects a pre-height client before it can join a Snowball authority", async () => {
  const { CryptballRoom } = await import("../../cryptball-server/src/room");
  const sportId = "snowball";
  const room = Object.assign(Object.create(CryptballRoom.prototype), {
    authority: new MatchAuthority("height-identity", false, sportId),
  });
  const previousBuild = "cryptball-v1-7d247fbf9033b21a12989605";
  expect(() => room.onAuth({}, { build: previousBuild, protocol: PROTOCOL, sportId }))
    .toThrow("Refresh or retry matchmaking");
  expect(room.onAuth({}, { build: BUILD, protocol: PROTOCOL, sportId })).toBe(true);
});

it("rejects conflicting Snowball move edges, fake with movement and new flags in other sports", () => {
  const packet = { epoch: 1, generation: 1, revision: 0, seq: 1, tick: 1 };
  for (const sport of ["snowball", "snowball-teams"] as const) {
    for (const command of [
      { slide: true, skid: true }, { jump: true, skid: true }, { jump: true, slide: true },
      { fake: true, jump: true }, { skid: 1 },
    ]) expect(validateInput({ ...packet, command }, sport)).toBeNull();
    expect(validateInput({ ...packet, command: { jump: true, slide: false } }, sport)).toBeTruthy();
  }
  for (const command of [{ jump: true }, { skid: false }])
    expect(validateInput({ ...packet, command }, "crypt-dodge")).toBeNull();
});

it("queues ordered movement edges once, cancels expired charge and drops the edges from held fallback", () => {
  const scheduler = new InputScheduler();
  const sport = "snowball-teams";
  const takeoff = { skid: true, strikePressed: true, strikeHeld: true, moveX: 1 };
  scheduler.capture(takeoff, 0, true, sport);
  scheduler.capture({ jump: true, strikeReleased: true, aim: 128 }, 1, true, sport);
  expect(scheduler.allocate(10, 10, 1)?.command).toEqual(takeoff);
  expect(scheduler.allocate(11, 10, 2)?.command).toEqual({ jump: true, strikeReleased: true, aim: 128 });
  expect(scheduler.allocate(12, 10, 3)?.command.jump).toBeUndefined();
  scheduler.capture(takeoff, 10, true, sport);
  const expiredAt = 11 + NETWORK_LIMITS.captureAgeMs;
  expect(scheduler.allocate(13, 10, expiredAt)?.command).toMatchObject({ cancel: true, strikeHeld: false });
  expect(scheduler.allocate(14, 10, expiredAt + 1)?.command.skid).toBeUndefined();
});
