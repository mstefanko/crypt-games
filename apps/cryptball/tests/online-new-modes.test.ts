import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import type { CommandFrame } from "../sim/contract";
import { createCryptballSession } from "../sim/session";
import { aimHeading, FIXED } from "../sim/rules";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import {
  decodeSnapshot,
  encodeSnapshot,
  heldCommand,
  MAX_PACKET_BYTES,
  NETWORK_LIMITS,
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  validateInput,
} from "../protocol";

it.each(["snowball", "snowball-teams"] as const)("validates a neutral %s fake edge on the wire", sport => {
  const packet = {
    epoch: 1, generation: 1, revision: 0, seq: 1, tick: 10,
    command: { fake: true, strikeHeld: false, moveX: 1, aim: 8 },
  };
  expect(validateInput(packet, sport)).toEqual(packet);
  expect(heldCommand(packet.command, sport)).toMatchObject({ strikeHeld: false, moveX: 1, aim: 8 });
  expect(heldCommand(packet.command, sport)).not.toHaveProperty("fake");
  expect(validateInput(packet, "crypt-dodge")).toBeNull();
  expect(validateInput({ ...packet, command: { fake: "yes" } }, sport)).toBeNull();
  for (const flag of ["strikeHeld", "strikePressed", "strikeReleased", "duckHeld", "slide", "pack", "cancel"])
    expect(validateInput({ ...packet, command: { ...packet.command, [flag]: true } }, sport)).toBeNull();
});

function start(
  sport: "crypt-dodge" | "crypt-guardian",
  humans: number,
  room = "new-modes",
) {
  const authority = new MatchAuthority(room, true, sport);
  for (let i = 0; i < humans; i++) {
    authority.join(`p${i}`, `Player ${i}`);
    authority.ready(`p${i}`);
  }
  if (humans < authority.capacity) expect(authority.start()).toBe(true);
  for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS; i++) authority.advance();
  return authority;
}

function rescueFixture() {
  const authority = start("crypt-guardian", 2, "guardian-rescue-network");
  for (let i = 0; i < MULTIPLAYER_OPENING_TICKS; i++) authority.advance();
  const checkpoint = authority.session.capture(),
    state = checkpoint.state;
  state.guardian!.nextAttack = 1000000;
  const rescuer = state.players.find(
    (p) => p.id === authority.peers.get("p0")!.playerId,
  )!;
  const down = state.players.find(
    (p) => p.id === authority.peers.get("p1")!.playerId,
  )!;
  rescuer.x = 0;
  rescuer.y = 40 * 256;
  down.x = 10 * 256;
  down.y = 40 * 256;
  state.guardian!.athletes[down.id].hp = 0;
  state.guardian!.athletes[down.id].status = "down";
  authority.session.restore(checkpoint);
  const sequences = new Map([...authority.peers.keys()].map((id) => [id, 0]));
  function send(
    id: string,
    command: CommandFrame,
    tick = authority.session.getTick() + 1,
  ) {
    const peer = authority.peers.get(id)!;
    const seq = sequences.get(id)! + 1;
    sequences.set(id, seq);
    return authority.receive(id, {
      epoch: authority.epoch,
      generation: peer.generation,
      seq,
      tick,
      revision: authority.session.getControllerRevision(id)!,
      command,
    });
  }
  function advance(command: CommandFrame, sendHelper = true) {
    for (const id of authority.peers.keys())
      if (id !== "p0" || sendHelper)
        expect(send(id, id === "p0" ? command : {})).toBe(true);
    authority.advance();
  }
  return { authority, send, advance, downId: down.id, rescuerId: rescuer.id };
}

