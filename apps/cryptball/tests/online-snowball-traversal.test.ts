import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  decodeSnapshot, encodeSnapshot, MULTIPLAYER_LOBBY_TICKS, MULTIPLAYER_OPENING_TICKS,
  NETWORK_LIMITS,
} from "../protocol";
import type { CommandFrame } from "../sim/contract";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

describe.each(["snowball", "snowball-teams"] as const)("%s traversal authority", sport => {
  it("executes a late Dive edge once and restores the same crossing for both seats and viewers", () => {
    const authority = new MatchAuthority("traverse", false, sport);
    for (let i = 0; i < authority.capacity; i++) {
      authority.join(`p${i}`, "Player");
      authority.ready(`p${i}`);
    }
    authority.start();
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) authority.advance();
    authority.session.drainEvents();

    const peer = authority.peers.get("p0")!;
    const id = peer.playerId;
    const saved = authority.session.capture();
    Object.assign(saved.state.players.find(p => p.id === id)!, { x: 77.5 * F, y: -54 * F });
    authority.session.restore(saved);
    function send(command: CommandFrame, offset: number) {
      return authority.receive("p0", {
        epoch: authority.epoch, generation: peer.generation,
        revision: authority.session.getControllerRevision("p0"),
        seq: peer.lastSeq + 1, tick: authority.session.getTick() + offset, command,
      });
    }
    expect(send({ moveY: 1, slide: true }, -NETWORK_LIMITS.lateGraceTicks)).toBe(false);
    authority.advance();
    expect(authority.session.observe().players.find(p => p.id === id)!.traverse).toBeUndefined();
    expect(send({ moveY: 1, slide: true }, 0)).toBe(true);
    authority.advance();
    for (let i = 0; i < 10; i++) authority.advance();
    const events = authority.session.drainEvents();
    const posing = authority.session.observe().players.find(p => p.id === id)!;
    expect(posing).toMatchObject({ traverse: { id: "yard-shed", startY: -54 * F }, slideTicks: 13 });
    for (const snapshot of [
      authority.snapshot("p0", events), authority.snapshot("p1", events), authority.observerSnapshot(events),
    ]) {
      const wire = decodeSnapshot(encodeSnapshot(snapshot));
      expect(wire.remote.p0?.slide).toBeUndefined();
      expect(wire.events.some(e => e.type === "slide")).toBe(false);
      if (wire.observer) expect(wire.remote).toEqual({});
      const client = createCryptballSession({ sportId: sport });
      client.restore(wire.checkpoint);
      expect(client.observe().players.find(p => p.id === id)).toEqual(posing);
      client.stepParticipants(wire.remote);
      expect(client.observe().players.find(p => p.id === id)?.slideTicks).toBe(12);
    }
  });
});
