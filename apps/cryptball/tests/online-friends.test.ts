import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  REMATCH_TICKS,
  decodeSnapshot,
  encodeSnapshot,
} from "../protocol";
import { rankSnowball } from "../sim/modes/snowball/results";
function court() {
  return new MatchAuthority("friends", true, "cryptball", false, true);
}
describe("friends match lifecycle", () => {
  it("starts manually with two connected players and never auto starts", () => {
    const m = court();
    for (let i = 0; i < 4; i++) {
      m.admit(`p${i}`, "Player");
      m.ready(`p${i}`);
    }
    expect(m.phase).toBe("waiting");
    m.admit("watch", "Viewer");
    expect(m.start("watch")).toBe(false);
    expect(m.start("p0")).toBe(true);
    m.drop("p1");
    expect(m.phase).toBe("countdown");
    m.drop("p2");
    m.drop("p3");
    expect(m.phase).toBe("waiting");
  });
  it("lets only the court host start and hands hosting on when they leave", () => {
    const m = court();
    m.admit("a", "A");
    m.admit("b", "B");
    m.admit("c", "C");
    expect(m.lobby().host).toBe("a");
    expect(m.start("b")).toBe(false);
    expect(m.phase).toBe("waiting");
    m.drop("a");
    // A disconnected host lends control without losing the court.
    expect(m.lobby().host).toBe("b");
    m.reconnect("a");
    expect(m.lobby().host).toBe("a");
    m.remove("a");
    expect(m.lobby().host).toBe("b");
    m.admit("a", "A");
    expect(m.lobby().host).toBe("b");
    expect(m.start("c")).toBe(false);
    expect(m.start("b")).toBe(true);
  });
  it("keeps hosting with a disconnected seat when the host leaves", () => {
    const m = court();
    m.admit("a", "A");
    m.admit("b", "B");
    m.drop("b");
    m.remove("a");
    m.reconnect("b");
    m.admit("c", "C");
    expect(m.lobby().host).toBe("b");
    expect(m.start("c")).toBe(false);
    expect(m.start("b")).toBe(true);
  });
  it("keeps the snowball court host for starting and bot fill", () => {
    const m = new MatchAuthority("snow", true, "snowball", false, true);
    m.admit("a", "A");
    m.admit("b", "B");
    m.ready("a");
    m.ready("b");
    expect(m.lobby()).toMatchObject({ host: "a", botFillOwner: "a" });
    expect(m.setBotFill("b", true)).toBe(false);
    expect(m.start("b")).toBe(false);
    expect(m.start("a")).toBe(true);
  });
  it("admits bounded read-only spectators and preserves reconnect identity", () => {
    const m = court();
    m.admit("a", "A");
    m.admit("b", "B");
    m.start("a");
    for (let i = 0; i < 8; i++) m.admit(`w${i}`, "Viewer");
    expect(() => m.admit("overflow", "Viewer")).toThrow();
    expect(m.playNext("w0")).toBe(true);
    expect(m.playNext("w0")).toBe(false);
    expect(m.receive("w0", {})).toBe(false);
    expect(m.selectTeam("w0", m.teamIds[0])).toBe(false);
    m.drop("w0");
    m.reconnect("w0");
    expect(m.observers.get("w0")?.generation).toBe(2);
    expect(m.queue).toEqual(["w0"]);
    const snapshot = decodeSnapshot(encodeSnapshot(m.observerSnapshot([])));
    expect(snapshot.observer).toBe(true);
    expect(
      snapshot.checkpoint.state.controllers.some((c) => c.id === "w0"),
    ).toBe(false);
  });
  it("removes spectators and repeated leaves safely during play", () => {
    const m = court();
    m.admit("a", "A");
    m.admit("b", "B");
    m.start("a");
    const countdownTicks = MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS;
    for (let i = 0; i < countdownTicks; i++) m.advance();
    expect(m.session.getPhase()).toBe("play");
    m.admit("watch", "Viewer", undefined, "queue");
    expect(m.queue).toEqual(["watch"]);
    expect(() => {
      m.remove("watch");
      m.remove("watch");
      m.remove("a");
      m.remove("a");
    }).not.toThrow();
    expect(m.queue).toEqual([]);
  });
  it("fills vacancies before kickoff and keeps the next start manual", () => {
    const m = court();
    for (let i = 0; i < 4; i++) m.admit(`p${i}`, "Player");
    m.admit("viewer", "Watcher", undefined, "queue");
    expect(m.queue).toEqual(["viewer"]);
    m.drop("p3");
    expect(m.peers.has("viewer")).toBe(false);
    m.remove("p3");
    expect(m.peers.get("viewer")?.playerId).toBe("player-3");
    expect(m.queue).toEqual([]);
    expect(m.phase).toBe("waiting");
  });

  it("a full viewer pool has room for incumbents after four queued viewers are promoted", () => {
    const m = court();
    for (let i = 0; i < 4; i++) m.admit(`p${i}`, "Player");
    m.start("p0");
    for (let i = 0; i < 8; i++)
      m.admit(`w${i}`, "Viewer", undefined, i < 4 ? "queue" : "watch");
    m.phase = "results";
    m.rematch("p3");
    m.drop("w7");
    m.reconnect("w7");
    expect(m.phase).toBe("results");
    for (let i = 0; i < REMATCH_TICKS; i++) m.advance();
    expect([...m.peers.keys()]).toEqual(["w0", "w1", "w2", "w3"]);
    expect(m.observers.size).toBe(5);
    expect(m.observers.has("p3")).toBe(true);
  });
  it("starts when a queued watcher reconnects to an opted-in friend waiting for company", () => {
    const m = court();
    m.admit("a", "A");
    m.admit("b", "B");
    m.start("a");
    m.admit("watcher", "W", undefined, "queue");
    m.drop("watcher");
    m.phase = "results";
    m.rematch("a");
    for (let i = 0; i < REMATCH_TICKS; i++) m.advance();
    expect(m.lobby()).toMatchObject({ phase: "waiting", seats: [{ id: "a", ready: true }] });
    m.reconnect("watcher");
    expect(m.lobby()).toMatchObject({
      phase: "countdown",
      countdown: MULTIPLAYER_LOBBY_TICKS,
      seats: [{ id: "a", ready: true }, { id: "watcher", ready: true }],
    });
  });
  it("queues only for the next match with FIFO priority over returning players", () => {
    const m = court();
    for (let i = 0; i < 4; i++) m.admit(`p${i}`, "Player");
    m.start("p0");
    m.admit("w1", "First");
    m.admit("w2", "Second");
    m.playNext("w2");
    m.playNext("w1");
    m.remove("p3");
    expect(m.peers.has("w2")).toBe(false);
    m.phase = "results";
    m.rematch("p0");
    expect(m.lobby().returning).toEqual(["p0"]);
    expect(m.lobby().resultsTicksRemaining).toBe(REMATCH_TICKS);
    m.rematch("p1");
    expect(m.phase).toBe("results");
    m.rematch("p2");
    expect(m.lobby().phase).toBe("countdown");
    expect([...m.peers.keys()]).toEqual(["w2", "w1", "p0", "p1"]);
    expect(m.observers.has("p2")).toBe(true);
    expect(m.queue).toEqual([]);
    expect(m.epoch).toBe(2);
  });
});