describe("new mode multiplayer contracts", () => {
  it("admits a delayed Snowball pack once, broadcasts the result and clears queued packs on suspension", () => {
    const authority = new MatchAuthority("snowball-pack", true, "snowball");
    for (const id of ["p0", "p1"]) {
      authority.join(id, "Player");
      authority.ready(id);
    }
    expect(authority.start()).toBe(true);
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) authority.advance();
    const p0 = authority.peers.get("p0")!;
    const checkpoint = authority.session.capture();
    const athlete = checkpoint.state.snowball!.athletes[p0.playerId];
    athlete.phase = "empty";
    athlete.actionStart = athlete.actionEnd = checkpoint.state.tick;
    authority.session.restore(checkpoint);
    authority.suspend("p0", false);

    const pack = {
      epoch: authority.epoch,
      generation: p0.generation,
      revision: authority.session.getControllerRevision("p0")!,
      seq: 1,
      tick: authority.session.getTick() + 5,
      command: { pack: true },
    };
    expect(validateInput(pack)).toBeNull();
    expect(validateInput({ ...pack, command: { pack: 1 } }, "snowball")).toBeNull();
    expect(validateInput(pack, "snowball")).toEqual(pack);
    expect(heldCommand(pack.command, "snowball").pack).toBeUndefined();
    expect(() => createCryptballSession().step(pack.command)).toThrow("Invalid command");
    // Three in-flight ticks model roughly 50 ms of one-way delay.
    for (let i = 0; i < 3; i++) authority.advance();
    expect(authority.receive("p0", pack)).toBe(true);
    expect(authority.receive("p0", pack)).toBe(false);
    while (authority.session.getTick() <= pack.tick) authority.advance();
    const remote = decodeSnapshot(encodeSnapshot(authority.snapshot("p1", [])));
    expect(remote.checkpoint.state.snowball!.athletes[p0.playerId]).toMatchObject({
      phase: "gather",
      actionStart: pack.tick,
    });
    expect(p0.effective.pack).toBeUndefined();

    const queued = { ...pack, seq: 2, tick: authority.session.getTick() + NETWORK_LIMITS.maxFutureTicks - 1 };
    expect(authority.receive("p0", queued)).toBe(true);
    authority.suspend("p0", true);
    expect(p0.queue).toHaveLength(0);
    expect(p0.held.pack).toBeUndefined();
    expect(authority.receive("p0", queued)).toBe(false);
  });

  it("permits a ready solo guardian seat with one bot, retaining the wake tell", () => {
    const m = start("crypt-guardian", 1);
    expect(m.phase).toBe("playing");
    expect(m.session.observe().phase).toBe("ready");
    expect(m.session.observe().players).toHaveLength(2);
    expect(m.session.capture().state.controllers).toHaveLength(1);
    expect(m.session.observe().guardian?.hp).toBe(300);
  });

  it("retains dodge opening possession and excludes single-human competitive starts", () => {
    const solo = new MatchAuthority("solo-dodge", true, "crypt-dodge");
    solo.join("p", "Player");
    solo.ready("p");
    expect(solo.start()).toBe(false);
    const m = start("crypt-dodge", 2);
    expect(m.session.observe().phase).toBe("ready");
    expect(m.session.observe().dodge).not.toBeNull();
  });

  it("holds revive only in guardian and never repeats a dodge/dive edge", () => {
    const command = {
      pass: true,
      passHeld: true,
      slide: true,
      strikePressed: true,
      strikeHeld: false,
    };
    expect(heldCommand(command, "crypt-guardian")).toMatchObject({
      passHeld: true,
    });
    expect(heldCommand(command, "crypt-guardian").slide).toBeUndefined();
    expect(heldCommand(command, "crypt-dodge").slide).toBeUndefined();
    expect(heldCommand(command, "crypt-dodge").passHeld).toBeUndefined();
    expect(heldCommand(command, "crypt-guardian").pass).toBeUndefined();
    const packet = {
      epoch: 1,
      generation: 1,
      seq: 1,
      tick: 1,
      revision: 0,
      command: { passHeld: true },
    };
    expect(validateInput(packet)?.command.passHeld).toBe(true);
    expect(
      validateInput({ ...packet, command: { passHeld: "yes" } }),
    ).toBeNull();
  });

  it("retries the same guardian, while a different room selects its own descriptor", () => {
    const m = start("crypt-guardian", 1, "guardian-retry");
    const descriptor = structuredClone(
      m.session.observe().guardian!.descriptor,
    );
    m.phase = "results";
    m.rematch("p0");
    expect(m.session.observe().guardian!.descriptor).toEqual(descriptor);
    expect(m.lobby()).toMatchObject({ phase: "countdown", countdown: MULTIPLAYER_LOBBY_TICKS });
    for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS; i++) m.advance();
    expect(m.session.observe().guardian!.descriptor).toEqual(descriptor);
    const other = start("crypt-guardian", 1, "guardian-other");
    expect(other.session.observe().guardian!.descriptor.seed).not.toBe(
      descriptor.seed,
    );
  });

  for (const sport of ["crypt-dodge", "crypt-guardian"] as const) {
    it(`${sport} restores full mode state and retains distinct mode-sized seats across takeover`, () => {
      const count = sport === "crypt-guardian" ? 2 : 4;
      const m = start(sport, count);
      const seats = [...m.peers.values()].map((p) => p.playerId);
      expect(new Set(seats).size).toBe(count);
      // Bots cover every seat without reassigning or resurrecting an athlete.
      for (let i = 0; i < count; i++) m.suspend(`p${i}`, true);
      const replica = createCryptballSession();
      let maxBytes = 0;
      for (let tick = 0; tick < 1200 && m.phase === "playing"; tick++) {
        m.advance();
        const events = m.session.drainEvents();
        if (tick % 73 !== 0) continue;
        const bytes = encodeSnapshot(m.snapshot("p0", events));
        maxBytes = Math.max(maxBytes, bytes.length);
        const decoded = decodeSnapshot(bytes);
        replica.restore(decoded.checkpoint);
        expect(replica.capture()).toEqual(decoded.checkpoint);
        const restored = createCryptballSession();
        restored.restore(replica.capture());
        replica.stepParticipants({});
        restored.stepParticipants({});
        expect(restored.capture()).toEqual(replica.capture());
      }
      expect(maxBytes).toBeGreaterThan(0);
      expect(maxBytes).toBeLessThanOrEqual(MAX_PACKET_BYTES);
      const modeState = structuredClone(
        sport === "crypt-dodge"
          ? m.session.observe().dodge
          : m.session.observe().guardian,
      );
      m.drop("p0");
      m.reconnect("p0");
      m.suspend("p0", false);
      expect([...m.peers.values()].map((p) => p.playerId)).toEqual(seats);
      expect(
        sport === "crypt-dodge"
          ? m.session.observe().dodge
          : m.session.observe().guardian,
      ).toEqual(modeState);
    });
  }
  it("requires a continuous network revive hold and cancels it on release without passing", () => {
    const { authority, advance, downId } = rescueFixture();
    for (let tick = 0; tick < 45; tick++) advance({ passHeld: true });
    expect(
      authority.session.observe().guardian!.athletes[downId],
    ).toMatchObject({ status: "down", reviveTicks: 45 });
    advance({ passHeld: false });
    expect(
      authority.session.observe().guardian!.athletes[downId].reviveTicks,
    ).toBe(0);
    for (let tick = 0; tick < 89; tick++) advance({ passHeld: true });
    expect(authority.session.observe().guardian!.athletes[downId].status).toBe(
      "down",
    );
    advance({ passHeld: true });
    expect(
      authority.session.observe().guardian!.athletes[downId],
    ).toMatchObject({ status: "active", hp: 2, revives: 1 });
    expect(
      authority.session.drainEvents().filter((e) => e.type === "pass"),
    ).toEqual([]);
  });

  it("an expired revive release cancels held rescue immediately instead of completing it late", () => {
    const { authority, send, advance, downId } = rescueFixture();
    for (let tick = 0; tick < 82; tick++) advance({ passHeld: true });
    const lastRequested = authority.session.getTick();
    for (let tick = 0; tick < 4; tick++) advance({}, false);
    expect(
      authority.session.observe().guardian!.athletes[downId].reviveTicks,
    ).toBe(86);
    expect(send("p0", { passHeld: false }, lastRequested + 1)).toBe(false);
    advance({}, false);
    expect(
      authority.session.observe().guardian!.athletes[downId],
    ).toMatchObject({ status: "down", reviveTicks: 0, revives: 0 });
    for (let tick = 0; tick < 8; tick++) advance({ passHeld: false });
    expect(authority.session.observe().guardian!.athletes[downId].status).toBe(
      "down",
    );
  });

  it("downed reconnect keeps the same soul, health and once-per-encounter rescue budget", () => {
    const { authority, downId } = rescueFixture();
    const before = structuredClone(
      authority.session.observe().guardian!.athletes[downId],
    );
    authority.drop("p1");
    authority.reconnect("p1");
    authority.suspend("p1", false);
    expect(authority.session.observe().guardian!.athletes[downId]).toEqual(
      before,
    );
    expect(
      authority.session.capture().state.controllers.find((c) => c.id === "p1")!
        .playerId,
    ).toBe(downId);
    const replica = createCryptballSession();
    replica.restore(
      decodeSnapshot(encodeSnapshot(authority.snapshot("p1", []))).checkpoint,
    );
    expect(replica.observe().guardian!.athletes[downId]).toEqual(before);
  });
});

