import { describe, it, expect } from "vitest";
import { DODGE, SNOW_TEAM_BALL_LIMIT } from "../sim/modes/crypt-dodge/spec";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  encodeSnapshot,
  decodeSnapshot,
  MAX_SNOWBALL_PACKET_BYTES,
  REMATCH_TICKS,
  NETWORK_LIMITS,
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  isMultiplayerOpening,
  validateInput,
  quantizeCommand,
  resolveSportId,
  validSnowballSeats,
} from "../protocol";
import { SNOWBALL_MAX_SHOTS_PER_OWNER, SNOWBALL_FLIGHT_TICKS, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { SNOWBALL_COLORS } from "../sim/snowball-colors";
import { rankSnowball } from "../sim/modes/snowball/results";
import { DEFAULT_TEAM_IDS, TEAM_IDS } from "../sim/team-identities";
import {
  SPORT_IDS,
  type SportId,
  createCryptballSession,
} from "../sim/session";
function advanceToPlay(match: MatchAuthority) {
  for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) match.advance();
}
function starting(count = 2, sportId: SportId = "cryptball") {
  const m = new MatchAuthority("test", false, sportId);
  for (let i = 0; i < count; i++) {
    m.join(`p${i}`, `Guest ${i}`);
    m.ready(`p${i}`);
  }
  if (count < m.capacity) m.start();
  return m;
}
function playing(count = 2, sportId: SportId = "cryptball") {
  const match = starting(count, sportId);
  advanceToPlay(match);
  return match;
}
function packet(
  m: MatchAuthority,
  id = "p0",
  seq = 1,
  tick = m.session.observe().tick + 1,
) {
  return {
    epoch: m.epoch,
    generation: m.peers.get(id)!.generation,
    seq,
    tick,
    revision: m.session.capture().state.controllers.find((c) => c.id === id)!
      .revision,
    command: { moveX: 1 },
  };
}
describe("online authority", () => {
  it("assigns opposing teams then fills four field seats in 2v2 and starts only ready humans", () => {
    const m = new MatchAuthority("test");
    m.join("a", "a");
    expect(m.session.observeFor("a").controlledId).toBe("player-0");
    m.ready("a");
    expect(m.start()).toBe(false);
    m.join("b", "b");
    expect(m.start()).toBe(false);
    m.ready("b");
    expect(m.start()).toBe(true);
    expect(m.lobby().seats.map((p) => p.team)).toEqual([0, 1]);
    const four = playing(4);
    expect(four.phase).toBe("playing");
    expect(four.lobby().seats.map((p) => p.playerId)).toEqual([
      "player-0",
      "player-2",
      "player-1",
      "player-3",
    ]);
    expect(() => four.join("fifth", "5")).toThrow();
  });
  it("preserves private field seats through drop, reconnect and vacancies", () => {
    const m = new MatchAuthority("private", true);
    for (let i = 0; i < 4; i++) {
      m.join(`p${i}`, `Guest ${i}`);
      m.ready(`p${i}`);
    }
    expect(m.phase).toBe("countdown");
    expect(m.capacity).toBe(4);
    expect(m.lobby().seats.every((p) => p.role === "field")).toBe(true);
    advanceToPlay(m);
    m.drop("p2");
    expect(
      m.session.capture().state.controllers.find((c) => c.id === "p2")?.active,
    ).toBe(false);
    m.reconnect("p2");
    m.suspend("p2", false);
    expect(m.peers.get("p2")?.playerId).toBe("player-1");
    const waiting = new MatchAuthority("waiting");
    waiting.join("a", "a");
    waiting.join("b", "b");
    waiting.join("c", "c");
    waiting.remove("a");
    expect(waiting.peers.get("c")?.playerId).toBe("player-1");
    expect(waiting.join("d", "d").playerId).toBe("player-0");
  });
  it("cancels countdown on departure and preserves server tick under flooding", () => {
    const m = playing();
    const tick = m.session.observe().tick;
    for (let i = 1; i <= 1000; i++) m.receive("p0", packet(m, "p0", i));
    expect(m.session.observe().tick).toBe(tick);
    expect(m.peers.get("p0")!.queue.length).toBeLessThanOrEqual(16);
    m.advance();
    expect(m.session.observe().tick).toBe(tick + 1);
  });
  it("rejects stale generation, revision, epoch and invalid inputs", () => {
    const m = playing(),
      p = packet(m);
    expect(m.receive("p0", { ...p, epoch: 0 })).toBe(false);
    expect(m.receive("p0", { ...p, revision: 99 })).toBe(false);
    expect(m.receive("p0", { ...p, generation: 99 })).toBe(false);
    expect(m.receive("p0", { ...p, tick: -1 })).toBe(false);
    expect(m.receive("p0", { ...p, command: { switch: true, switchTarget: "player-5" } })).toBe(false);
    expect(m.receive("p0", p)).toBe(true);
    expect(m.receive("p0", p)).toBe(false);
    expect(validateInput({ ...p, command: { moveX: NaN } })).toBeNull();
    expect(
      validateInput({ ...p, command: { playerId: "player-3" } }),
    ).toBeNull();
  });
  it("covers silence and menu with a bot and requires fresh generation after reconnect", () => {
    const m = playing();
    for (let i = 0; i < 31; i++) m.advance();
    expect(m.peers.get("p0")!.active).toBe(false);
    m.suspend("p0", false);
    expect(m.peers.get("p0")!.active).toBe(true);
    m.suspend("p0", true);
    expect(m.peers.get("p0")!.active).toBe(false);
    const generation = m.peers.get("p0")!.generation;
    m.drop("p0");
    m.reconnect("p0");
    expect(m.peers.get("p0")!.generation).toBe(generation + 1);
    expect(m.peers.get("p0")!.suspended).toBe(true);
  });
  it("atomically encodes tick, checkpoint, ack and RNG within the target budget", () => {
    const m = playing();
    m.receive("p0", packet(m));
    m.advance();
    const snapshot = m.snapshot("p0", m.session.drainEvents()),
      bytes = encodeSnapshot(snapshot),
      decoded = decodeSnapshot(bytes);
    expect(decoded.tick).toBe(decoded.checkpoint.state.tick);
    expect(decoded.ack).toBe(1);
    expect(decoded.checkpoint.rng).toEqual(snapshot.checkpoint.rng);
    expect(bytes.byteLength).toBeLessThanOrEqual(6144);
    const before = m.session.capture();
    expect(() =>
      m.session.restore({
        ...decoded.checkpoint,
        state: { ...decoded.checkpoint.state, tick: -1 },
      }),
    ).toThrow();
    expect(m.session.capture()).toEqual(before);
  });
  it("preserves quantized projected movement and rejects stale queued ownership", () => {
    const m = playing();
    const input = {
      ...packet(m),
      command: quantizeCommand({ moveX: 0.707106, moveY: -0.707106 }),
    };
    expect(validateInput(input)).not.toBeNull();
    expect(input.command.moveX).toBeGreaterThan(0.7);
    expect(m.receive("p0", input)).toBe(true);
    const before = m.session
      .observeFor("p0")
      .players.find((p) => p.id === "player-0")!.x;
    m.session.setParticipantActive("p0", false);
    m.session.setParticipantActive("p0", true);
    m.advance();
    expect(
      m.session.observeFor("p0").players.find((p) => p.id === "player-0")!.x,
    ).toBe(before);
  });
  it("resets epoch and input generations on a unanimous rematch", () => {
    const m = playing();
    m.phase = "results";
    const old = m.epoch;
    m.rematch("p0");
    expect(m.phase).toBe("results");
    m.rematch("p1");
    expect(m.phase).toBe("countdown");
    expect(m.countdown).toBe(MULTIPLAYER_LOBBY_TICKS);
    expect(m.epoch).toBe(old + 1);
    expect(m.snapshot("p0", []).checkpoint.state.epoch).toBe(m.epoch);
    expect(m.peers.get("p0")!.queue).toEqual([]);
    expect(m.peers.get("p0")!.ready).toBe(true);
  });
});

