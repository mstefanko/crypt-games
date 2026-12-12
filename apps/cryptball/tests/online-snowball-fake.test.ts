import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  decodeSnapshot, encodeSnapshot, MULTIPLAYER_LOBBY_TICKS, MULTIPLAYER_OPENING_TICKS,
  NETWORK_LIMITS,
} from "../protocol";
import { snowballChargeFromSpeed } from "../sim/modes/snowball/flight";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { aimHeading, RULES } from "../sim/rules";
import { WinterFakes, WinterSnaps } from "../src/snowball-visuals";
import type { CommandFrame } from "../sim/contract";

for (const sport of ["snowball", "snowball-teams"] as const) describe(sport, () => {
  function match() {
    const room = new MatchAuthority("fake", false, sport);
    for (let i = 0; i < room.capacity; i++) {
      room.join(`p${i}`, "Player");
      room.ready(`p${i}`);
    }
    room.start();
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) room.advance();
    room.session.drainEvents();
    function send(id: string, command: CommandFrame, offset = 1) {
      const peer = room.peers.get(id)!;
      return room.receive(id, {
        epoch: room.epoch, generation: peer.generation, revision: room.session.getControllerRevision(id),
        seq: peer.lastSeq + 1, tick: room.session.getTick() + offset, command,
      });
    }
    return { room, send };
  }

  it.each([14, 15, 19, 20, 32])("sends the executed charge to players and viewers after a %i tick hold", held => {
    const { room, send } = match();
    const actor = room.peers.get("p0")!.playerId;
    const origin = room.session.observe().players.find(p => p.id === actor)!;
    const aim = aimHeading(-origin.x, -origin.y);
    for (let t = 0; t < held - 1; t++) {
      expect(send("p0", { aim, strikePressed: t === 0, strikeHeld: true })).toBe(true);
      room.advance();
    }
    room.advance(); // No fresh packet. The server carries the previous held input.
    // A release arriving one tick late must use the actual execution tick.
    // At 15 and 20 ticks this changes whether the shot earns a snap.
    expect(send("p0", { aim, strikeReleased: true }, 0)).toBe(true);
    room.advance();
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) {
      expect(send("p0", {})).toBe(true);
      room.advance();
    }
    const events = room.session.drainEvents();
    for (const snapshot of [room.snapshot("p0", events), room.snapshot("p1", events), room.observerSnapshot(events)]) {
      const launches = decodeSnapshot(encodeSnapshot(snapshot)).events.filter(e =>
        e.playerId === actor && (e.type === "snowball-throw" || e.type === "dodge-throw"));
      expect(launches).toHaveLength(1);
      const shot = launches[0];
      const charge = shot.type === "snowball-throw"
        ? snowballChargeFromSpeed(Number(shot.vx), Number(shot.vy), RULES.hz)
        : shot.charge;
      expect(charge).toBe(Math.min(held, SNOWBALL_CHARGE_TICKS));
    }

    // A remote client may first see the confirmed release several ticks
    // into flight, after the one-step muzzle coordinates have been retired.
    for (let i = 0; i < 3; i++) room.advance();
    const current = room.session.observe();
    const snaps = new WinterSnaps();
    snaps.begin(current, decodeSnapshot(encodeSnapshot(room.snapshot("p1", events))).events, false);
    const cue = current.snowball
      ? snaps.sampleRoyale(current, current.snowball.shots.find(s => s.ownerId === actor)!, 3)
      : snaps.sampleTeams(current, current.dodge!.balls.find(b => b.mode.passerId === actor)!, 3, 60);
    expect(cue).toBe(held === 15 || held === 19 ? "wake" : undefined);
  });

  it("executes simultaneous moving fakes once and sends the cue to spectators without replaying the button", () => {
    const { room, send } = match();
    const ids = ["p0", "p1"];
    for (const id of ids) {
      expect(send(id, { moveX: 1, strikePressed: true, strikeHeld: true })).toBe(true);
      expect(send(id, { moveX: 1, aim: 42, fake: true, strikeHeld: false }, 2)).toBe(true);
    }
    room.advance();
    const before = room.snapshot("p2", room.session.drainEvents());
    expect(before.events.some(e => e.type === "snowball-fake")).toBe(false);
    expect(before.remote.p0).toMatchObject({ moveX: 1, strikeHeld: true });
    expect(before.remote.p0.fake).toBeUndefined();
    room.advance();
    const events = room.session.drainEvents();
    const active = decodeSnapshot(encodeSnapshot(room.snapshot("p2", events)));
    const spectator = decodeSnapshot(encodeSnapshot(room.observerSnapshot(events)));
    const cues = active.events.filter(e => e.type === "snowball-fake");
    expect(cues).toHaveLength(2);
    expect(spectator.events).toEqual(active.events);
    expect(spectator.remote).toEqual({});
    for (const id of ids) {
      const athlete = room.peers.get(id)!.playerId;
      expect(cues.find(e => e.playerId === athlete)).toMatchObject({
        tick: active.tick, heading: 42, origin: { participantId: id, seq: 2, eventKind: "snowball-fake" },
      });
      const remote = active.remote[id];
      expect(remote).toMatchObject({ moveX: 1, aim: 42, strikeHeld: false });
      expect(remote.fake).toBeUndefined();
      expect(remote.cancel).toBeUndefined();
      expect(active.checkpoint.state.players.find(p => p.id === athlete)!.vx).toBeGreaterThan(0);
    }
    for (let t = 0; t < 3; t++) room.advance();
    expect(room.session.drainEvents()).toEqual([]);
  });

  it("interrupts the remote cue even when duck and stand occur in one snapshot", () => {
    const { room, send } = match();
    for (const command of [{ strikePressed: true, strikeHeld: true }, { fake: true }, { duckHeld: true }, {}]) {
      expect(send("p0", command)).toBe(true);
      room.advance();
    }
    const snapshot = decodeSnapshot(encodeSnapshot(room.snapshot("p1", room.session.drainEvents())));
    const scene = room.session.observe();
    const actor = scene.players.find(p => p.id === room.peers.get("p0")!.playerId)!;
    const cues = new WinterFakes();
    const fake = snapshot.events.find(e => e.type === "snowball-fake")!;
    expect(fake.tick).toBe(scene.tick - 2);
    cues.ingest(scene, snapshot.events, 1000);
    expect(cues.sample(scene, actor, 1000, true)).toBeUndefined();
  });

  it("keeps a queued movement when a rejected fake crosses a held duck", () => {
    const { room, send } = match();
    expect(send("p0", { duckHeld: true, moveX: 1 })).toBe(true);
    room.advance();
    expect(send("p0", { duckHeld: true, moveY: 1 }, 2)).toBe(true);
    expect(send("p0", { fake: true }, NETWORK_LIMITS.maxFutureTicks + 1)).toBe(false);
    room.advance();
    room.advance();
    const snapshot = room.snapshot("p0", room.session.drainEvents());
    expect(snapshot.feedback.rejectionReasons).toMatchObject({ future: 1, cancelled: 0 });
    expect(snapshot.remote.p0).toMatchObject({ moveY: 1, duckHeld: true });
    expect(snapshot.events.some(e => e.type === "snowball-fake")).toBe(false);
  });

  it("silently disarms on the next neutral primary if the fake expires in transit", () => {
    const { room, send } = match();
    expect(send("p0", { moveX: 1, strikePressed: true, strikeHeld: true })).toBe(true);
    room.advance();
    for (let i = 0; i <= NETWORK_LIMITS.lateGraceTicks; i++) room.advance();
    expect(send("p0", { fake: true }, -NETWORK_LIMITS.lateGraceTicks)).toBe(false);
    const peer = room.peers.get("p0")!;
    expect(peer.feedback.rejectionReasons.expired).toBe(1);
    expect(peer.safetyCancel).toBe(false);
    for (let t = 0; t < 9; t++) {
      expect(send("p0", { moveX: 1, strikeHeld: false })).toBe(true);
      room.advance();
    }
    const state = room.session.observe();
    expect(state.players.find(p => p.id === peer.playerId)).toMatchObject({ charging: false, chargeTicks: 0 });
    if (state.snowball) expect(state.snowball.athletes[peer.playerId].phase).toBe("ready");
    else expect(state.dodge!.balls.some(b => b.mode.holderId === peer.playerId)).toBe(true);
    expect(room.session.drainEvents()).toEqual([]);
  });
});