it.each([
  { sharedVictim: false, swapBalls: false, delay: 0 },
  { sharedVictim: false, swapBalls: true, delay: 2 },
  { sharedVictim: true, swapBalls: false, delay: 2 },
  { sharedVictim: true, swapBalls: true, delay: 0 },
])("preserves simultaneous fire outcomes through transport ($sharedVictim, $swapBalls, $delay)", ({
  sharedVictim, swapBalls, delay,
}) => {
  const match = new MatchAuthority("fire-return", true, "crypt-dodge", false, true);
  for (let i = 0; i < 4; i++) {
    match.join(`p${i}`, `Player ${i}`);
  }
  expect(match.start("p0")).toBe(true);
  for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) match.advance();

  const seeded = match.session.capture();
  const { state } = seeded;
  const dodge = state.dodge!;
  const [p0, p1, p2, p3] = state.players;
  const throwers = sharedVictim ? [p0, p1] : [p0, p2];
  const targets = sharedVictim ? [p2, p2] : [p3, p1];
  const positions = sharedVictim
    ? [[-55, -18], [-55, 18], [24, 0], [80, 65]]
    : [[-55, -18], [-24, 18], [55, -18], [24, 18]];
  state.phase = "play";
  state.phaseTicks = 0;
  dodge.subphase = "live";
  for (const [i, player] of state.players.entries()) {
    player.x = positions[i][0] * FIXED;
    player.y = positions[i][1] * FIXED;
  }
  const headings = throwers.map((player, i) =>
    aimHeading(targets[i].x - player.x, targets[i].y - player.y),
  );
  for (const [i, holder] of throwers.entries()) {
    const record = dodge.balls[swapBalls ? 1 - i : i];
    Object.assign(record.mode, {
      state: "held",
      holderId: holder.id,
      attackingTeam: null,
      receivingTeam: holder.team,
    });
    Object.assign(record.physical, { lastTouch: holder.id, vx: 0, vy: 0, vz: 0 });
    record.retired = false;
    record.possessionTeam = holder.team;
    record.possessionDeadline = state.tick + DODGE.possessionTicks;
    record.transferAt = 0;
    dodge.athletes[holder.id].fireReturnUntil = state.tick + DODGE.fireReturnTicks;
  }
  const primary = dodge.balls[0];
  state.possessionId = primary.mode.holderId;
  dodge.possessionTeam = primary.possessionTeam;
  dodge.possessionDeadline = primary.possessionDeadline;
  dodge.transferAt = primary.transferAt;
  match.session.restore(seeded);

  const replica = createCryptballSession({ sportId: "crypt-dodge" });
  const snapshot = (id: string, events = match.session.drainEvents()) => {
    const bytes = encodeSnapshot(id === "observer"
      ? match.observerSnapshot(events)
      : match.snapshot(id, events));
    expect(bytes.length).toBeLessThanOrEqual(MAX_PACKET_BYTES);
    return decodeSnapshot(bytes);
  };
  const send = (id: string, command: CommandFrame, tick = match.session.getTick() + 1) => {
    const peer = match.peers.get(id)!;
    expect(match.receive(id, {
      epoch: match.epoch,
      generation: peer.generation,
      seq: peer.lastSeq + 1,
      revision: match.session.getControllerRevision(id)!,
      tick,
      command,
    })).toBe(true);
  };
  const throwerIds = throwers.map((player) =>
    state.controllers.find((controller) => controller.playerId === player.id)!.id,
  );
  replica.restore(snapshot("p0").checkpoint);
  expect(replica.capture()).toEqual(match.session.capture());

  const inputTick = match.session.getTick() + 1;
  for (const [i, id] of throwerIds.entries())
    send(id, { aim: headings[i], strikePressed: true }, inputTick + delay);
  const advance = () => {
    for (const id of match.peers.keys())
      if (!throwerIds.includes(id)) send(id, {});
    match.advance();
  };
  for (let tick = 0; tick <= delay; tick++) advance();
  const launchTick = inputTick + delay + DODGE.throwTell;
  const windup = snapshot("p0");
  replica.restore(windup.checkpoint);
  while (match.session.getTick() < launchTick) {
    for (const id of throwerIds) send(id, {});
    advance();
    replica.stepParticipants({});
  }
  const released = snapshot("p0");
  expect(replica.capture()).toEqual(released.checkpoint);
  const launches = released.events.filter((e) => e.type === "dodge-throw");
  expect(launches.map((e) => e.tick)).toEqual([launchTick, launchTick]);
  expect(new Set(launches.map((e) => e.ballId))).toEqual(new Set(["dodge-0", "dodge-1"]));
  expect(new Set(launches.map((e) => e.throwId)).size).toBe(2);
  expect(launches.every((e) => e.origin?.seq === 1)).toBe(true);
  expect(released.checkpoint.state.dodge!.balls.every((b) => b.mode.fireReturn)).toBe(true);

  const reconnectId = throwerIds[0];
  match.drop(reconnectId);
  match.reconnect(reconnectId);
  match.suspend(reconnectId, false);
  const rejoined = snapshot(reconnectId);
  expect(rejoined.generation).toBe(released.generation + 1);
  expect(rejoined.events).toEqual([]);
  expect(rejoined.checkpoint.state.dodge!.balls.map((b) => b.mode))
    .toEqual(released.checkpoint.state.dodge!.balls.map((b) => b.mode));
  replica.restore(rejoined.checkpoint);
  for (let tick = 0; tick < 28; tick++) {
    for (const id of throwerIds) send(id, {});
    advance();
    replica.stepParticipants({});
  }
  const observer = match.admit("watcher", "Watcher", undefined, "watch");
  expect("queued" in observer).toBe(true);
  const observed = snapshot("observer");
  expect(observed.observer).toBe(true);
  expect(replica.capture()).toEqual(observed.checkpoint);
  const dings = observed.events.filter((e) => e.type === "dodge-ding");
  expect(dings).toHaveLength(sharedVictim ? 1 : 2);
  for (const ding of dings) {
    const launch = launches.find((e) => e.ballId === ding.ballId);
    expect(ding.throwId).toBe(launch?.throwId);
    expect(ding.origin?.participantId).toBe(launch?.origin?.participantId);
    expect(ding.origin?.seq).toBe(launch?.origin?.seq);
  }
  expect(dings.map((e) => e.playerId).sort()).toEqual([...new Set(targets.map((p) => p.id))].sort());
  const caughtUp = createCryptballSession();
  caughtUp.restore(observed.checkpoint);
  const confirmed = caughtUp.observe().dodge!;
  expect(confirmed.balls.map((b) => b.mode.fireReturn)).toEqual([false, false]);
  expect(confirmed.balls.map((b) => b.mode.hitClaim)).toEqual(
    (swapBalls ? targets.slice().reverse() : targets).map((p) => p.id),
  );
  for (const victim of targets) {
    expect(confirmed.athletes[victim.id].lives).toBe(DODGE.lives - 1);
    expect(confirmed.athletes[victim.id].downUntil).toBeGreaterThan(observed.tick);
  }
  for (let tick = 0; tick < 30; tick++) {
    replica.stepParticipants({});
    caughtUp.stepParticipants({});
  }
  expect(caughtUp.capture()).toEqual(replica.capture());
});