describe("multiplayer result and rematch", () => {
  it.each([false, true])("freezes Snowball kickoff identities after a departure with bot fill %s", fill => {
    const match = new MatchAuthority("frozen", false, "snowball");
    match.join("a", "Ada", "gators", "keeper");
    match.join("b", "Bea", "rams", "cowboy");
    expect(match.selectAvatar("b", "pilot")).toBe(true);
    expect(match.lobby().seats.find(seat => seat.id === "b")).toMatchObject({ skin: "pilot" });
    match.setBotFill("a", fill);
    match.ready("a");
    match.ready("b");
    match.start("a");
    advanceToPlay(match);
    expect(match.lobby().seats.find(seat => seat.id === "b")).toMatchObject({ skin: "pilot" });
    match.remove("b");
    const checkpoint = match.session.capture();
    checkpoint.state.phase = "results";
    checkpoint.state.phaseTicks = 0;
    checkpoint.state.remainingTicks = checkpoint.state.snowball!.clock = 0;
    Object.assign(checkpoint.state.snowball!, rankSnowball(checkpoint.state.snowball!));
    match.session.restore(checkpoint);
    match.advance();

    const lobby = match.lobby();
    expect(lobby.seats.map(seat => seat.id)).toEqual(["a"]);
    expect(lobby.result).toMatchObject({
      epoch: 1, sportId: "snowball", teamIds: lobby.teamIds,
      roster: expect.arrayContaining([
        { playerId: "player-0", team: 0, kind: "human", participantId: "a", name: "Ada", avatarColor: "rams", skin: "keeper" },
        { playerId: "player-1", team: 0, kind: "human", participantId: "b", name: "Bea", avatarColor: "foxes", skin: "pilot" },
      ]),
    });
    expect(lobby.result?.roster).toHaveLength(fill ? 8 : 2);
    if (fill) expect(lobby.result?.roster.slice(2).map(player => player.skin)).toEqual(
      ["groundskeeper", "cowboy", "pilot", "gentleman", "witch", "captain"],
    );
    expect(lobby.resultsTicksRemaining).toBe(REMATCH_TICKS);
  });
  it("attaches finished participant statistics to the frozen competitive roster", () => {
    const match = playing();
    const checkpoint = match.session.capture();
    checkpoint.state.phase = "results";
    checkpoint.state.participantStats.p0 = { shots: 3, goals: 1, passes: 2 };
    match.session.restore(checkpoint);
    match.advance();
    match.remove("p0");
    expect(match.lobby().result?.roster).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "human", participantId: "p0", name: "Guest 0",
        stats: { shots: 3, goals: 1, passes: 2 },
      }),
      expect.objectContaining({ kind: "bot" }),
    ]));
  });
  it("expires all idle seats and starts only consenting players at the deadline", () => {
    const match = playing(4);
    match.phase = "results";
    for (const id of ["p0", "p1", "p1"]) match.rematch(id);
    expect(match.lobby().returning).toEqual(["p0", "p1"]);
    while (match.resultsTicksRemaining > 1) match.advance();
    expect(match.phase).toBe("results");
    match.advance();
    expect(match.lobby()).toMatchObject({ phase: "countdown", countdown: MULTIPLAYER_LOBBY_TICKS, epoch: 2, returning: [] });
    expect([...match.peers.keys()]).toEqual(["p0", "p1"]);
    expect(() => match.reconnect("p2")).toThrow("Seat expired");
  });
  it("holds an acknowledged vote through reconnect grace before the deadline", () => {
    const match = playing(3);
    match.phase = "results";
    match.rematch("p0");
    match.drop("p0");
    match.rematch("p1");
    match.rematch("p2");
    expect(match.phase).toBe("results");
    match.reconnect("p0");
    expect(match.phase).toBe("countdown");
    expect([...match.peers.keys()]).toEqual(["p0", "p1", "p2"]);
  });
  it("closes at the deadline with zero votes", () => {
    const match = playing();
    match.phase = "results";
    while (match.phase === "results") match.advance();
    expect(match.lobby().phase).toBe("closing");
    expect(match.lobby().seats).toEqual([]);
  });
  it.each(["drop", "remove"] as const)("reconsiders unanimous consent after a %s", action => {
    const match = playing(3);
    match.phase = "results";
    match.rematch("p0");
    match.rematch("p1");
    match[action]("p2");
    expect(match.lobby().phase).toBe("countdown");
    expect([...match.peers.keys()]).toEqual(["p0", "p1"]);
    match.drop("p1");
    expect(match.lobby().phase).toBe("waiting");
    match.reconnect("p1");
    expect(match.lobby()).toMatchObject({ phase: "countdown", countdown: MULTIPLAYER_LOBBY_TICKS, epoch: 2 });
  });
});