describe("friends Snowball rotation", () => {
  it.each([["snowball", 12], ["snowball-teams", 12], ["snowball-teams", 13], ["snowball-teams", 14]] as const)(
    "%s fairly rotates %i willing friends across multiple rematches",
    (sportId, population) => {
      const m = new MatchAuthority("rotation", true, sportId, false, true);
      const friends = Array.from({ length: population }, (_, index) => `p${index}`);
      for (const [index, id] of friends.entries()) {
        m.admit(id, id, undefined, "play", "captain", index % 2 as 0 | 1);
        m.ready(id);
      }
      expect(m.queue).toEqual(friends.slice(8));
      const turns = new Map(friends.map(id => [id, 0]));
      for (let epoch = 1; epoch <= population; epoch++) {
        expect(m.phase).toBe("countdown");
        for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) m.advance();
        const players = [...m.peers.keys()];
        const spectators = [...m.observers.keys()];
        expect(players).toHaveLength(8);
        expect(spectators).toHaveLength(population - 8);
        expect(new Set([...players, ...spectators])).toEqual(new Set(friends));
        expect(new Set(m.queue)).toEqual(new Set(spectators));
        expect(m.observerSnapshot([])).toMatchObject({ epoch, observer: true });
        for (const id of players) {
          turns.set(id, turns.get(id)! + 1);
          expect(m.snapshot(id, []).participantId).toBe(id);
        }
        const checkpoint = m.session.capture();
        checkpoint.state.phase = "results";
        checkpoint.state.phaseTicks = 0;
        if (checkpoint.state.snowball) {
          checkpoint.state.remainingTicks = checkpoint.state.snowball.clock = 0;
          Object.assign(checkpoint.state.snowball, rankSnowball(checkpoint.state.snowball));
        }
        m.session.restore(checkpoint);
        m.advance();
        expect(m.lobby().result?.roster.map(entry => entry.participantId).sort()).toEqual(players.sort());
        for (const id of players) m.rematch(id);
        expect(m.epoch).toBe(epoch + 1);
        expect(spectators.every(id => m.peers.has(id))).toBe(true);
        const counts = [...turns.values()];
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      }
    },
  );

  it("lets a watcher opt out, skips disconnected watchers, and restores queue intent at the tail on fresh admission", () => {
    const m = new MatchAuthority("vacancy", true, "snowball", false, true);
    for (let i = 0; i < m.capacity; i++) m.admit(`p${i}`, `Player ${i}`);
    m.admit("watch", "Watching", undefined, "watch");
    for (const id of ["first", "second", "third", "fourth"]) m.admit(id, id);
    expect(m.queue).toEqual(["first", "second", "third", "fourth"]);
    expect(m.leaveQueue("second")).toBe(true);
    expect(m.leaveQueue("second")).toBe(false);
    expect(m.leaveQueue("p0")).toBe(false);
    expect(m.observers.get("second")?.queued).toBe(false);

    m.drop("first");
    m.remove("p0");
    expect(m.peers.has("third")).toBe(true);
    expect(m.queue).toEqual(["first", "fourth"]);
    m.reconnect("first");
    expect(m.queue).toEqual(["first", "fourth"]);
    m.remove("p1");
    expect(m.peers.get("first")).toMatchObject({ playerId: "player-1", generation: 3 });
    expect(m.queue).toEqual(["fourth"]);

    m.drop("fourth");
    m.remove("fourth");
    m.admit("fifth", "Fifth");
    m.admit("fresh", "fourth", undefined, "queue");
    expect(m.queue).toEqual(["fifth", "fresh"]);
    expect(m.observers.get("watch")?.queued).toBe(false);
    expect(m.observers.get("second")?.queued).toBe(false);
  });

  it("queues a late player without replacing an open live athlete", () => {
    const m = new MatchAuthority("late", true, "snowball", false, true);
    for (const id of ["a", "b", "c"]) {
      m.admit(id, id);
      m.ready(id);
    }
    expect(m.start("a")).toBe(true);
    m.admit("countdown", "Countdown");
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS; i++) m.advance();
    const lineup = m.session.capture().state.controllers;
    m.admit("live", "Live");
    expect(m.queue).toEqual(["countdown", "live"]);
    expect(m.session.capture().state.controllers).toEqual(lineup);
    expect(m.lobby().seats.map(seat => seat.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps returning Teams slots and honors a queued side preference when there is room", () => {
    const m = new MatchAuthority("sides", true, "snowball-teams", false, true);
    const players = ["a", "b", "c", "d"];
    const slots = players.map(id => m.join(id, id).playerId);
    m.phase = "results";
    m.admit("first", "First", undefined, "queue", "captain", 0);
    m.admit("second", "Second", undefined, "queue", "pilot", 0);
    for (const id of players) m.rematch(id);
    expect(m.phase).toBe("countdown");
    expect(m.queue).toEqual([]);
    expect(players.map(id => m.peers.get(id)?.playerId)).toEqual(slots);
    expect(m.peers.get("first")).toMatchObject({ team: 0, playerId: "player-2", skin: "captain" });
    expect(m.peers.get("second")).toMatchObject({ team: 1, playerId: "player-6", skin: "pilot" });
  });

  it("balances a Teams rematch when most returning voters had played the same side", () => {
    const m = new MatchAuthority("lopsided", true, "snowball-teams", false, true);
    const returning = ["a", "b", "c", "d"];
    for (const id of returning) m.join(id, id, undefined, "keeper", 0);
    for (const id of ["e", "f", "g", "h"]) m.join(id, id, undefined, "pilot", 1);
    m.phase = "results";
    m.admit("first", "First", undefined, "queue", "captain", 0);
    m.admit("second", "Second", undefined, "queue", "pilot", 0);
    for (const id of returning) m.rematch(id);
    expect(m.phase).toBe("results");
    for (let i = 0; i < REMATCH_TICKS; i++) m.advance();
    expect(m.phase).toBe("countdown");
    expect([...m.peers.keys()]).toEqual([...returning, "first", "second"]);
    expect(returning.map(id => m.peers.get(id)?.playerId)).toEqual(["player-0", "player-1", "player-2", "player-4"]);
    expect([...m.peers.values()].map(peer => peer.team)).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it("holds an odd Teams roster in setup when viewer capacity cannot retain the extra voter", () => {
    const m = new MatchAuthority("viewerless", true, "snowball-teams", false, true, 0);
    const players = ["a", "b", "c", "d", "e", "f"];
    for (const id of players) m.join(id, id);
    m.phase = "results";
    for (const id of players.slice(0, -1)) m.rematch(id);
    for (let i = 0; i < REMATCH_TICKS; i++) m.advance();
    expect(m.phase).toBe("waiting");
    expect(new Set(m.peers.keys())).toEqual(new Set(players.slice(0, -1)));
    expect(m.observers.size).toBe(0);
  });
});