describe("sport-specific online authority", () => {
  it.each(SPORT_IDS)("freezes %s at the authoritative spawn until the opening releases", sportId => {
    const match = starting(sportId === "snowball-teams" ? 4 : 2, sportId);
    expect(match.countdown).toBe(MULTIPLAYER_LOBBY_TICKS);
    for (let tick = 1; tick < MULTIPLAYER_LOBBY_TICKS; tick++) match.advance();
    expect(match.phase).toBe("countdown");
    match.advance();
    expect(match.phase).toBe("playing");
    const spawn = match.session.capture();
    expect(spawn.state).toMatchObject({ tick: 0, phase: "ready", phaseTicks: MULTIPLAYER_OPENING_TICKS });
    expect(match.receive("p0", {
      ...packet(match, "p0", 1, MULTIPLAYER_OPENING_TICKS),
      command: { moveX: 1, strikeHeld: true, strikePressed: true },
    })).toBe(false);
    expect(match.snapshot("p0", []).feedback.rejectionReasons.inactive).toBe(1);
    for (let tick = 1; tick < MULTIPLAYER_OPENING_TICKS; tick++) match.advance();
    expect(match.session.capture()).toEqual({
      ...spawn,
      state: { ...spawn.state, tick: MULTIPLAYER_OPENING_TICKS - 1, phaseTicks: 1 },
    });
    expect(match.session.drainEvents()).toEqual([]);
    match.advance();
    const released = match.session.capture().state;
    expect(released).toMatchObject({
      tick: MULTIPLAYER_OPENING_TICKS, phase: "play", phaseTicks: 0,
      remainingTicks: spawn.state.remainingTicks, players: spawn.state.players,
    });
    expect(match.session.drainEvents()).toMatchObject([{ type: "whistle", tick: MULTIPLAYER_OPENING_TICKS }]);
    expect(match.lobby().seats.every(seat => seat.active)).toBe(true);
    expect(match.receive("p0", packet(match, "p0", 2))).toBe(true);
    if (released.guardian) expect(released.guardian.nextAttack - released.tick).toBe(30);
    if (released.hockey) expect(released.ball.vy).not.toBe(0);
    if (released.dodge) expect(released.dodge.subphase).toBe("live");
  });
  it("receipts opening inputs and executes a post-release slot sent two ticks early", () => {
    const match = starting(2, "snowball");
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS - 2; i++) match.advance();
    expect(match.receive("p0", packet(match, "p0", 1, MULTIPLAYER_OPENING_TICKS))).toBe(false);
    const fire = packet(match, "p0", 2, MULTIPLAYER_OPENING_TICKS + 1);
    expect(match.receive("p0", { ...fire, command: { strikeHeld: true, strikePressed: true } })).toBe(true);
    const received = match.snapshot("p0", []);
    expect(received.terminalSeq).toBe(1);
    expect(received.dispositions).toMatchObject([{ seq: 2, status: "accepted", executionTick: fire.tick }]);
    const playerId = match.peers.get("p0")!.playerId;
    match.advance();
    match.advance();
    expect(match.session.observe().snowball!.athletes[playerId].phase).toBe("ready");
    match.advance();
    expect(match.session.observe().snowball!.athletes[playerId].phase).toBe("charge");
    const applied = match.snapshot("p0", []);
    expect(applied.terminalSeq).toBe(2);
    expect(applied.feedback.rejectionReasons["sequence-gap"]).toBe(0);
  });
  it.each(["crypt-dodge", "snowball-teams"] as const)("keeps the shorter %s restart after a drawn opening round", sportId => {
    const match = playing(sportId === "snowball-teams" ? 4 : 2, sportId);
    const checkpoint = match.session.capture();
    checkpoint.state.phase = "goal";
    checkpoint.state.phaseTicks = 1;
    Object.assign(checkpoint.state.dodge!, { subphase: "round-end", roundWinner: "draw", drawnRounds: 1 });
    match.session.restore(checkpoint);
    match.advance();
    const restart = match.session.observe();
    expect(restart).toMatchObject({
      phase: "ready", phaseTicks: DODGE.countdown, dodge: { round: 1, subphase: "countdown" },
    });
    expect(isMultiplayerOpening(restart)).toBe(false);
    for (let tick = 0; tick < DODGE.countdown; tick++) match.advance();
    expect(match.session.observe()).toMatchObject({ phase: "play", dodge: { subphase: "live" } });
  });
  it("retains a frozen neutral hockey faceoff after the room countdown", () => {
    const match = starting(2, "cryptcheck");
    while (match.phase === "countdown") match.advance();
    const faceoff = match.session.capture();
    expect(faceoff.state.phase).toBe("ready");
    expect(faceoff.state.hockey?.faceoffLead).toHaveLength(2);
    expect(faceoff.state.possessionId).toBeNull();
    expect(faceoff.state.restartProtection).toBe(0);
    expect(faceoff.state.ball.x).toBe(0);
    expect(faceoff.state.ball.y).toBe(0);
    expect(
      match.receive("p0", {
        ...packet(match),
        command: {
          moveX: 1,
          strikePressed: true,
          strikeHeld: true,
          special: true,
          slide: true,
        },
      }),
    ).toBe(false);
    match.advance();
    const after = match.session.capture();
    expect(after.state.remainingTicks).toBe(faceoff.state.remainingTicks);
    expect(after.state.players.map(({ x, y }) => [x, y])).toEqual(
      faceoff.state.players.map(({ x, y }) => [x, y]),
    );
    expect(
      after.state.players.every(
        (player) => !player.action && !player.charging && !player.slideTicks,
      ),
    ).toBe(true);
    expect(
      after.state.specials.every((special) => special.active === null),
    ).toBe(true);
  });
  it("defaults to Cryptball and rejects unknown sports", () => {
    expect(resolveSportId(undefined)).toBe("cryptball");
    for (const invalid of [null, "soccer", "", 1, {}])
      expect(() => resolveSportId(invalid)).toThrow("Unknown sport");
    expect(
      () => new MatchAuthority("bad", false, "soccer" as SportId),
    ).toThrow();
  });
  it.each(SPORT_IDS)(
    "preserves %s through loss of control, checkpoint replay, reconnect and rematch",
    (sportId) => {
      const match = playing(sportId === "snowball-teams" ? 4 : 2, sportId);
      expect(match.lobby().sportId).toBe(sportId);
      expect(match.session.observe().sportId).toBe(sportId);
      const owned = match.peers.get("p0")!.playerId;
      match.drop("p0");
      for (let tick = 0; tick < 120; tick++) match.advance();
      expect(match.peers.get("p0")!.active).toBe(false);
      const snapshot = decodeSnapshot(encodeSnapshot(match.snapshot("p1", [])));
      expect(snapshot.sportId).toBe(sportId);
      const replay = createCryptballSession();
      replay.restore(snapshot.checkpoint);
      expect(replay.observe().sportId).toBe(sportId);
      expect(replay.observe().ball.z).toBe(snapshot.checkpoint.state.ball.z);
      match.reconnect("p0");
      match.suspend("p0", false);
      expect(match.peers.get("p0")!.playerId).toBe(owned);
      expect(match.session.observeFor("p0").sportId).toBe(sportId);
      match.suspend("p0", true);
      match.suspend("p1", true);
      const restored = createCryptballSession();
      restored.restore(match.session.capture());
      for (let tick = 0; tick < 60; tick++) {
        match.advance();
        restored.stepParticipants({});
      }
      expect(restored.capture()).toEqual(match.session.capture());
      match.phase = "results";
      for (const id of match.peers.keys()) match.rematch(id);
      expect(match.phase).toBe("countdown");
      expect(match.session.observe().sportId).toBe(sportId);
      expect(match.lobby().sportId).toBe(sportId);
    },
  );
  it("rejects a checkpoint envelope with a mismatched sport", () => {
    const match = playing(2, "cryptkick");
    const snapshot = match.snapshot("p0", []);
    expect(() =>
      decodeSnapshot(encodeSnapshot({ ...snapshot, sportId: "rift-volley" })),
    ).toThrow("Invalid checkpoint envelope");
  });

  it.each(["snowball", "snowball-teams"] as const)("rejects a stale %s authority build or checkpoint", sportId => {
    const match = playing(sportId === "snowball" ? 2 : 4, sportId);
    const snapshot = match.snapshot("p0", []);
    expect(() => decodeSnapshot(encodeSnapshot({ ...snapshot, build: "stale-build" }))).toThrow();
    const legacy = { ...snapshot.checkpoint, version: 24 };
    expect(() => decodeSnapshot(encodeSnapshot({ ...snapshot, checkpoint: legacy as typeof snapshot.checkpoint })))
      .toThrow("Invalid checkpoint envelope");
  });

  it.each(["snowball", "snowball-teams"] as const)("restores a full-charge %s flight after reconnect", sportId => {
    const match = playing(sportId === "snowball" ? 2 : 4, sportId);
    const shooterId = match.peers.get("p0")!.playerId;
    const checkpoint = match.session.capture();
    for (const [i, player] of checkpoint.state.players.entries()) {
      Object.assign(player, player.id === shooterId
        ? { x: -230 * 256, y: 65 * 256 }
        : { x: (195 + i * 12) * 256, y: -70 * 256 });
    }
    match.session.restore(checkpoint);
    for (let elapsed = 0; elapsed <= 45; elapsed++) {
      const input = packet(match, "p0", elapsed + 1);
      expect(match.receive("p0", {
        ...input, command: {
          aim: 0, strikePressed: elapsed === 0, strikeHeld: elapsed < 45, strikeReleased: elapsed === 45,
        },
      })).toBe(true);
      match.advance();
      if (elapsed < 45)
        expect(match.session.observe().players.find(p => p.id === shooterId)?.chargeTicks).toBe(Math.min(elapsed, 30));
    }
    for (let i = 0; i < 52; i++) {
      expect(match.receive("p0", { ...packet(match, "p0", 47 + i), command: { aim: 0 } })).toBe(true);
      match.advance();
    }
    const before = match.session.capture().state;
    const flight = before.snowball?.shots[0] ?? before.dodge?.balls.find(b => b.mode.state === "hostile-flight");
    expect(flight).toBeDefined();
    const generation = match.peers.get("p1")!.generation;
    match.drop("p1");
    expect(match.reconnect("p1")?.generation).toBe(generation + 1);
    const snapshot = decodeSnapshot(encodeSnapshot(match.snapshot("p1", [])));
    const resumed = createCryptballSession({ sportId });
    resumed.restore(snapshot.checkpoint);
    expect(resumed.capture()).toEqual(snapshot.checkpoint);
    expect(resumed.observe().snowball?.shots[0] ??
      resumed.observe().dodge?.balls.find(b => b.mode.state === "hostile-flight")).toEqual(flight);
  });

  it("validates Snowball seats, inputs, and checkpoints through a full roster rally", () => {
    const match = playing(8, "snowball");
    const ids = match.lobby().seats.map((seat) => seat.id);
    expect(match.lobby().seats.map((seat) => seat.playerId)).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `player-${i}`),
    );
    expect(match.lobby().seats.map(seat => seat.avatarColor)).toEqual(SNOWBALL_COLORS);
    expect(validSnowballSeats(match.lobby())).toBe(true);
    const duplicate = match.lobby();
    duplicate.seats[1].playerId = duplicate.seats[0].playerId;
    expect(validSnowballSeats(duplicate)).toBe(false);
    const initial = packet(match);
    expect(validateInput({ ...initial, command: { switchTarget: "player-7" } }, "snowball")).toBeNull();
    expect(validateInput({ ...initial, command: { switchTarget: "player-8" } }, "snowball")).toBeNull();
    expect(validateInput({ ...initial, command: { duckHeld: 1 } }, "snowball")).toBeNull();
    expect(validateInput({ ...initial, command: { duckHeld: true } })).toBeNull();
    expect(() => match.join("overflow", "Overflow")).toThrow();

    let peakBytes = 0;
    let sawDuck = false;
    for (let seq = 1; seq <= 300; seq++) {
      for (const [i, id] of ids.entries()) {
        if (id === "p7" && seq === 20) continue;
        const input = {
          ...packet(match, id, seq, match.session.getTick() + 5),
          command: {
            moveX: i % 2 ? -1 : 1,
            moveY: Math.floor(seq / 30) % 2 ? -1 : 1,
            aim: i % 2 ? 128 : 0,
            strikePressed: seq % 45 === 0,
            strikeHeld: seq % 45 < 15,
            strikeReleased: seq % 45 === 15,
            duckHeld: i > 5 && seq % 60 < 30,
          },
        };
        expect(match.receive(id, input)).toBe(true);
        if (seq % 6 === 0) expect(match.receive(id, input)).toBe(false);
      }
      match.advance();
      const events = match.session.drainEvents();
      if (seq % 3 !== 0) continue;
      const snapshot = match.snapshot("p7", events);
      const bytes = encodeSnapshot(snapshot);
      peakBytes = Math.max(peakBytes, bytes.byteLength);
      const decoded = decodeSnapshot(bytes);
      expect(decoded.checkpoint.state.controllers.map((c) => c.playerId)).toEqual(
        ids.map((id) => match.peers.get(id)!.playerId),
      );
      expect(decoded.remote.p7.duckHeld).toBe(snapshot.remote.p7.duckHeld);
      sawDuck ||= decoded.checkpoint.state.snowball?.athletes["player-7"].ducking === true;
    }
    expect(peakBytes).toBeLessThan(MAX_SNOWBALL_PACKET_BYTES);
    expect(sawDuck).toBe(true);
    expect(match.peers.get("p7")!.feedback.rejectionReasons["sequence-gap"]).toBe(1);
    expect(match.receive("p7", packet(match, "p7", 424, match.session.getTick() + 5))).toBe(true);
    const fullLedger = match.snapshot("p7", []);
    expect(fullLedger.dispositions).toHaveLength(128);
    const snow = fullLedger.checkpoint.state.snowball!;
    snow.shots = snow.activeIds.flatMap(ownerId => {
      snow.athletes[ownerId].sequence = SNOWBALL_MAX_SHOTS_PER_OWNER;
      return Array.from({ length: SNOWBALL_MAX_SHOTS_PER_OWNER }, (_, i) => ({
        ownerId, sequence: i + 1, spawnTick: fullLedger.tick, expiresTick: fullLedger.tick + SNOWBALL_FLIGHT_TICKS,
        x: 0, y: 0, z: SNOWBALL_STANDING_HEIGHT, vx: 256, vy: 0,
      }));
    });
    const fullLedgerBytes = encodeSnapshot(fullLedger);
    expect(fullLedgerBytes.byteLength).toBeLessThan(MAX_SNOWBALL_PACKET_BYTES);
    expect(decodeSnapshot(fullLedgerBytes)).toEqual(fullLedger);
    snow.shots.push(snow.shots[0]);
    expect(() => decodeSnapshot(encodeSnapshot(fullLedger))).toThrow("Invalid Snowball roster or projectiles");
    snow.shots.pop();
    snow.shots[snow.shots.length - 1] = snow.shots[0];
    expect(() => decodeSnapshot(encodeSnapshot(fullLedger))).toThrow("Invalid Snowball roster or projectiles");
    for (let i = 0; i < 11; i++) match.advance();
    expect(match.snapshot("p7", []).remote.p7).toEqual({ cancel: true });
    const snapshot = match.snapshot("p7", []);
    expect(() => decodeSnapshot(encodeSnapshot({
      ...snapshot,
      remote: { foreign: { duckHeld: true } },
    }))).toThrow("Invalid Snowball remote input");
  });

  it.each([false, true])("preserves Snowball appearances over reconnect and rematch (friends=%s)", (friends) => {
    const match = new MatchAuthority("winter", true, "snowball", true, friends);
    match.join("a", "A", TEAM_IDS[0]);
    match.join("b", "B", TEAM_IDS[0]);
    expect(match.lobby().shuffle).toBe(false);
    const teams = [...match.teamIds];
    expect(match.selectTeam("a", TEAM_IDS[1])).toBe(false);
    expect(match.selectAvatar("a", "wrong")).toBe(false);
    expect(match.selectAvatar("a", "cowboy")).toBe(true);
    expect(match.teamIds).toEqual(teams);
    match.drop("a");
    expect(match.selectAvatar("a", "keeper")).toBe(false);
    match.reconnect("a");
    match.suspend("a", false);
    match.ready("a");
    match.ready("b");
    expect(match.start("a")).toBe(true);
    advanceToPlay(match);
    expect(match.selectAvatar("a", "keeper")).toBe(false);
    if (friends) {
      match.admit("c", "C", "gators", "watch", "gentleman");
      expect(match.observers.has("c")).toBe(true);
      expect(match.selectAvatar("c", "keeper")).toBe(false);
      expect(match.playNext("c")).toBe(true);
      expect(match.peers.has("c")).toBe(false);
    }
    match.phase = "results";
    match.rematch("a");
    match.rematch("b");
    expect(match.lobby().phase).toBe("countdown");
    expect(match.lobby().seats.find(seat => seat.id === "a")).toMatchObject({ avatarColor: TEAM_IDS[0], skin: "cowboy" });
    expect(match.lobby().seats.find((seat) => seat.id === "b")?.avatarColor).toBe(TEAM_IDS[1]);
    if (friends) expect(match.lobby().seats.find(seat => seat.id === "c")).toMatchObject({ avatarColor: "owls", skin: "gentleman" });
  });

  it("reuses the earliest vacated Battle Royale color without moving other seats", () => {
    const match = new MatchAuthority("winter", true, "snowball");
    match.join("a", "Ada");
    match.join("b", "Bea");
    const c = match.join("c", "Cem", undefined, "witch");
    match.remove("b");
    expect(match.join("d", "Dev", undefined, "witch")).toMatchObject({
      playerId: "player-1", avatarColor: SNOWBALL_COLORS[1], skin: "witch",
    });
    expect(c).toMatchObject({ playerId: "player-2", avatarColor: SNOWBALL_COLORS[2], skin: "witch" });
  });

  it("keeps eliminated Snowball seats inert through reconnect", () => {
    const match = playing(3, "snowball");
    for (let i = 0; i < 90; i++) match.advance();
    const checkpoint = match.session.capture();
    const playerId = match.peers.get("p1")!.playerId;
    const athlete = checkpoint.state.snowball!.athletes[playerId];
    athlete.health = 0;
    athlete.phase = "empty";
    athlete.eliminatedTick = checkpoint.state.tick;
    athlete.actionStart = athlete.actionEnd = checkpoint.state.tick;
    athlete.ducking = false;
    checkpoint.state.snowball!.athletes["player-0"].hits = 3;
    const player = checkpoint.state.players.find(player => player.id === playerId)!;
    player.vx = player.vy = player.dashTicks = 0;
    match.session.restore(checkpoint);
    match.advance();
    expect(match.phase).toBe("playing");
    expect(match.receive("p1", packet(match, "p1"))).toBe(false);
    match.drop("p1");
    match.reconnect("p1");
    match.suspend("p1", false);
    expect(match.lobby().seats.find(seat => seat.id === "p1")).toMatchObject({ playerId, active: false, connected: true });
    expect(match.receive("p1", packet(match, "p1"))).toBe(false);
    expect(match.session.observe().snowball!.athletes[playerId].health).toBe(0);
  });

  it("returns connected Snowball players to a new lobby after a departure", () => {
    const match = playing(2, "snowball");
    match.phase = "results";
    match.drop("p1");
    match.rematch("p0");
    expect(match.phase).toBe("results");
    while (match.phase === "results") match.advance();
    expect(match.phase).toBe("waiting");
    expect(match.lobby().seats).toEqual([expect.objectContaining({ id: "p0", ready: true })]);
    match.join("new", "New");
    expect(match.start("p0")).toBe(false);
    match.ready("new");
    expect(match.start("p0")).toBe(true);
  });

  it.each([false, true])("freezes sparse Snowball kickoff seats with bot fill %s", fill => {
    const match = new MatchAuthority("snowball-roster", true, "snowball", false, true);
    match.join("a", "A");
    match.join("b", "B");
    match.join("c", "C", "gators", "keeper");
    match.remove("b");
    expect(match.lobby().fillBots).toBe(false);
    expect(match.setBotFill("c", true)).toBe(false);
    expect(match.setBotFill("a", fill)).toBe(true);
    match.ready("a");
    expect(match.start("a")).toBe(false);
    match.ready("c");
    expect(match.start("a")).toBe(true);
    expect(match.setBotFill("a", !fill)).toBe(false);
    advanceToPlay(match);
    expect(match.session.observe().players.map(player => player.id).sort()).toEqual(
      fill ? Array.from({length: 8}, (_, i) => `player-${i}`) : ["player-0", "player-2"]
    );
    expect(match.lobby().seats.find(seat => seat.id === "c")).toMatchObject({ playerId: "player-2", skin: "keeper", avatarColor: "owls", team: 0 });
    const state = match.session.capture().state;
    expect(state.snowball?.activeIds).toEqual(expect.arrayContaining(["player-0", "player-2"]));
  });
});

describe("Snowball teams", () => {
  it.each([
    { size: 2, privateRoom: false, friends: false },
    { size: 3, privateRoom: true, friends: false },
    { size: 4, privateRoom: true, friends: true },
  ])("starts a balanced $size versus $size court only once everyone is ready", ({ size, privateRoom, friends }) => {
    const match = new MatchAuthority("winter", privateRoom, "snowball-teams", false, friends);
    for (let i = 0; i < 2 * size; i++) match.admit(`p${i}`, `Player ${i}`);
    for (let i = 1; i < 2 * size; i++) match.ready(`p${i}`);
    expect(match.start("p1")).toBe(false);
    match.ready("p0");
    if (size < 4) {
      expect(match.phase).toBe("waiting");
      expect(match.start("outsider")).toBe(false);
      expect(match.start("p1")).toBe(true);
    }
    expect(match.phase).toBe("countdown");
    advanceToPlay(match);
    const roster = match.lobby().seats.map(seat => seat.playerId).sort();
    const { state } = decodeSnapshot(encodeSnapshot(match.snapshot("p0", []))).checkpoint;
    expect(state.players.map(player => player.id)).toEqual(roster);
    expect(state.players.filter(player => player.team === 0)).toHaveLength(size);
    expect(state.dodge!.balls.map(ball => ball.mode.holderId).sort()).toEqual(roster);
  });

  it("blocks undersized and uneven teams and cancels a countdown when a seat drops", () => {
    const match = new MatchAuthority("winter", true, "snowball-teams", false, true);
    for (const id of ["a", "b"]) {
      match.admit(id, id, undefined, "play", undefined, id === "a" ? 0 : 1);
      match.ready(id);
    }
    expect(match.start("a")).toBe(false);
    for (const id of ["c", "d"]) {
      match.admit(id, id, undefined, "play", undefined, 0);
      match.ready(id);
    }
    expect(match.start("a")).toBe(false);
    expect(match.selectSide("d", 1)).toBe(true);
    expect(match.start("a")).toBe(false);
    match.ready("d");
    expect(match.start("a")).toBe(true);
    match.admit("watcher", "Watch", undefined, "queue", "captain", 1);
    expect(match.observers.has("watcher")).toBe(true);
    match.drop("d");
    expect(match.phase).toBe("waiting");
    expect(match.start("a")).toBe(false);
    match.remove("d");
    expect(match.peers.get("watcher")).toMatchObject({ team: 1, skin: "captain", ready: false });
    advanceToPlay(match);
    expect(match.phase).toBe("waiting");
    match.ready("watcher");
    expect(match.start("watcher")).toBe(false);
    expect(match.start("a")).toBe(true);
  });

  it("keeps crouch held across team snapshots and treats dive as a single press", () => {
    const match = playing(4, "snowball-teams");
    const frame = packet(match, "p0", 1, match.session.getTick() + 2);
    expect(match.receive("p0", { ...frame, command: { slide: true, duckHeld: true, moveX: 1 } })).toBe(true);
    match.advance();
    match.advance();
    const snapshot = decodeSnapshot(encodeSnapshot(match.snapshot("p1", [])));
    expect(snapshot.remote.p0.duckHeld).toBe(true);
    expect(snapshot.remote.p0.slide).toBeUndefined();
    expect(match.receive("p0", { ...packet(match, "p0", 2), command: { duckHeld: false } })).toBe(true);
    match.advance();
    expect(match.snapshot("p1", []).remote.p0.duckHeld).toBe(false);
  });

  it("balances human seats and lets a player switch to a free side with the same skin", () => {
    const match = new MatchAuthority("winter", false, "snowball-teams", true);
    const a = match.join("a", "Ada", undefined, "keeper");
    const b = match.join("b", "Bea", undefined, "keeper");
    expect([a.playerId, b.playerId]).toEqual(["player-0", "player-4"]);
    expect(match.teamIds).toEqual(DEFAULT_TEAM_IDS);
    expect(match.lobby().shuffle).toBe(false);
    for (const id of ["c", "d", "e"]) match.join(id, id, undefined, "keeper", 1);
    expect(match.selectSide("a", 1)).toBe(false);
    match.remove("d");
    match.ready("a");
    expect(match.selectSide("a", 1)).toBe(true);
    expect(a).toMatchObject({ team: 1, playerId: "player-6", skin: "keeper", avatarColor: DEFAULT_TEAM_IDS[1], ready: false });
    expect(match.session.observeFor("a").controlledId).toBe(a.playerId);
    expect(validSnowballSeats(match.lobby())).toBe(true);
    expect(match.join("f", "Fay").playerId).toBe("player-0");
    const incorrect = match.lobby();
    incorrect.seats[0].avatarColor = DEFAULT_TEAM_IDS[0];
    expect(validSnowballSeats(incorrect)).toBe(false);
  });

  it("preserves sparse returning seats while balancing a friends rematch", () => {
    const match = new MatchAuthority("winter", true, "snowball-teams", false, true);
    const a = match.join("a", "Ada", undefined, "keeper", 1);
    const b = match.join("b", "Bea", undefined, "keeper");
    match.join("c", "Cem", undefined, "pilot", 1);
    match.join("d", "Dev", undefined, "witch", 0);
    // Preserve holes on both sides so a rematch cannot compact the roster.
    match.join("e", "Eve", undefined, "cowboy", 0);
    match.join("f", "Fay", undefined, "cowboy", 1);
    match.remove("c");
    match.remove("d");
    expect(match.setBotFill("a", false)).toBe(false);
    const identities = [a, b].map(({ playerId, team, skin, avatarColor }) => ({ playerId, team, skin, avatarColor }));
    match.drop("a");
    expect(match.reconnect("a")).toMatchObject(identities[0]);
    match.suspend("a", false);
    for (const id of ["a", "b", "e", "f"]) match.ready(id);
    expect(match.start("a")).toBe(true);
    advanceToPlay(match);
    const snapshot = decodeSnapshot(encodeSnapshot(match.snapshot("a", [])));
    expect(snapshot.sportId).toBe("snowball-teams");
    expect(snapshot.checkpoint.state.players.map(player => player.id)).toEqual(["player-0", "player-2", "player-4", "player-6"]);
    expect(snapshot.checkpoint.state.dodge).toBeTruthy();
    const input = packet(match, "a");
    expect(validateInput({ ...input, command: { slide: true } }, "snowball-teams")).toBeTruthy();
    expect(validateInput({ ...input, command: { pack: true } }, "snowball-teams")).toBeTruthy();
    expect(validateInput({ ...input, command: { pack: 1 } }, "snowball-teams")).toBeNull();
    expect(validateInput({ ...input, command: { pass: true, slide: true } }, "snowball-teams")).toBeNull();
    for (const sport of ["snowball", "snowball-teams"] as const) {
      expect(validateInput({ ...input, command: { duckHeld: true, slide: true } }, sport)).toBeTruthy();
      expect(validateInput({ ...input, command: { dash: true } }, sport)).toBeNull();
    }
    expect(validateInput({ ...input, command: { switch: true } }, "snowball-teams")).toBeNull();
    expect(match.selectSide("a", 0)).toBe(false);

    match.admit("watcher", "Watch", undefined, "watch", "captain", 1);
    expect(match.lobby().seats).toHaveLength(4);
    expect(match.playNext("watcher")).toBe(true);
    const checkpoint = match.session.capture();
    checkpoint.state.phase = "results";
    checkpoint.state.phaseTicks = 0;
    match.session.restore(checkpoint);
    match.advance();
    const roster = match.lobby().result!.roster;
    expect(roster).toHaveLength(4);
    expect(roster.every(entry => entry.kind === "human")).toBe(true);
    expect(roster.find(entry => entry.participantId === "a")).toMatchObject(identities[0]);
    for (const entry of roster) expect(entry.avatarColor).toBe(DEFAULT_TEAM_IDS[entry.team]);

    for (const id of ["a", "b", "e", "f"]) match.rematch(id);
    expect(match.lobby()).toMatchObject({ sportId: "snowball-teams", epoch: 2, phase: "countdown", queue: ["f"] });
    expect(match.start("a")).toBe(false);
    expect(match.peers.get("a")).toMatchObject(identities[0]);
    expect(match.peers.get("b")).toMatchObject(identities[1]);
    expect(match.peers.get("watcher")).toMatchObject({ team: 1, playerId: "player-5", skin: "captain", avatarColor: DEFAULT_TEAM_IDS[1] });
    match.drop("a");
    expect(match.phase).toBe("waiting");
    match.drop("f");
    match.reconnect("f");
    expect(match.queue).toEqual(["f"]);
    expect(match.peers.has("f")).toBe(false);
    expect(match.peers.size).toBe(4);
    match.admit("next", "Next", undefined, "play", "pilot", 1);
    expect(match.queue).toEqual([]);
    expect(match.peers.get("f")).toMatchObject({ team: 1, playerId: "player-6" });
    expect(match.peers.get("next")).toMatchObject({ team: 0, playerId: "player-1", skin: "pilot" });
    match.reconnect("a");
    expect(match.phase).toBe("countdown");
    advanceToPlay(match);
    expect(match.lobby().lineup?.map(entry => entry.participantId).sort()).toEqual(["a", "b", "e", "f", "next", "watcher"]);
  });

  it.each(["drop", "suspend"] as const)("keeps a hittable neutral athlete on %s and discards pre-interruption commands", action => {
    const match = playing(4, "snowball-teams");
    const id = "p1", playerId = match.peers.get(id)!.playerId;
    const press = packet(match, id);
    const release = packet(match, id, 2, press.tick + 8);
    expect(match.receive(id, { ...press, command: { strikePressed: true, strikeHeld: true } })).toBe(true);
    expect(match.receive(id, { ...release, command: { strikeReleased: true } })).toBe(true);
    match.advance();
    expect(match.session.observeFor(id).players.find(player => player.id === playerId)?.charging).toBe(true);

    if (action === "drop") match.drop(id);
    else match.suspend(id, true);
    const paused = match.snapshot(id, []);
    expect(paused.remote[id]).toBeUndefined();
    expect(paused.terminalSeq).toBe(2);
    expect(paused.feedback.rejectionReasons.inactive).toBe(1);
    expect(paused.checkpoint.state.controllers.find(controller => controller.id === id)).toMatchObject({ active: false, playerId });
    const target = paused.checkpoint.state.players.find(player => player.id === playerId)!;
    expect(target.charging).toBe(false);

    const dodge = paused.checkpoint.state.dodge!;
    const shot = dodge.balls[0];
    Object.assign(shot.mode, {
      state: "hostile-flight", passerId: shot.mode.holderId, holderId: null,
      attackingTeam: 0, receivingTeam: 1, throwId: ++dodge.throwSerial!, releaseTick: paused.tick,
      lastX: target.x - 10 * 256 + 1, lastY: target.y,
    });
    Object.assign(shot.physical, {
      x: target.x - 10 * 256 + 1, y: target.y, z: SNOWBALL_STANDING_HEIGHT,
      vx: DODGE.quickSpeed, vy: 0, vz: 0, passTick: paused.tick,
    });
    paused.checkpoint.state.possessionId = null;
    match.session.restore(paused.checkpoint);
    for (let i = 0; i < 10; i++) match.advance();
    expect(match.session.observe().dodge!.athletes[playerId].lives).toBe(2);
    expect(match.session.drainEvents()).toContainEqual(expect.objectContaining({ type: "snow-splat", playerId }));

    if (action === "drop") match.reconnect(id);
    match.suspend(id, false);
    const fresh = packet(match, id, action === "drop" ? 1 : 3);
    expect(fresh.revision).toBe(press.revision + 2);
    expect(fresh.generation).toBe(press.generation + (action === "drop" ? 1 : 0));
    expect(match.receive(id, { ...release, tick: fresh.tick })).toBe(false);
    expect(match.receive(id, { ...fresh, command: {} })).toBe(true);
    match.advance();
    expect(match.session.observeFor(id)).toMatchObject({ controlledId: playerId, dodge: { athletes: { [playerId]: { lives: 2, pendingThrow: null } } } });
    expect(match.session.drainEvents().some(event => event.type === "dodge-throw")).toBe(false);
  });

  it("leaves silent and permanently departed athletes idle until the next kickoff", () => {
    const match = playing(4, "snowball-teams");
    const playerId = match.peers.get("p1")!.playerId;
    const before = match.session.observe().players;
    for (let i = 0; i < NETWORK_LIMITS.botTicks + 120; i++) match.advance();
    expect(match.lobby().seats.every(seat => !seat.active)).toBe(true);
    expect(match.session.observe().players).toEqual(before);
    expect(match.snapshot("p1", []).feedback.botTransitions).toBe(0);

    match.remove("p1");
    expect(() => match.reconnect("p1")).toThrow("Seat expired");
    expect(match.canJoin()).toBe(false);
    const lobby = match.lobby();
    expect(lobby.seats).toHaveLength(3);
    expect(lobby.lineup).toHaveLength(4);
    expect(lobby.lineup).toContainEqual(expect.objectContaining({ playerId, participantId: "p1", name: "Guest 1" }));
    expect(validSnowballSeats(lobby)).toBe(true);
    expect(validSnowballSeats({ ...lobby, lineup: lobby.lineup!.filter(entry => entry.playerId !== playerId) })).toBe(false);
    const checkpoint = match.session.capture();
    checkpoint.state.phase = "results";
    match.session.restore(checkpoint);
    match.advance();
    expect(match.lobby().result?.roster).toContainEqual(expect.objectContaining({ kind: "human", playerId, participantId: "p1" }));
    for (const id of ["p0", "p2", "p3"]) match.rematch(id);
    expect(match.phase).toBe("results");
    while (match.phase === "results") match.advance();
    expect(match.lobby()).toMatchObject({ phase: "waiting", epoch: 2 });
    expect(match.start("p0")).toBe(false);
    expect(match.join("replacement", "New").playerId).toBe(playerId);
    match.ready("replacement");
    expect(match.start("p0")).toBe(true);
  });

  it("reconnects an eight-player court while throws fly and personal supplies pack", () => {
    const match = new MatchAuthority("winter", false, "snowball-teams");
    const ids = Array.from({ length: 8 }, (_, i) => `p${i}`);
    for (const id of ids) {
      match.join(id, id);
      match.ready(id);
    }
    expect(match.phase).toBe("countdown");
    advanceToPlay(match);
    const seq = 1;
    for (const id of ids) {
      const team = match.peers.get(id)!.team;
      const aim = team === 0 ? 128 : 0;
      const tick = match.session.getTick() + 1;
      expect(match.receive(id, { ...packet(match, id, seq, tick), command: { aim, strikePressed: true, strikeHeld: true } })).toBe(true);
      expect(match.receive(id, { ...packet(match, id, seq + 1, tick + 1), command: { aim, strikeReleased: true } })).toBe(true);
      const pack = id === ids[0] ? { pack: true } : id === ids[7] ? { strikePressed: true } : {};
      expect(match.receive(id, {
        ...packet(match, id, seq + 2, tick + DODGE.throwTell + 2),
        command: { aim, ...pack },
      })).toBe(true);
    }
    for (let i = 0; i < DODGE.throwTell + 3; i++) match.advance();
    const before = match.session.capture().state.dodge!;
    expect(before.balls).toHaveLength(8);
    expect(before.balls.map(b => b.mode.state)).toEqual(Array(8).fill("hostile-flight"));
    const packingId = match.peers.get(ids[0])!.playerId;
    const returning = match.peers.get(ids[7])!;
    const playerId = returning.playerId;
    expect(before.athletes[packingId].packUntil).toBeGreaterThan(match.session.getTick());
    expect(before.athletes[playerId].packUntil).toBe(before.athletes[packingId].packUntil);
    expect(Object.entries(before.athletes).filter(([id]) => id !== packingId && id !== playerId)
      .every(([, a]) => a.packUntil === 0)).toBe(true);
    const generation = returning.generation;
    match.drop(returning.id);
    expect(match.reconnect(returning.id)).toMatchObject({ playerId, generation: generation + 1 });
    match.suspend(returning.id, false);
    const snapshot = match.snapshot(returning.id, match.session.drainEvents());
    const bytes = encodeSnapshot(snapshot);
    expect(bytes.byteLength).toBeLessThan(MAX_SNOWBALL_PACKET_BYTES);
    const decoded = decodeSnapshot(bytes);
    expect(decoded).toEqual(snapshot);
    expect(decoded.checkpoint.state.dodge!.balls).toEqual(before.balls);
    expect(decoded.checkpoint.state.dodge!.athletes[packingId].packUntil).toBe(before.athletes[packingId].packUntil);
    expect(decoded.checkpoint.state.dodge!.athletes[playerId].packUntil).toBe(0);
    const resumed = createCryptballSession({ sportId: "snowball-teams" });
    resumed.restore(decoded.checkpoint);
    expect(resumed.capture()).toEqual(snapshot.checkpoint);

    const bounded = structuredClone(snapshot);
    bounded.checkpoint.state.dodge!.balls = Array.from({ length: SNOW_TEAM_BALL_LIMIT }, (_, i) => {
      const ball = structuredClone(before.balls[i % before.balls.length]);
      return { ...ball, id: `dodge-${i}`, mode: { ...ball.mode, throwId: i + 1 } };
    });
    bounded.checkpoint.state.dodge!.throwSerial = SNOW_TEAM_BALL_LIMIT;
    bounded.terminalSeq = bounded.ack = 0;
    bounded.receivedSeq = 128;
    bounded.dispositions = Array.from({ length: 128 }, (_, i) =>
      ({ seq: i + 1, requestedTick: 0, status: "rejected", reason: "sequence-gap" }),
    );
    // A catch-up packet can include impacts from before its checkpoint.
    for (let i = 0; i < SNOW_TEAM_BALL_LIMIT; i++) {
      const ball = bounded.checkpoint.state.dodge!.balls[i];
      bounded.events.push({
        type: "snow-splat", tick: bounded.tick, epoch: bounded.epoch, counter: i + 1,
        ballId: ball.id, throwId: i + 1, contact: "cover", coverId: "yard-cabin",
        x: ball.physical.x, y: ball.physical.y, z: ball.physical.z,
      });
    }
    expect(decodeSnapshot(encodeSnapshot(bounded))).toEqual(bounded);
    bounded.checkpoint.state.dodge!.balls.push(before.balls[0]);
    expect(() => decodeSnapshot(encodeSnapshot(bounded))).toThrow(/Invalid Snowball team roster/);
  });
});
