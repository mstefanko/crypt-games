import { afterEach, beforeEach, it, expect, vi } from "vitest";
const fake = vi.hoisted(() => ({
  messages: new Map<string, (v: unknown) => void>(),
  signals: new Map<string, () => void>(),
  sent: [] as [string, unknown][],
  joins: [] as Record<string, unknown>[],
  reconnects: [] as string[],
  rejectReservation: false,
  reconnectFailures: 0,
  leaves: 0,
  onLeave: undefined as ((code: number) => void) | undefined,
}));
vi.mock("@colyseus/sdk", () => {
  const room = {
    roomId: "room",
    sessionId: "p0",
    reconnectionToken: "room:secret",
    reconnection: { enabled: true, minUptime: 0 },
    onMessage: (type: string, cb: (v: unknown) => void) =>
      fake.messages.set(type, cb),
    onDrop: (cb: () => void) => fake.signals.set("drop", cb),
    onReconnect: (cb: () => void) => fake.signals.set("reconnect", cb),
    onLeave: (cb: (code: number) => void) => { fake.onLeave = cb; },
    onError: () => {},
    send: (type: string, data: unknown) => fake.sent.push([type, data]),
    leave: async () => { fake.leaves++; },
    connection: { close: () => {} },
  };
  return {
    Client: class {
      async consumeSeatReservation() {
        if (fake.rejectReservation) throw Error("Court filled while connecting");
        return room;
      }
      async joinOrCreate(_name: string, options: Record<string, unknown>) {
        fake.joins.push(options);
        return room;
      }
      async reconnect(token: string) {
        fake.reconnects.push(token);
        if (fake.reconnectFailures-- > 0) throw Error("seat reservation expired");
        return room;
      }
      async joinById(_code: string, options: Record<string, unknown>) {
        fake.joins.push(options);
        return room;
      }
    },
  };
});
import { createOnlineSession } from "../src/online/session";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { MatchAuthority } from "../../cryptball-server/src/model";
import { encodeSnapshot, PROTOCOL, REMATCH_EXPIRED, MULTIPLAYER_LOBBY_TICKS, MULTIPLAYER_OPENING_TICKS, TICK_MS, type InputPacket } from "../protocol";
import { createCryptballSession, SPORT_IDS } from "../sim/session";
import { WinterFakes } from "../src/snowball-visuals";
import { snowballDuelRival } from "../src/snowball-warning";
function advanceToPlay(match: MatchAuthority) {
  for (let i = 0; i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS; i++) match.advance();
}
let now = 0;
afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  fake.messages.clear();
  fake.signals.clear();
  fake.sent.length = 0;
  fake.joins.length = 0;
  fake.reconnects.length = 0;
  fake.rejectReservation = false;
  fake.reconnectFailures = 0;
  fake.leaves = 0;
  fake.onLeave = undefined;
  const storage = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
it("waits for authoritative Snowball queue changes and permits opt-out in countdown", async () => {
  const match = new MatchAuthority("room", true, "snowball-teams", false, true);
  match.admit("p0", "Viewer", undefined, "watch");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball-teams", groupKey: "group" });
  await client.connect("join", "room");
  const receiveLobby = fake.messages.get("lobby")!;
  receiveLobby(match.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(match.observerSnapshot([])));

  client.toggleNextMatchQueue();
  client.toggleNextMatchQueue();
  expect(fake.sent.filter(([type]) => type === "play-next")).toHaveLength(1);
  expect(client.queueRequestPending).toBe(true);
  expect(client.lobby?.queue).toEqual([]);

  const viewer = { ...match.lobby().spectators![0]!, queued: true };
  const countdown = { ...match.lobby(), phase: "countdown", spectators: [viewer], queue: ["p0"] };
  receiveLobby(countdown);
  expect(client.queueRequestPending).toBe(false);
  client.toggleNextMatchQueue();
  expect(fake.sent.filter(([type]) => type === "leave-queue")).toHaveLength(1);
  expect(client.queueRequestPending).toBe(true);
  receiveLobby({ ...countdown, spectators: [{ ...viewer, queued: false }], queue: [] });
  expect(client.queueRequestPending).toBe(false);
  expect(client.spectator).toBe(true);
  expect(client.sittingOut).toBe(false);

  match.remove("p0");
  match.join("p0", "Returning player");
  receiveLobby({ ...match.lobby(), phase: "results" });
  receiveLobby({ ...countdown, epoch: 2 });
  expect(client.sittingOut).toBe(true);
  receiveLobby({ ...countdown, epoch: 2, spectators: [{ ...viewer, queued: false }], queue: [] });
  expect(client.sittingOut).toBe(false);
});
it("corrects and replays an in-flight hockey carry turn and dash from canonical pocket state", async () => {
  const authority = new MatchAuthority("room", true, "cryptcheck");
  for (const id of ["p0", "p1", "p2", "p3"]) {
    authority.join(id, "Guest");
    authority.ready(id);
  }
  authority.start();
  advanceToPlay(authority);
  const cp = authority.session.capture();
  cp.state.phase = "play";
  cp.state.phaseTicks = 0;
  for (const [i, p] of cp.state.players.entries()) {
    p.x = (i < 2 ? -130 : 130) * 256;
    p.y = (i % 2 ? -65 : 65) * 256;
  }
  const p = cp.state.players[0];
  p.x = p.y = 0;
  p.heading = 0;
  cp.state.possessionId = p.id;
  cp.state.ball.lastTouch = p.id;
  cp.state.ball.x = 14 * 256;
  cp.state.ball.y = 0;
  cp.state.hockey!.skaters[p.id].carryHeading = 0;
  authority.session.restore(cp);
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "cryptcheck",
  });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({}); // Clear the neutral latch and establish held-input history.
  now += 1000 / 60;
  client.step({ aim: 128, moveY: 1, dash: true });
  const packets = fake.sent
    .filter(([type]) => type === "input")
    .map(([, packet]) => packet as import("../protocol").InputPacket);
  const pending = packets.at(-1)!;
  expect(client.rawObserve().players[0].dashTicks).toBeGreaterThan(0);
  expect(client.rawObserve().possessionId).toBe(p.id);
  while (authority.session.observe().tick < pending.tick - 1) {
    const next = packets.find(
      (packet) => packet.tick === authority.session.observe().tick + 1,
    );
    authority.session.stepParticipants({ p0: next?.command ?? {} });
  }
  // Simulate a small authoritative correction while preserving the real pocket.
  const corrected = authority.session.capture();
  corrected.state.ball.y += 256;
  authority.session.restore(corrected);
  const expected = createCryptballSession({ sportId: "cryptcheck" });
  expected.restore(corrected);
  expected.stepParticipants({
    p0: {
      ...pending.command,
      origin: {
        epoch: pending.epoch,
        generation: pending.generation,
        participantId: "p0",
        seq: pending.seq,
      },
    },
  });
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.diagnostics.replayedTicks).toBeGreaterThan(0);
  expect(client.rawObserve()).toEqual(expected.observeFor("p0"));
  expect(client.rawObserve().hockey!.skaters[p.id].carryHeading).not.toBe(
    p.heading,
  );
  expect(client.rawObserve().possessionId).toBe(p.id);
});
it("predicts and corrects an actual check through victim knockdown and recovery", async () => {
  const authority = new MatchAuthority("room", true, "cryptcheck");
  for (const id of ["p0", "p1", "p2", "p3"]) {
    authority.join(id, "Guest");
    authority.ready(id);
  }
  authority.start();
  advanceToPlay(authority);
  const cp = authority.session.capture();
  cp.state.phase = "play";
  cp.state.phaseTicks = 0;
  for (const [i, p] of cp.state.players.entries()) {
    p.x = (i < 2 ? -130 : 130) * 256;
    p.y = (i % 2 ? -65 : 65) * 256;
  }
  cp.state.players[0].x = cp.state.players[0].y = 0;
  cp.state.players[0].heading = 0;
  cp.state.players[2].x = 28 * 256;
  cp.state.players[2].y = 0;
  cp.state.ball.x = -80 * 256;
  cp.state.ball.y = 0;
  authority.session.restore(cp);
  authority.session.stepParticipants({ p0: { check: true } });
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "cryptcheck",
  });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  let knockedDown = false,
    restoredControl = false;
  for (let t = 0; t < 45; t++) {
    now += 1000 / 60;
    client.step({});
    const pending = fake.sent
      .filter(([type]) => type === "input")
      .at(-1)![1] as import("../protocol").InputPacket;
    while (authority.session.observe().tick < pending.tick - 1)
      authority.session.stepParticipants({ p0: {} });
    const checkpoint = authority.session.capture();
    const expected = createCryptballSession({ sportId: "cryptcheck" });
    expected.restore(checkpoint);
    expected.stepParticipants({
      p0: {
        ...pending.command,
        origin: {
          epoch: pending.epoch,
          generation: pending.generation,
          participantId: "p0",
          seq: pending.seq,
        },
      },
    });
    fake.messages.get("snapshot")!(
      encodeSnapshot(authority.snapshot("p0", [])),
    );
    expect(client.rawObserve()).toEqual(expected.observeFor("p0"));
    knockedDown ||=
      client.rawObserve().hockey!.skaters["player-2"].downTicks > 0;
    restoredControl ||=
      knockedDown &&
      client.rawObserve().hockey!.skaters["player-2"].downTicks === 0;
  }
  expect(knockedDown).toBe(true);
  expect(restoredControl).toBe(true);
});
it("keeps bot takeover when a suspended client receives a reconnect checkpoint", async () => {
  const authority = new MatchAuthority("room");
  authority.join("p0", "Guest");
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.status).toBe("joined");
  client.suspend();
  fake.signals.get("drop")!();
  authority.drop("p0");
  authority.reconnect("p0");
  fake.signals.get("reconnect")!();
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(fake.sent.at(-1)?.[0]).toBe("suspend");
  const count = fake.sent.length;
  client.step({ strikeHeld: true });
  expect(fake.sent).toHaveLength(count);
  client.resume();
  expect(fake.sent.at(-1)?.[0]).toBe("resume");
});

it.each(SPORT_IDS)(
  "hydrates %s prediction and reconnect checkpoints without losing bot takeover",
  async (sportId) => {
    const authority = new MatchAuthority("room", false, sportId);
    authority.join("p0", "Guest");
    const client = createOnlineSession({ endpoint: "ws://test", sportId });
    await client.connect("quick");
    expect(fake.joins.at(-1)?.sportId).toBe(sportId);
    fake.messages.get("lobby")!(authority.lobby());
    fake.messages.get("snapshot")!(
      encodeSnapshot(authority.snapshot("p0", [])),
    );
    expect(client.observe().sportId).toBe(sportId);
    client.suspend();
    authority.drop("p0");
    authority.reconnect("p0");
    fake.signals.get("drop")!();
    fake.signals.get("reconnect")!();
    fake.messages.get("snapshot")!(
      encodeSnapshot(authority.snapshot("p0", [])),
    );
    expect(client.observe().sportId).toBe(sportId);
    expect(fake.sent.at(-1)?.[0]).toBe("suspend");
  },
);
it.each(SPORT_IDS)(
  "discovers %s from a bare code and rejects later mode changes",
  async (sportId) => {
    const authority = new MatchAuthority("room", true, sportId);
    authority.join("p0", "Guest");
    const client = createOnlineSession({
      endpoint: "ws://test",
      sportId: "cryptball",
    });
    await client.connect("join", "room");
    expect(fake.joins.at(-1)).not.toHaveProperty("sportId");
    fake.messages.get("lobby")!(authority.lobby());
    fake.messages.get("snapshot")!(
      encodeSnapshot(authority.snapshot("p0", [])),
    );
    expect(client.observe().sportId).toBe(sportId);
    const wrong = new MatchAuthority(
      "other",
      false,
      sportId === "cryptball" ? "cryptkick" : "cryptball",
    );
    wrong.join("p0", "Guest");
    fake.messages.get("snapshot")!(encodeSnapshot(wrong.snapshot("p0", [])));
    expect(client.status).toBe("interrupted");
    expect(client.observe().sportId).toBe(sportId);
  },
);

it("keeps the newest Snowball appearance through rapid lobby echoes and reconciles rejection", async () => {
  const authority = new MatchAuthority("room", true, "snowball");
  authority.join("p0", "Guest", "rams", "knight");
  const onLobby = vi.fn();
  const onTeamError = vi.fn();
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball", onLobby, onTeamError });
  await client.connect("quick");
  const deliverLobby = () => fake.messages.get("lobby")!(authority.lobby());
  deliverLobby();

  const first = { skin: "cowboy" } as const;
  const second = { skin: "pilot" } as const;
  const latest = { skin: "knight" } as const;
  for (const choice of [first, second, latest]) client.selectAppearance(choice);
  deliverLobby();
  expect(client.pendingAppearance).toEqual(latest);
  for (const { skin } of [first, second]) {
    authority.selectAvatar("p0", skin);
    deliverLobby();
    expect(client.pendingAppearance).toEqual(latest);
  }
  authority.selectAvatar("p0", latest.skin);
  deliverLobby();
  expect(client.pendingAppearance).toBeUndefined();

  client.selectAppearance(second);
  fake.messages.get("avatar-error")!("Appearance rejected");
  expect(client.pendingAppearance).toBeUndefined();
  expect(onTeamError).toHaveBeenCalledWith("Appearance rejected");
  expect(onLobby).toHaveBeenLastCalledWith(authority.lobby());
});

it.each(["snowball", "snowball-teams", "cryptball"] as const)("applies a room-only preference after discovering %s", async (sportId) => {
  const authority = new MatchAuthority("room", true, sportId);
  authority.join("p0", "Guest");
  const client = createOnlineSession({
    endpoint: "ws://test",
    discoveredSnowballAppearance: { skin: "keeper" },
  });
  await client.connect("join", "room");
  expect(fake.joins.at(-1)?.preferredTeamId).toBeUndefined();
  expect(fake.joins.at(-1)?.skin).toBeUndefined();
  fake.messages.get("lobby")!(authority.lobby());
  const avatarMessages = fake.sent.filter(([type]) => type === "avatar");
  expect(avatarMessages).toEqual(sportId !== "cryptball"
    ? [["avatar", { skin: "keeper" }]]
    : []);
});

it("retains a resumed Snowball seat's authoritative appearance", async () => {
  const authority = new MatchAuthority("room", true, "snowball");
  authority.join("p0", "Guest", "bats", "keeper");
  const original = createOnlineSession({ endpoint: "ws://test", sportId: "snowball" });
  await original.connect("quick");
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  fake.sent.length = 0;

  const resumed = createOnlineSession({
    endpoint: "ws://test",
    discoveredSnowballAppearance: { skin: "knight" },
  });
  await resumed.connect("join", "room");
  fake.messages.get("lobby")!(authority.lobby());
  expect(fake.reconnects).toEqual(["room:secret"]);
  expect(fake.sent.some(([type]) => type === "avatar")).toBe(false);
  expect(resumed.lobby?.seats[0]).toMatchObject({ skin: "keeper", avatarColor: "rams" });
});

it("replays a pending Snowball duck and clears it on input release", async () => {
  const authority = new MatchAuthority("room", true, "snowball");
  authority.join("p0", "Guest");
  authority.join("p1", "Guest");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball", shuffle: true });
  await client.connect("quick");
  expect(fake.joins.at(-1)?.shuffle).toBe(false);
  fake.messages.get("lobby")!(authority.lobby());
  client.selectAppearance({ skin: "keeper" });
  expect(fake.sent.at(-1)).toEqual(["avatar", { skin: "keeper" }]);
  authority.ready("p0");
  authority.ready("p1");
  authority.start();
  for (let tick = 0; tick < 245; tick++) authority.advance();
  authority.suspend("p0", false);
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step();
  now += 1000 / 60;
  client.step({ duckHeld: true });
  const playerId = authority.peers.get("p0")!.playerId;
  const ducking = () => client.rawObserve().snowball!.athletes[playerId].ducking;
  expect(ducking()).toBe(true);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.diagnostics.replayedTicks).toBeGreaterThan(0);
  expect(ducking()).toBe(true);
  client.releaseInput();
  now += 1000 / 60;
  client.step({ duckHeld: true });
  expect(ducking()).toBe(false);
  expect(fake.sent.at(-1)?.[1]).toMatchObject({ command: { cancel: true } });
});

it.each([{ strikePressed: true, strikeHeld: true }, { pack: true }])("replays Snowball gather input %j once across a duplicate correction", async (input) => {
  const authority = new MatchAuthority("room", true, "snowball");
  for (const id of ["p0", "p1"]) {
    authority.join(id, "Guest");
    authority.ready(id);
  }
  authority.start();
  for (let tick = 0; tick < 245; tick++) authority.advance();
  authority.suspend("p0", false);
  const checkpoint = authority.session.capture();
  const playerId = authority.peers.get("p0")!.playerId;
  const athlete = checkpoint.state.snowball!.athletes[playerId];
  athlete.phase = "empty";
  athlete.actionStart = athlete.actionEnd = checkpoint.state.tick;
  authority.session.restore(checkpoint);

  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  const snapshot = () => encodeSnapshot(authority.snapshot("p0", []));
  const deliver = fake.messages.get("snapshot")!;
  deliver(snapshot());
  client.step();
  now += 1000 / 60;
  client.step(input);
  const predicted = () => client.rawObserve().snowball!.athletes[playerId];
  expect(predicted().phase).toBe("gather");
  const gatherStart = predicted().actionStart;
  const correction = snapshot();
  deliver(correction);
  deliver(correction);
  expect(predicted()).toMatchObject({ phase: "gather", actionStart: gatherStart });
  expect(client.diagnostics.replayedTicks).toBeGreaterThan(0);
});

it("adopts the authoritative skin and uniform when a watcher claims a friends seat", async () => {
  const authority = new MatchAuthority("room", true, "snowball", false, true);
  authority.admit("p0", "Guest", undefined, "watch", "keeper");
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "snowball",
    autoReady: false,
  });
  await client.connectReservation({} as Parameters<typeof client.connectReservation>[0]);
  fake.messages.get("lobby")!(authority.lobby());
  expect(fake.sent).toHaveLength(0);
  authority.playNext("p0");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("lobby")!(authority.lobby());
  expect(fake.sent).toHaveLength(0);
  expect(client.lobby?.seats[0]).toMatchObject({ skin: "keeper", avatarColor: "rams" });
});

it("waits for authoritative rally confirmation before displaying a predicted point or serve", async () => {
  const authority = new MatchAuthority("room", true, "rift-volley");
  for (const id of ["p0", "p1"]) {
    authority.join(id, "Guest");
    authority.ready(id);
  }
  authority.start();
  advanceToPlay(authority);
  const checkpoint = authority.session.capture();
  checkpoint.state.ball.x = -100 * 256;
  checkpoint.state.ball.y = 0;
  checkpoint.state.ball.z = 6 * 256;
  checkpoint.state.ball.vx = 0;
  checkpoint.state.ball.vy = 0;
  checkpoint.state.ball.vz = -240 * 256;
  checkpoint.state.volley!.serving = false;
  authority.session.restore(checkpoint);
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "rift-volley",
  });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  expect(client.rawObserve().phase).toBe("goal");
  expect(client.observe().phase).toBe("play");
  expect(client.observe().score).toEqual(checkpoint.state.score);
  expect(client.observe().ball.x).toBe(checkpoint.state.ball.x);
  expect(client.observe().ball.z).toBe(checkpoint.state.ball.z);
});

it.each([[false, "expiry"], [true, "confirmation"], [true, "reduced"], [true, "ownership"], [true, "reset"]] as const)("holds the last rendered pre-point position through delayed confirmation (markers: %s, fade: %s)", async (differentMarkers, fadeEnd) => {
  const authority = new MatchAuthority("room", true, "rift-volley");
  for (const id of ["p0", "p1"]) { authority.join(id, "Guest"); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const checkpoint = authority.session.capture();
  Object.assign(checkpoint.state.ball, { x: -100 * 256, y: 0, z: 20 * 256, vx: 0, vy: 0, vz: -240 * 256 });
  checkpoint.state.volley!.serving = false;
  authority.session.restore(checkpoint);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "rift-volley" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const interpolation = new FrameInterpolation();
  let spoofMarkers = differentMarkers;
  const render = () => {
    const source = client.observe();
    let drawn = interpolation.draw(source, now, 0.5);
    // A predicted serve release or automatic control switch may lead authority
    // within the same phase, score and rally. Neither changes the court epoch.
    if (spoofMarkers && client.rawObserve().phase === "play")
      drawn = { ...drawn, controlledId: drawn.players[1].id,
        volley: { ...drawn.volley!, serving: !checkpoint.state.volley!.serving } };
    return client.presentFrame(drawn, source, source.tick - 0.5);
  };
  let lastPlay = render();
  for (let frame = 0; frame < 20; frame++) {
    now += 1000 / 60;
    client.step({ moveY: 1 });
    if (client.rawObserve().phase !== "play") break;
    lastPlay = render();
  }
  expect(client.rawObserve().phase).toBe("goal");
  expect(lastPlay.ball.z).not.toBe(checkpoint.state.ball.z);
  expect(lastPlay.ball.z).not.toBe(client.rawObserve().ball.z);
  const drawnTick = client.presentationTick;
  const held = render();
  expect(held.tick).toBe(lastPlay.tick);
  expect(client.presentationTick).toBe(drawnTick);
  expect(held.phase).toBe("play");
  expect([held.ball.x, held.ball.y, held.ball.z]).toEqual([lastPlay.ball.x, lastPlay.ball.y, lastPlay.ball.z]);
  expect(held.players.map(p => [p.x, p.y])).toEqual(lastPlay.players.map(p => [p.x, p.y]));
  expect(held.players).toEqual(lastPlay.players);
  // Consumers cannot mutate the cached view, and undrawn replay projections
  // cannot substitute their intermediate state for the last rendered frame.
  held.ball.x = 123456;
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(render().ball.z).toEqual(lastPlay.ball.z);
  expect(client.ballCorrectionAlpha()).toBe(1);
  expect(client.observe().score).toEqual(checkpoint.state.score);

  // If authority passes the held frame without awarding a point, the old
  // cache must expire even if replay still predicts a point.
  spoofMarkers = false;
  const rejected = authority.session.capture();
  rejected.state.tick = lastPlay.tick + 1;
  rejected.state.ball.z = 6 * 256;
  rejected.state.ball.x = -20 * 256;
  authority.session.restore(rejected);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.observe().tick).toBeGreaterThanOrEqual(rejected.state.tick);
  expect(render().ball.z).not.toEqual(lastPlay.ball.z);
  expect(client.ballCorrectionAlpha()).toBe(0.25);
  now += 60;
  expect(client.ballCorrectionAlpha()).toBeCloseTo(0.625);
  if (fadeEnd === "expiry") {
    now += 61;
    expect(client.ballCorrectionAlpha()).toBe(1);
  } else if (fadeEnd === "reduced") {
    expect(client.ballCorrectionAlpha(true)).toBe(1);
    expect(client.ballCorrectionAlpha()).toBe(1);
  } else if (fadeEnd === "ownership") {
    const source = client.observe();
    client.presentFrame({ ...source, possessionId: source.players[0].id });
    expect(client.ballCorrectionAlpha()).toBe(1);
  } else if (fadeEnd === "reset") {
    client.suspend();
    expect(client.ballCorrectionAlpha()).toBe(1);
    client.resume();
  }
  expect(client.observe().score).toEqual(checkpoint.state.score);

  const confirmed = authority.session.capture();
  confirmed.state.tick = client.rawObserve().tick + 1;
  confirmed.state.score[0]++;
  confirmed.state.phase = "goal";
  confirmed.state.ball.x = 12 * 256;
  authority.session.restore(confirmed);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.observe().phase).toBe("goal");
  expect(client.observe().score).toEqual(confirmed.state.score);
  expect(client.observe().ball.x).toBe(confirmed.state.ball.x);
  render();
  expect(client.ballCorrectionAlpha()).toBe(1);

  // A new generation may legitimately return to the same pre-point score.
  authority.session.restore(checkpoint);
  const reset = authority.snapshot("p0", []);
  reset.generation++;
  fake.messages.get("snapshot")!(encodeSnapshot(reset));
  expect(client.observe().score).toEqual(checkpoint.state.score);
  expect(client.observe().ball).toEqual(authority.session.observeFor("p0").ball);
});

it("snaps a new authoritative rally into place and keeps visual height nonnegative", async () => {
  const authority = new MatchAuthority("room", true, "rift-volley");
  authority.join("p0", "Guest");
  const initial = authority.session.capture();
  initial.state.phase = "play";
  initial.state.phaseTicks = 0;
  authority.session.restore(initial);
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "rift-volley",
  });
  await client.connect("quick");
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const next = authority.session.capture();
  next.state.tick++;
  next.state.volley!.rally++;
  next.state.ball.x += 10 * 256;
  next.state.ball.z = 0;
  authority.session.restore(next);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.observe().ball.x).toBe(next.state.ball.x);
  expect(client.observe().ball.z).toBeGreaterThanOrEqual(0);
  expect(client.observe().volley!.rally).toBe(next.state.volley!.rally);
});

it.each(SPORT_IDS)(
  "keeps %s Quick Play reconnect tokens scoped to the selected sport",
  async (sportId) => {
    const otherSport = SPORT_IDS.find((id) => id !== sportId)!;
    const authority = new MatchAuthority("room", false, sportId);
    authority.join("p0", "Guest");
    const original = createOnlineSession({
      endpoint: "ws://test",
      sportId,
    });
    await original.connect("quick");
    fake.messages.get("snapshot")!(
      encodeSnapshot(authority.snapshot("p0", [])),
    );
    const differentSport = createOnlineSession({
      endpoint: "ws://test",
      sportId: otherSport,
    });
    await differentSport.connect("quick");
    expect(fake.reconnects).toEqual([]);
    expect(fake.joins.at(-1)?.sportId).toBe(otherSport);
    const sameSport = createOnlineSession({
      endpoint: "ws://test",
      sportId,
    });
    await sameSport.connect("quick");
    expect(fake.reconnects).toEqual(["room:secret"]);
  },
);

it("hands height correction to the presentation owner without smoothing observation", async () => {
  const authority = new MatchAuthority("room", true, "rift-volley");
  authority.join("p0", "Guest");
  authority.phase = "playing";
  const initial = authority.session.capture();
  initial.state.phase = "play";
  initial.state.phaseTicks = 0;
  initial.state.volley!.serving = false;
  initial.state.ball.z = 0;
  initial.state.ball.vz = 0;
  authority.session.restore(initial);
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "rift-volley",
  });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.observe(); // Establish the last actually drawn pose before correction.
  const next = authority.session.capture();
  next.state.tick++;
  next.state.ball.z = 9 * 256;
  next.state.ball.vz = -10 * 256;
  authority.session.restore(next);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  expect(client.rawObserve().phase).toBe("play");
  expect(client.rawObserve().ball.z).toBeGreaterThan(0);
  expect(client.rawObserve().ball.z).toBeLessThan(next.state.ball.z);
  expect(client.observe().ball.z).toBe(client.rawObserve().ball.z);
  const correction = client.takePresentationCorrection();
  expect(correction).not.toBeNull();
  expect(correction!.reset).toBe(true); // The checkpoint advanced the logical tick.
  expect(client.takePresentationCorrection()).toBeNull();
});

it("sends a team preference and restricts team changes to waiting lobbies", async () => {
  const authority = new MatchAuthority("room");
  authority.join("p0", "Guest");
  const client = createOnlineSession({
    endpoint: "ws://test",
    preferredTeamId: "owls",
  });
  await client.connect("quick");
  expect(fake.joins.at(-1)?.preferredTeamId).toBe("owls");
  expect(client.participantId).toBe("p0");
  client.selectTeam("bats");
  expect(fake.sent.some(([type]) => type === "team")).toBe(false);
  fake.messages.get("lobby")!(authority.lobby());
  client.selectTeam("bats");
  expect(fake.sent.at(-1)).toEqual(["team", { teamId: "bats" }]);
  fake.messages.get("lobby")!({ ...authority.lobby(), phase: "playing" });
  const sent = fake.sent.length;
  client.selectTeam("gators");
  expect(fake.sent).toHaveLength(sent);
});

it("reports rejected team choices without interrupting the connection", async () => {
  const onTeamError = vi.fn();
  const client = createOnlineSession({ endpoint: "ws://test", onTeamError });
  await client.connect("quick");
  fake.messages.get("team-error")!("Choose a different team");
  expect(onTeamError).toHaveBeenCalledWith("Choose a different team");
  expect(client.status).toBe("connecting");
});

it.each([
  "faceoff",
  "coasting",
  "charging",
  "checking",
  "controlled puck",
] as const)(
  "hydrates hockey %s through a generation change and clears stale event delivery",
  async (scenario) => {
    const authority = new MatchAuthority("room", true, "cryptcheck");
    authority.join("p0", "Guest");
    const checkpoint = authority.session.capture();
    const player = checkpoint.state.players[0];
    if (scenario !== "faceoff") {
      checkpoint.state.phase = "play";
      checkpoint.state.phaseTicks = 0;
    }
    if (scenario === "coasting") {
      player.vx = 80 * 256;
      player.vy = -30 * 256;
      player.rx = -117;
      player.ry = 57;
    } else if (scenario === "charging") {
      player.charging = true;
      player.chargeTicks = 12;
    } else if (scenario === "checking") {
      player.slideTicks = 4;
      player.slideHeading = 0;
      checkpoint.state.hockey!.pokeActions[player.id] = checkpoint.state
        .nextAction++;
    } else if (scenario === "controlled puck") {
      checkpoint.state.possessionId = player.id;
      checkpoint.state.ball.lastTouch = player.id;
      checkpoint.state.ball.x = player.x + 14 * 256;
      checkpoint.state.ball.y = player.y;
    }
    authority.session.restore(checkpoint);
    const client = createOnlineSession({
      endpoint: "ws://test",
      sportId: "cryptcheck",
    });
    await client.connect("quick");
    fake.messages.get("snapshot")!(
      encodeSnapshot(
        authority.snapshot("p0", [
          { type: "stick-contact", tick: 0, counter: 10 },
        ]),
      ),
    );
    expect(client.status).toBe("joined");
    expect(client.rawObserve().players[0]).toEqual(player);
    expect(client.rawObserve().hockey).toEqual(checkpoint.state.hockey);
    expect(client.rawObserve().possessionId).toBe(
      checkpoint.state.possessionId,
    );
    fake.signals.get("drop")!();
    authority.drop("p0");
    authority.reconnect("p0");
    fake.signals.get("reconnect")!();
    const event = { type: "stick-contact", tick: 0, counter: 11 };
    const bytes = encodeSnapshot(authority.snapshot("p0", [event]));
    fake.messages.get("snapshot")!(bytes);
    expect(client.rawObserve().players[0]).toEqual(
      authority.session.observeFor("p0").players[0],
    );
    expect(client.rawObserve().hockey).toEqual(
      authority.session.observe().hockey,
    );
    expect(client.rawObserve().possessionId).toBe(
      authority.session.observe().possessionId,
    );
    expect(client.diagnostics.replayedTicks).toBe(0);
    expect(client.drainEvents()).toEqual([event]);
    fake.messages.get("snapshot")!(bytes);
    expect(client.drainEvents()).toEqual([]);
    const sent = fake.sent.filter(([type]) => type === "input").length;
    client.step({ strikeHeld: true, slide: true, check: true });
    expect(fake.sent.filter(([type]) => type === "input")).toHaveLength(sent);
  },
);

it("rejects the previous protocol and checkpoint without changing hockey prediction", async () => {
  const authority = new MatchAuthority("room", true, "cryptcheck");
  authority.join("p0", "Guest");
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "cryptcheck",
  });
  await client.connect("quick");
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const before = client.rawObserve();
  const stale = authority.snapshot("p0", []);
  stale.version = PROTOCOL - 1;
  fake.messages.get("snapshot")!(encodeSnapshot(stale));
  expect(client.status).toBe("interrupted");
  expect(client.rawObserve()).toEqual(before);
  const checkpoint = authority.snapshot("p0", []);
  (checkpoint.checkpoint as { version: number }).version--;
  fake.messages.get("snapshot")!(encodeSnapshot(checkpoint));
  expect(client.status).toBe("interrupted");
  expect(client.rawObserve()).toEqual(before);
});

it("ignores reload credentials stored before protocol/build scoping", async () => {
  sessionStorage.setItem(
    "cryptball-reconnect:ws://test:cryptcheck",
    "room:old-version",
  );
  sessionStorage.setItem(
    "cryptball-reconnect:ws://test:room:room",
    "room:old-version",
  );
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "cryptcheck",
  });
  await client.connect("quick");
  expect(fake.reconnects).toEqual([]);
  expect(fake.joins.at(-1)?.protocol).toBe(PROTOCOL);
});

it("predicts local dash once and confirms only the server action origin", async () => {
  const authority = new MatchAuthority("room", true, "cryptcheck");
  authority.join("p0", "Guest");
  authority.join("p1", "Guest");
  authority.ready("p0");
  authority.ready("p1");
  authority.start();
  advanceToPlay(authority);
  const playable=authority.session.capture(); playable.state.phase="play"; playable.state.phaseTicks=0; authority.session.restore(playable);
  const client = createOnlineSession({
    endpoint: "ws://test",
    sportId: "cryptcheck",
  });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  now += 1000 / 60;
  client.step({ dash: true, moveX: 1 });
  const predicted = client
    .drainEvents()
    .filter((event) => event.type === "dash");
  expect(predicted).toHaveLength(1);
  const packets = fake.sent
    .filter(([type]) => type === "input")
    .map(([, packet]) => packet as import("../protocol").InputPacket);
  for (const packet of packets)
    expect(authority.receive("p0", packet)).toBe(true);
  while (authority.session.getTick() < packets.at(-1)!.tick)
    authority.advance();
  const authorityEvents = authority.session.drainEvents();
  expect(
    authorityEvents.some(
      (event) =>
        event.type === "dash" && event.origin?.seq === packets.at(-1)!.seq,
    ),
  ).toBe(true);
  fake.messages.get("snapshot")!(
    encodeSnapshot(authority.snapshot("p0", authorityEvents)),
  );
  expect(
    client.drainEvents().filter((event) => event.type === "dash"),
  ).toHaveLength(0);
  expect(client.diagnostics.cosmeticConfirmed).toBe(1);
  expect(packets.at(-1)!.command).not.toHaveProperty("origin");
});

it("uses restored neutral controls when a lead correction creates prediction gaps", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Guest");
  authority.join("p1", "Guest");
  authority.ready("p0");
  authority.ready("p1");
  authority.start();
  advanceToPlay(authority);
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  now += 1000 / 60;
  client.step({ moveX: 1 });
  const packet = fake.sent
    .filter(([type]) => type === "input")
    .at(-1)![1] as import("../protocol").InputPacket;
  const snapshot = authority.snapshot("p0", []);
  snapshot.terminalSeq = snapshot.ack = snapshot.receivedSeq = packet.seq;
  snapshot.dispositions = [];
  snapshot.remote.p0 = { cancel: true };
  snapshot.feedback = {
    ...snapshot.feedback,
    sampleSeq: packet.seq,
    sampleCount: 1,
    minimumMargin: -4,
    lowMargin: -4,
  };
  fake.messages.get("snapshot")!(encodeSnapshot(snapshot));
  const before = client.rawObserve().players[0].x;
  now += 1000 / 60;
  client.step({});
  expect(client.rawObserve().players[0].x).toBe(before);
});

it('adopts the authoritative next shuffle activity across a new match epoch',async()=>{
 const authority=new MatchAuthority('shuffle',true,'cryptball',true);
 authority.join('p0','Ada');authority.join('p1','Bea');
 const client=createOnlineSession({endpoint:'ws://test',sportId:'cryptball',shuffle:true,name:'Ada'});
 await client.connect('quick');
 expect(fake.joins[0].name).toBe('Ada');
 fake.messages.get('lobby')!(authority.lobby());
 fake.messages.get('snapshot')!(encodeSnapshot(authority.snapshot('p0',[])));
 authority.phase='results';authority.rematch('p0');authority.rematch('p1');
 fake.messages.get('lobby')!(authority.lobby());
 fake.messages.get('snapshot')!(encodeSnapshot(authority.snapshot('p0',[])));
 expect(client.rawObserve().sportId).toBe(authority.sportId);
 expect(client.rawObserve().sportId).not.toBe('cryptball');
});

it("uses a single affirmative result request and waits for a playing checkpoint from the new epoch", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Ada");
  authority.join("p1", "Bea");
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  expect(fake.sent.filter(([type]) => type === "ready")).toHaveLength(1);
  authority.phase = "results";
  const checkpoint = authority.session.capture();
  checkpoint.state.phase = "results";
  checkpoint.state.score = [3, 1];
  checkpoint.state.winner = 0;
  authority.session.restore(checkpoint);
  const resultLobby = {
    ...authority.lobby(),
    resultsTicksRemaining: 600,
    result: {
      epoch: authority.epoch,
      sportId: authority.sportId,
      teamIds: authority.lobby().teamIds,
      roster: [],
    },
  };
  fake.messages.get("lobby")!(resultLobby);
  expect(client.finalObservation).toBeNull();
  const completed = encodeSnapshot(authority.snapshot("p0", []));
  fake.messages.get("snapshot")!(completed);
  expect(client.finalObservation?.score).toEqual([3, 1]);
  client.requestNextMatch();
  client.requestNextMatch();
  expect(client.nextMatchRequested).toBe(true);
  expect(fake.sent.filter(([type]) => type === "rematch")).toHaveLength(1);

  // The first request was lost in transit. A reconnected client may vote again.
  fake.signals.get("drop")!();
  fake.signals.get("reconnect")!();
  fake.messages.get("lobby")!(resultLobby);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.requestNextMatch();
  expect(fake.sent.filter(([type]) => type === "rematch")).toHaveLength(2);

  authority.rematch("p0");
  authority.rematch("p1");
  fake.messages.get("lobby")!(authority.lobby());
  expect(fake.sent.filter(([type]) => type === "ready")).toHaveLength(1);
  authority.phase = "playing";
  fake.messages.get("lobby")!(authority.lobby());
  expect(client.hasPlayingCheckpoint).toBe(false);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(client.hasPlayingCheckpoint).toBe(true);
  fake.messages.get("snapshot")!(completed);
  expect(client.hasPlayingCheckpoint).toBe(true);
  expect(client.rawObserve().score).toEqual([0, 0]);
});

it("readies a new public player when their first waiting lobby is a later epoch", async () => {
  const authority = new MatchAuthority("room");
  authority.join("p0", "Recruit");
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  const lobby = { ...authority.lobby(), epoch: 2 };
  fake.messages.get("lobby")!(lobby);
  fake.messages.get("lobby")!(lobby);
  expect(fake.sent.filter(([type]) => type === "ready")).toHaveLength(1);
});

it("uses the spectator queue for a single affirmative result request", async () => {
  const authority = new MatchAuthority("room", true, "cryptball", false, true);
  authority.join("a", "Ada");
  authority.join("b", "Bea");
  authority.start("a");
  authority.admit("p0", "Viewer", undefined, "watch");
  authority.phase = "results";
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  fake.messages.get("lobby")!({ ...authority.lobby(), resultsTicksRemaining: 600 });
  fake.messages.get("snapshot")!(encodeSnapshot(authority.observerSnapshot([])));
  client.requestNextMatch();
  client.playNext();
  expect(fake.sent).toEqual([["play-next", undefined]]);
});

it("clears reconnect credentials on an intentional results expiry", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Ada");
  const onCourtLeave = vi.fn();
  const onError = vi.fn();
  const client = createOnlineSession({ endpoint: "ws://test", onCourtLeave, onError });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  expect(sessionStorage.getItem(`cryptball-reconnect:v${PROTOCOL}:${authority.lobby().build}:ws://test:room:room`))
    .toBe("room:secret");
  fake.onLeave!(REMATCH_EXPIRED);
  expect(client.status).toBe("left");
  expect(onCourtLeave).toHaveBeenCalledWith(REMATCH_EXPIRED);
  expect(onError).not.toHaveBeenCalled();

  await createOnlineSession({ endpoint: "ws://test" }).connect("quick");
  await createOnlineSession({ endpoint: "ws://test" }).connect("join", "room");
  expect(fake.reconnects).toEqual([]);
});

it("preserves intermediate prediction when host consumes an absent correction first", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Guest");
  authority.phase = "playing";
  const client = createOnlineSession({endpoint:"ws://test"});
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.takePresentationCorrection();
  client.step({});
  expect(client.takePresentationCorrection()).toBeNull();
  const previous = client.takePreviousPrediction();
  expect(previous).not.toBeNull();
  expect(previous!.tick).toBe(client.simulationTick - 1);
  expect(client.takePreviousPrediction()).toBeNull();
  now += 1000/60;
  client.step({moveX:1});
  expect(client.takePreviousPrediction()).toBeNull();
});

it("composes multiple same-tick reconciliations against the earliest pending baseline", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Guest");
  authority.phase = "playing";
  const client = createOnlineSession({endpoint:"ws://test"});
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  const send = () => fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  send();
  client.takePresentationCorrection();
  const baseline = client.rawObserve();
  for (let n = 0; n < 2; n++) {
    const checkpoint = authority.session.capture();
    checkpoint.state.players[0].x += 256;
    authority.session.restore(checkpoint);
    send();
  }
  const correction = client.takePresentationCorrection()!;
  expect(correction.reset).toBe(false);
  expect(correction.before.players[0].x).toBe(baseline.players[0].x);
  expect(correction.after.players[0].x).toBe(baseline.players[0].x + 512);
});

it.each(["manual", "pass", "forced"] as const)("preserves a predicted %s switch and following press/release across 150ms RTT checkpoints", async (kind) => {
  const sportId = kind === "pass" ? "cryptball" : "crypt-dodge";
  const switchFrame = kind === "pass" ? 30 : 180;
  const authority = new MatchAuthority("room", true, sportId);
  for (const id of ["p0", "p1"]) { authority.join(id, "Guest"); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const initial = authority.session.capture(); initial.state.phase = "play"; initial.state.phaseTicks = 0;
  if (kind === "pass") {
    const controller = initial.state.controllers.find(c => c.id === "p0")!;
    const player = initial.state.players.find(p => p.id === controller.playerId)!;
    for (const other of initial.state.players) { other.x = (other.team === 0 ? -160 : 160) * 256; other.y = (Number(other.id.slice(-1)) % 3 - 1) * 90 * 256; }
    player.x = -80 * 256; player.y = 0;
    player.heading = 128;
    initial.state.ball.x = player.x - 16 * 256; initial.state.ball.y = player.y;
    initial.state.ball.vx = initial.state.ball.vy = 0;
  }
  authority.session.restore(initial);
  const client = createOnlineSession({endpoint:"ws://test", sportId});
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [], undefined, now)));
  const deliveries: {at:number;run:()=>void}[] = [];
  let sent = 0;
  const executed = new Set<number>();
  const originalTerminal = (authority as any).terminal.bind(authority);
  vi.spyOn(authority as any, "terminal").mockImplementation((...args:any[]) => {
    if (args[0].id === "p0" && args[2] === undefined) executed.add(args[1]);
    return originalTerminal(...args);
  });
  let switchSeq = 0, pressSeq = 0, releaseSeq = 0;
  let switchedId = "";
  const oldId = client.rawObserve().controlledId;
  for (let frame = 0; frame < 360; frame++) {
    now = frame * (1000 / 60);
    for (let i = 0; i < deliveries.length;) {
      if (deliveries[i]!.at <= now) deliveries.splice(i, 1)[0]!.run(); else i++;
    }
    if (kind === "forced" && frame === switchFrame) {
      const checkpoint = authority.session.capture();
      const controlled = checkpoint.state.controllers.find(c => c.id === "p0")!.playerId;
      checkpoint.state.dodge!.athletes[controlled].lives = 0;
      for (const ball of checkpoint.state.dodge!.balls) if (ball.mode.holderId === controlled) {
        ball.mode.holderId = null;
        ball.mode.state = "dead-loose";
      }
      checkpoint.state.dodge!.ball = checkpoint.state.dodge!.balls[0].mode;
      checkpoint.state.possessionId = checkpoint.state.dodge!.ball.holderId;
      authority.session.restore(checkpoint);
    }
    authority.advance();
    if (kind === "forced" && frame === switchFrame) {
      expect(authority.peers.get("p0")!.held).toEqual({});
      expect(authority.peers.get("p0")!.effective).toEqual({});
    }
    if (kind === "forced" && frame > switchFrame && frame < switchFrame+20) {
      const observation = authority.session.observeFor("p0");
      const replacement = observation.players.find(player => player.id === observation.controlledId)!;
      expect(replacement.charging).toBe(false);
      expect(replacement.action).toBeNull();
      expect(replacement.dashTicks).toBe(0);
    }
    // Keep the second human alive without adding another predictor to this test.
    if (frame % 6 === 0) authority.heartbeat("p1", {epoch:authority.epoch,generation:authority.peers.get("p1")!.generation,revision:authority.session.getControllerRevision("p1")!});
    if (frame % 3 === 0) {
      const bytes = encodeSnapshot(authority.snapshot("p0", [], undefined, now));
      deliveries.push({at:now+75,run:()=>fake.messages.get("snapshot")!(bytes)});
    }
    client.step({moveX:kind === "pass" && frame < switchFrame+19 ? 0 : 1,
      switch:kind === "manual" && frame===switchFrame,
      pass:kind === "pass" && frame===switchFrame,
      dash:kind === "forced" && frame===switchFrame,
      strikePressed:frame===switchFrame+20 || (kind === "forced" && frame===switchFrame-10),
      strikeHeld:frame===switchFrame+20 || (kind === "forced" && frame>=switchFrame-10 && frame<switchFrame+19),
      strikeReleased:frame===switchFrame+21});
    if (frame === switchFrame+19) switchedId = client.rawObserve().controlledId;
    while (sent < fake.sent.length) {
      const [type, value] = fake.sent[sent++]!;
      const packet = value as import("../protocol").InputPacket;
      if (type === "input") {
        if (packet.command.switch || packet.command.pass || (kind === "forced" && packet.command.dash)) switchSeq = packet.seq;
        if (packet.command.strikePressed) pressSeq = packet.seq;
        if (packet.command.strikeReleased) releaseSeq = packet.seq;
      }
      deliveries.push({at:now+75,run:()=>{
        if(type==="input") authority.receive("p0", packet);
        else if(type==="heartbeat") authority.heartbeat("p0", value);
        else if(type==="ping") {
          const pong = {...value as object,serverTime:now,tick:authority.session.getTick(),epoch:authority.epoch,phase:authority.phase};
          deliveries.push({at:now+75,run:()=>fake.messages.get("pong")!(pong)});
        }
      }});
    }
    if (frame > switchFrame+21 && frame < switchFrame+30) expect(client.rawObserve().controlledId).toBe(switchedId);
  }
  expect(switchedId).not.toBe(oldId);
  expect(authority.session.observeFor("p0").controlledId).toBe(switchedId);
  for (const seq of [pressSeq,releaseSeq]) { expect(seq).toBeGreaterThan(0); expect(executed.has(seq)).toBe(true); }
  expect(switchSeq).toBeGreaterThan(0);
  expect(executed.has(switchSeq)).toBe(kind !== "forced");
  expect(authority.peers.get("p0")!.feedback.rejectionReasons["sequence-gap"]).toBe(0);
  if (kind === "forced") expect(authority.peers.get("p0")!.feedback.rejectionReasons.revision).toBeGreaterThan(0);
  else expect(authority.peers.get("p0")!.feedback.rejectionReasons.revision).toBe(0);
});

it.each([false, true])("handles an intermediate revision with the second predicted switch rejected=%s", async (rejected) => {
  const authority = new MatchAuthority("room", true);
  for (const id of ["p0", "p1"]) { authority.join(id,"Guest"); authority.ready(id); }
  authority.start(); advanceToPlay(authority);
  const client = createOnlineSession({endpoint:"ws://test"});
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[],undefined,now)));
  const originalId = client.rawObserve().controlledId;
  for (let frame=0;frame<21;frame++) {
    now=frame*1000/60;
    client.step({switch:frame===1||frame===19,moveX:1});
  }
  expect(client.rawObserve().controlledId).toBe(originalId);
  const packets=fake.sent.filter(([type])=>type==="input").map(([,p])=>p as import("../protocol").InputPacket);
  const firstSwitch=packets.find(p=>p.command.switch)!;
  expect(packets.filter(p=>p.command.switch)).toHaveLength(2);
  for(const packet of packets) expect(authority.receive("p0",packet)).toBe(true);
  while(authority.session.getTick()<firstSwitch.tick) authority.advance();
  expect(authority.session.getControllerRevision("p0")).toBe(1);
  expect(authority.session.observeFor("p0").controlledId).not.toBe(originalId);
  const snapshot = authority.snapshot("p0",[],undefined,now);
  if (rejected) {
    const secondSwitch = packets.filter(packet => packet.command.switch)[1]!;
    const disposition = snapshot.dispositions.find(d => d.seq === secondSwitch.seq)!;
    disposition.status = "rejected";
    disposition.reason = "revision";
    expect(secondSwitch.seq).toBeGreaterThan(snapshot.terminalSeq);
  }
  fake.messages.get("snapshot")!(encodeSnapshot(snapshot));
  expect(client.rawObserve().controlledId).toBe(rejected ? authority.session.observeFor("p0").controlledId : originalId);
  expect(client.rawObserve().tick).toBe(packets.at(-1)!.tick);
  if (rejected) {
    const before = fake.sent.filter(([type]) => type === "input").length;
    now += 1000/60;
    client.step({strikePressed:true,strikeHeld:true});
    expect(fake.sent.filter(([type]) => type === "input")).toHaveLength(before);
  }
});

it("neutralizes unmatched authoritative player identity even at equal controller revision", async () => {
  const authority = new MatchAuthority("room", true);
  for (const id of ["p0", "p1"]) { authority.join(id,"Guest"); authority.ready(id); }
  authority.start(); advanceToPlay(authority);
  const client=createOnlineSession({endpoint:"ws://test"}); await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[])));
  client.step({});
  const checkpoint=authority.session.capture(), controller=checkpoint.state.controllers.find(c=>c.id==="p0")!;
  const replacement=checkpoint.state.players.find(p=>p.team===controller.team && p.role!=="keeper" && !checkpoint.state.controllers.some(c=>c.playerId===p.id))!;
  controller.playerId=replacement.id; checkpoint.state.controlledId=replacement.id;
  authority.session.restore(checkpoint);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[])));
  const before=fake.sent.filter(([type])=>type==="input").length;
  now+=1000/60; client.step({strikePressed:true,strikeHeld:true});
  expect(client.rawObserve().controlledId).toBe(replacement.id);
  expect(fake.sent.filter(([type])=>type==="input")).toHaveLength(before);
});

it("neutralizes a rejected first predicted switch while confirmed revision remains unchanged", async () => {
  const authority = new MatchAuthority("room", true);
  for (const id of ["p0","p1"]) { authority.join(id,"Guest"); authority.ready(id); }
  authority.start(); advanceToPlay(authority);
  const client=createOnlineSession({endpoint:"ws://test"}); await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[])));
  const owner=client.rawObserve().controlledId;
  client.step({}); now+=1000/60; client.step({switch:true,moveX:1});
  expect(client.rawObserve().controlledId).not.toBe(owner);
  const packets=fake.sent.filter(([type])=>type==="input").map(([,p])=>p as import("../protocol").InputPacket);
  for(const packet of packets) expect(authority.receive("p0",packet)).toBe(true);
  const snapshot=authority.snapshot("p0",[],undefined,now);
  const pendingSwitch=snapshot.dispositions.find(d=>d.seq===packets.at(-1)!.seq)!;
  pendingSwitch.status="rejected"; pendingSwitch.reason="revision";
  expect(snapshot.terminalSeq).toBe(0);
  fake.messages.get("snapshot")!(encodeSnapshot(snapshot));
  expect(client.rawObserve().controlledId).toBe(owner);
  const before=fake.sent.filter(([type])=>type==="input").length;
  now+=1000/60; client.step({strikePressed:true,strikeHeld:true});
  expect(fake.sent.filter(([type])=>type==="input")).toHaveLength(before);
});

it.each([false,true])("retains measured route lead across an unmatched handoff with rematch=%s", async (rematch) => {
  const authority=new MatchAuthority("room",true); authority.join("p0","Guest"); authority.phase="playing";
  const client=createOnlineSession({endpoint:"ws://test"}); await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[],undefined,now)));
  client.step({});
  const ping=fake.sent.find(([type])=>type==="ping")![1] as {id:number;sent:number};
  now=150;
  fake.messages.get("pong")!({...ping,epoch:authority.epoch,serverTime:75,tick:authority.session.getTick(),phase:"playing"});
  expect(client.diagnostics.rttMs).toBe(150);
  if (rematch) authority.epoch++;
  const checkpoint=authority.session.capture(); checkpoint.state.epoch=authority.epoch;
  checkpoint.state.controllers.find(c=>c.id==="p0")!.revision++;
  authority.session.restore(checkpoint);
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[],undefined,now)));
  client.step({});
  const packet=fake.sent.filter(([type])=>type==="input").at(-1)![1] as import("../protocol").InputPacket;
  expect(packet.epoch).toBe(authority.epoch);
  expect(packet.seq).toBe(rematch ? 1 : 2);
  expect(packet.tick-authority.session.getTick()).toBeGreaterThanOrEqual(7);
});

it("waits for a matching playing checkpoint before assigning the first input after countdown", async () => {
  const authority=new MatchAuthority("room",true); authority.join("p0","Guest");
  authority.phase="countdown";
  const client=createOnlineSession({endpoint:"ws://test"}); await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[],undefined,now)));
  client.update();
  const ping=fake.sent.find(([type])=>type==="ping")![1] as {id:number;sent:number};
  now=150;
  fake.messages.get("pong")!({...ping,epoch:authority.epoch,serverTime:75,tick:0,phase:"countdown"});
  expect(client.diagnostics.rttMs).toBe(150);
  now=3000; authority.countdown=1;
  for(let n=0;n<=MULTIPLAYER_OPENING_TICKS+4;n++) authority.advance();
  fake.messages.get("lobby")!(authority.lobby());
  const liveSnapshot=encodeSnapshot(authority.snapshot("p0",[],undefined,now));
  client.step({moveX:1});
  expect(fake.sent.filter(([type])=>type==="input")).toHaveLength(0);
  // The first playing checkpoint spends 75ms on the downlink. The remaining
  // uplink delay must fit the target derived from its extrapolated server time.
  now+=75; for(let n=0;n<4;n++) authority.advance();
  fake.messages.get("snapshot")!(liveSnapshot);
  client.step({moveX:1});
  const packet=fake.sent.filter(([type])=>type==="input").at(-1)![1] as import("../protocol").InputPacket;
  expect(packet.seq).toBe(1);
  for(let n=0;n<5;n++) authority.advance();
  expect(authority.receive("p0",packet)).toBe(true);
  expect(authority.peers.get("p0")!.feedback.rejectionReasons.expired).toBe(0);
});

it.each(["cryptball","cryptkick","rift-volley","cryptcheck","crypt-dodge"] as const)("preserves connection clock offset across an aged %s rematch checkpoint without a fresh pong", async (sportId) => {
  const authority=new MatchAuthority("room",true,sportId);
  for(const id of ["p0","p1"]) { authority.join(id,"Guest"); authority.ready(id); }
  authority.start(); advanceToPlay(authority);
  const client=createOnlineSession({endpoint:"ws://test",sportId}); await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0",[],undefined,now)));
  client.update();
  const ping=fake.sent.find(([type])=>type==="ping")![1] as {id:number;sent:number};
  now=150;
  fake.messages.get("pong")!({...ping,epoch:authority.epoch,serverTime:75,tick:0,phase:"playing"});
  expect(client.diagnostics.rttMs).toBe(150);
  authority.epoch++;
  const checkpoint=authority.session.capture(); checkpoint.state.epoch=authority.epoch; checkpoint.state.tick=0;
  authority.session.restore(checkpoint);
  const snapshot=encodeSnapshot(authority.snapshot("p0",[],undefined,now));
  // Both directions take ~five fixed ticks. No new pong is delivered after the
  // epoch changes, so admission depends on retaining the measured clock offset.
  now+=75; for(let n=0;n<5;n++) authority.advance();
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(snapshot);
  client.step({});
  const packet=fake.sent.filter(([type])=>type==="input").at(-1)![1] as import("../protocol").InputPacket;
  expect(packet.seq).toBe(1);
  expect(packet.tick).toBeGreaterThanOrEqual(11);
  for(let n=0;n<5;n++) authority.advance();
  expect(authority.receive("p0",packet)).toBe(true);
  expect(authority.peers.get("p0")!.feedback.rejectionReasons.expired).toBe(0);
});

it("reasserts suspended lobby intent at kickoff and rematch without auto-resuming", async () => {
  const authority = new MatchAuthority("room", false, "crypt-dodge");
  authority.join("p0", "Guest");
  authority.join("p1", "Other");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "crypt-dodge" });
  await client.connect("quick");
  const deliver = () => {
    fake.messages.get("lobby")!(authority.lobby());
    fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  };
  deliver();
  client.suspend();
  authority.suspend("p0", true);
  authority.ready("p0"); authority.ready("p1"); authority.start();
  deliver();
  advanceToPlay(authority);
  fake.sent.length = 0;
  deliver();
  expect(fake.sent.at(-1)?.[0]).toBe("suspend");
  expect(client.suspended).toBe(true);
  expect(authority.peers.get("p0")!.active).toBe(false);
  expect(authority.peers.get("p0")!.suspended).toBe(true);
  const count = fake.sent.length;
  client.step({ moveX: 1 });
  expect(fake.sent).toHaveLength(count);
  authority.phase = "results";
  authority.rematch("p0"); authority.rematch("p1");
  fake.sent.length = 0;
  deliver();
  expect(fake.sent.at(-1)?.[0]).toBe("suspend");
  expect(client.suspended).toBe(true);
  client.resume();
  expect(client.suspended).toBe(false);
  expect(fake.sent.at(-1)?.[0]).toBe("resume");
});

it("cancels held charge on visible blur while retaining active control", async () => {
  const authority = new MatchAuthority("room", false, "crypt-dodge");
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "crypt-dodge" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  now += 17;
  client.step({ strikeHeld: true });
  now += 17;
  client.releaseInput();
  client.step({ strikeHeld: true }); // Drain cancellation at the next normal control tick.
  expect(client.suspended).toBe(false);
  const packets = fake.sent.filter(([type]) => type === "input").map(([, value]) => value as import("../protocol").InputPacket);
  expect(packets.at(-1)!.command.cancel).toBe(true);
  expect(packets.at(-1)!.command.strikeReleased).not.toBe(true);
  now += 17;
  client.step({});
  now += 17;
  client.step({ moveX: 1 });
  expect(fake.sent.filter(([type]) => type === "input").length).toBeGreaterThan(packets.length);
});

it("renders covered authority on its delayed cursor and leaves active prediction unbuffered", async () => {
  const authority = new MatchAuthority("room", false, "crypt-dodge");
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "crypt-dodge" });
  await client.connect("quick");
  const deliver = () => fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  fake.messages.get("lobby")!(authority.lobby());
  deliver();
  expect(client.coveredObservation(now)).toBeNull();
  expect(client.diagnostics.coveredBufferTick).toBe(-1);
  client.suspend();
  authority.suspend("p0", true);
  deliver();
  for (let batch = 0; batch < 4; batch++) {
    now += 50;
    for (let i = 0; i < 3; i++) authority.advance();
    deliver();
  }
  const covered = client.coveredObservation(now)!;
  expect(covered.tick).toBeCloseTo(authority.session.getTick() - 6);
  expect(covered.state.tick).toBeLessThan(authority.session.getTick());
  expect(client.diagnostics.coveredBufferTick).toBe(covered.tick);
  client.resume();
  expect(client.diagnostics.coveredBufferTick).toBe(-1);
  authority.suspend("p0", false);
  for (let i = 0; i < 3; i++) authority.advance();
  deliver();
  expect(client.coveredObservation(now)).toBeNull();
});

it("does not reset a playing checkpoint or send control messages on duplicate resume", async () => {
  const authority = new MatchAuthority("room", false, "crypt-dodge");
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "crypt-dodge" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  client.step({});
  now += 17;
  client.step({ moveX: 1 });
  const count = fake.sent.length;
  const previousTick = client.simulationTick;
  client.resume(); client.resume();
  expect(fake.sent).toHaveLength(count);
  now += 17;
  client.step({ moveX: 1 });
  expect(client.simulationTick).toBeGreaterThan(previousTick);
  client.suspend();
  const suspendedCount = fake.sent.length;
  client.suspend();
  expect(fake.sent).toHaveLength(suspendedCount);
  client.resume();
  expect(fake.sent.at(-1)?.[0]).toBe("resume");
  expect(client.suspended).toBe(false);
});

it("renders shared spectator checkpoints without control or outbound play traffic, then adopts a seat", async () => {
  const authority = new MatchAuthority("room", true, "cryptball", false, true);
  authority.join("a", "A"); authority.join("b", "B");
  authority.start("a");
  advanceToPlay(authority);
  authority.admit("p0", "Viewer", undefined, "watch");
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.observerSnapshot([])));
  expect(client.spectator).toBe(true);
  expect(client.observe().controlledId).toBe("");
  const tick = client.simulationTick;
  fake.sent.length = 0;
  now += 10000;
  client.step({ moveX: 1, strikeHeld: true });
  client.update(); client.suspend(); client.resume();
  expect(client.simulationTick).toBe(tick);
  expect(fake.sent).toEqual([]);
  for (let i = 0; i < 60; i++) authority.advance();
  fake.messages.get("snapshot")!(encodeSnapshot(authority.observerSnapshot([])));
  expect(client.simulationTick).toBe(authority.session.getTick());
  expect(client.observe().controlledId).toBe("");

  const next = new MatchAuthority("room", true, "cryptball", false, true);
  next.join("p0", "Viewer"); next.join("b", "B"); next.start("p0");
  advanceToPlay(next);
  fake.messages.get("lobby")!(next.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(next.snapshot("p0", [])));
  expect(client.spectator).toBe(false);
  expect(client.observe().controlledId).toBe(next.session.observeFor("p0").controlledId);
});

it("a rejected destination reservation leaves the independent source session playable", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Player"); authority.join("b", "Other");
  authority.ready("p0"); authority.ready("b");
  authority.start(); advanceToPlay(authority);
  const source = createOnlineSession({ endpoint: "ws://test" });
  await source.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  source.step({});
  const destination = createOnlineSession({ endpoint: "ws://test" });
  fake.rejectReservation = true;
  await expect(destination.connectReservation({} as Parameters<typeof destination.connectReservation>[0])).rejects.toThrow("Court filled");
  expect(source.status).toBe("joined");
  expect(fake.leaves).toBe(0);
  const before = source.simulationTick;
  now += 17; source.step({moveX: 1});
  expect(source.simulationTick).toBeGreaterThan(before);
  expect(fake.sent.some(([type]) => type === "input")).toBe(true);
});

it("retries court-token recovery while the server is still processing the previous transport close", async () => {
  const authority = new MatchAuthority("room", true);
  authority.join("p0", "Player");
  const source = createOnlineSession({ endpoint: "ws://test" });
  await source.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const restored = createOnlineSession({ endpoint: "ws://test" });
  fake.reconnectFailures = 1;
  await expect(restored.reconnectCourt("room")).resolves.toBe(true);
  expect(fake.reconnects).toEqual(["room:secret", "room:secret"]);
  expect(fake.joins).toHaveLength(1);
});

it("waits for both court metadata and an authoritative role before reporting admission", async () => {
  const authority = new MatchAuthority("room", true, "cryptball", false, true);
  authority.join("a", "A"); authority.join("b", "B"); authority.start("a");
  authority.admit("p0", "Viewer", undefined, "watch");
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  let settled = false;
  const ready = client.waitForCourtReady().then(() => { settled = true; });
  fake.messages.get("lobby")!(authority.lobby());
  await Promise.resolve();
  expect(settled).toBe(false);
  fake.messages.get("snapshot")!(encodeSnapshot(authority.observerSnapshot([])));
  fake.messages.get("lobby")!({ ...authority.lobby(), epoch: authority.lobby().epoch + 1 });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(settled).toBe(false);
  fake.messages.get("lobby")!({ ...authority.lobby(), seats: [{ id: "p0" }] });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(settled).toBe(false);
  fake.messages.get("lobby")!(authority.lobby());
  await ready;
  expect(client.spectator).toBe(true);
  expect(client.observe().controlledId).toBe("");
});

it("bounds incomplete court hydration and rejects a session left during hydration", async () => {
  const client = createOnlineSession({ endpoint: "ws://test" });
  await client.connect("quick");
  const timeout = expect(client.waitForCourtReady(10)).rejects.toThrow("did not synchronize");
  now = 11;
  await timeout;
  const left = expect(client.waitForCourtReady()).rejects.toThrow("disconnected");
  await client.leave();
  await left;
});

it.each(["cryptkick", "rift-volley"] as const)("%s renders movement after a confirmed ready countdown without waiting for the play packet", async (sportId) => {
  const authority = new MatchAuthority("room", true, sportId);
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const checkpoint = authority.session.capture();
  checkpoint.state.phase = "ready";
  checkpoint.state.phaseTicks = 2;
  authority.session.restore(checkpoint);
  const client = createOnlineSession({ endpoint: "ws://test", sportId });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const initial = client.presentFrame(client.observe());
  const interpolation = new FrameInterpolation();
  for (let frame = 0; frame < 8; frame++) {
    now += 1000 / 60;
    client.step(frame ? { moveY: 1 } : {});
    const source = client.observe();
    const drawn = client.presentFrame(interpolation.draw(source, now, 0.5), source);
    expect(drawn.score).toEqual(checkpoint.state.score);
    if (client.rawObserve().phase === "play") {
      expect(source.phase).toBe("play");
      expect(source.phaseTicks).toBe(0);
      expect(source.players).toEqual(client.rawObserve().players);
    }
  }
  const moved = client.observe();
  expect(moved.phase).toBe("play");
  expect(moved.players[0].y).not.toBe(initial.players[0].y);
  expect(moved.volley?.rally).toBe(checkpoint.state.volley?.rally);
});

it.each(["snowball", "snowball-teams"] as const)("%s releases on the estimated server tick and discards opening action input", async sportId => {
  const authority = new MatchAuthority("room", true, sportId);
  const count = sportId === "snowball-teams" ? 4 : 2;
  for (let i = 0; i < count; i++) {
    authority.join(`p${i}`, `Player ${i}`);
    authority.ready(`p${i}`);
  }
  expect(authority.start("p0")).toBe(true);
  for (let tick = 0; tick < MULTIPLAYER_LOBBY_TICKS; tick++) authority.advance();
  const client = createOnlineSession({ endpoint: "ws://test", sportId });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  const deliver = () => fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [], undefined, authority.session.getTick() * TICK_MS)));
  deliver();
  expect(client.openingTicksRemaining).toBe(MULTIPLAYER_OPENING_TICKS);
  const confirmedDuel = () => {
    const state = client.inputAuthority();
    return state && snowballDuelRival(state, state.controlledId);
  };
  expect(confirmedDuel()).toBeUndefined();
  client.update();
  const ping = fake.sent.find(([type]) => type === "ping")![1] as { id: number; sent: number };
  now = 100;
  fake.messages.get("pong")!({ ...ping, epoch: authority.epoch, serverTime: 50, tick: 3, phase: "playing" });

  for (let tick = 0; tick < MULTIPLAYER_OPENING_TICKS - 5; tick++) authority.advance();
  now = (MULTIPLAYER_OPENING_TICKS - 1.75) * TICK_MS;
  deliver();
  const spawn = client.observe();
  expect(spawn.phase).toBe("ready");
  expect(client.openingTicksRemaining).toBe(2);
  const heldThrow = { strikePressed: true, strikeHeld: true, moveX: 1 };
  client.step({ ...heldThrow, slide: true, duckHeld: true });
  expect(fake.sent.filter(([type]) => type === "input")).toHaveLength(0);

  now = (MULTIPLAYER_OPENING_TICKS + 0.25) * TICK_MS;
  const released = client.observe();
  expect(released).toMatchObject({ tick: MULTIPLAYER_OPENING_TICKS, phase: "play", phaseTicks: 0,
    players: spawn.players, remainingTicks: spawn.remainingTicks });
  if (sportId === "snowball-teams") expect(released.dodge?.subphase).toBe("live");
  expect(client.openingTicksRemaining).toBe(0);
  expect(confirmedDuel()).toBeUndefined();
  client.step({ strikeHeld: true, moveX: 1 });
  client.step({ strikeReleased: true, duckHeld: true, moveX: 1 });
  client.step({ duckHeld: true, moveX: 1 });
  expect(fake.sent.filter(([type]) => type === "input")).toHaveLength(0);
  // Authority is two ticks behind the client's estimate when input resumes.
  for (let tick = 0; tick < 3; tick++) authority.advance();
  // A held movement key can carry through kickoff as soon as the action is released.
  client.step({ moveX: 1 });
  now += TICK_MS;
  client.step(heldThrow);
  now += TICK_MS;
  client.step({ slide: true, duckHeld: true });
  const [neutral, fresh, dive] = fake.sent.filter(([type]) => type === "input")
    .map(([, packet]) => packet as import("../protocol").InputPacket);
  expect(neutral.command.strikePressed).toBeFalsy();
  expect(neutral.command.strikeHeld).toBeFalsy();
  expect(neutral.command.slide).toBeFalsy();
  expect(neutral.command.duckHeld).toBeFalsy();
  expect(fresh.command).toMatchObject(heldThrow);
  expect(dive.command).toMatchObject({ slide: true, duckHeld: true });
  expect(client.rawObserve().players.find(player => player.id === released.controlledId)?.slideTicks).toBeGreaterThan(0);
  expect(authority.receive("p0", neutral)).toBe(true);
  expect(authority.receive("p0", fresh)).toBe(true);
  expect(authority.receive("p0", dive)).toBe(true);
  while (authority.session.getTick() < dive.tick) authority.advance();
  const applied = authority.snapshot("p0", []);
  expect(applied.terminalSeq).toBe(3);
  expect(applied.feedback.rejectionReasons["sequence-gap"]).toBe(0);
  deliver();
  if (sportId === "snowball") expect(confirmedDuel()?.id).toBe(authority.peers.get("p1")!.playerId);
  else expect(confirmedDuel()).toBeUndefined();
});

it.each(["snowball", "snowball-teams"] as const)("%s rejoins the same opening and controls the original athlete on release", async sportId => {
  const authority = new MatchAuthority("room", true, sportId);
  const count = sportId === "snowball-teams" ? 4 : 2;
  for (let i = 0; i < count; i++) {
    authority.join(`p${i}`, `Player ${i}`);
    authority.ready(`p${i}`);
  }
  expect(authority.start("p0")).toBe(true);
  for (let tick = 0; tick < MULTIPLAYER_LOBBY_TICKS + 30; tick++) authority.advance();
  const client = createOnlineSession({ endpoint: "ws://test", sportId });
  await client.connect("quick");
  const deliver = () => {
    fake.messages.get("lobby")!(authority.lobby());
    fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [], undefined, now)));
  };
  deliver();
  expect(client.openingTicksRemaining).toBe(MULTIPLAYER_OPENING_TICKS - 30);
  const original = authority.peers.get("p0")!;
  const generation = original.generation;
  const spawn = client.observe().players.find(player => player.id === original.playerId)!;
  const epoch = authority.epoch;

  authority.drop("p0");
  fake.signals.get("drop")!();
  expect(client.openingTicksRemaining).toBe(0);
  while (authority.session.getTick() < MULTIPLAYER_OPENING_TICKS - 12) authority.advance();
  now = (MULTIPLAYER_OPENING_TICKS - 42) * TICK_MS;
  authority.reconnect("p0");
  fake.signals.get("reconnect")!();
  deliver();
  expect(client.openingTicksRemaining).toBe(12);
  expect(fake.sent.at(-1)?.[0]).toBe("resume");
  authority.suspend("p0", false);
  deliver();
  expect(authority.peers.get("p0")).toMatchObject({ generation: generation + 1, active: true });
  expect(client.observe().controlledId).toBe(spawn.id);

  while (authority.session.getTick() < MULTIPLAYER_OPENING_TICKS) authority.advance();
  now += 12 * TICK_MS;
  deliver();
  const moveX = spawn.x < 0 ? 1 : -1;
  if (sportId === "snowball-teams") {
    client.step({ moveX });
    now += TICK_MS;
    client.step({ moveX: 0.1 });
  } else {
    client.step({});
  }
  now += TICK_MS;
  client.step({ moveX });
  const commands = fake.sent.filter(([type]) => type === "input")
    .map(([, packet]) => packet as import("../protocol").InputPacket);
  expect(commands).toHaveLength(sportId === "snowball-teams" ? 3 : 2);
  expect(commands.slice(0, -1).every(packet => !packet.command.moveX)).toBe(true);
  expect(commands.at(-1)).toMatchObject({ epoch, generation: generation + 1, command: { moveX } });
  for (const packet of commands) expect(authority.receive("p0", packet)).toBe(true);
  while (authority.session.getTick() < commands.at(-1)!.tick) authority.advance();
  const moved = authority.session.observeFor("p0").players.find(player => player.id === spawn.id)!;
  expect(moved.x).not.toBe(spawn.x);
});

it("shows the remaining opening from a spectator's late checkpoint without enabling control", async () => {
  const authority = new MatchAuthority("room", true, "snowball-teams", false, true);
  for (const id of ["a", "b", "c", "d"]) {
    authority.join(id, id);
    authority.ready(id);
  }
  expect(authority.start("a")).toBe(true);
  const startTick = MULTIPLAYER_OPENING_TICKS - 10;
  for (let tick = 0; tick < MULTIPLAYER_LOBBY_TICKS + startTick; tick++) authority.advance();
  authority.admit("p0", "Viewer", undefined, "watch");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball-teams" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  now = startTick * TICK_MS;
  fake.messages.get("snapshot")!(encodeSnapshot(authority.observerSnapshot([], undefined, now)));
  expect(client.openingTicksRemaining).toBe(10);
  expect(client.observe()).toMatchObject({ phase: "ready", controlledId: "" });
  expect(client.coveredObservation(now)).toBeNull();
  now += 11 * TICK_MS;
  expect(client.observe()).toMatchObject({ phase: "play", controlledId: "", dodge: { subphase: "live" } });
  expect(client.openingTicksRemaining).toBe(0);
  client.step({ moveX: 1 });
  expect(fake.sent.some(([type]) => type === "input")).toBe(false);
});

it("keeps other sports behind authoritative phase confirmation at ready expiry", async () => {
  const authority = new MatchAuthority("room", true, "cryptball");
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const checkpoint = authority.session.capture();
  checkpoint.state.phase = "ready";
  checkpoint.state.phaseTicks = 1;
  authority.session.restore(checkpoint);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "cryptball" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  for (let frame = 0; frame < 5; frame++) {
    now += 1000 / 60;
    client.step(frame ? { moveY: 1 } : {});
  }
  expect(client.rawObserve().phase).toBe("play");
  expect(client.observe().phase).toBe("ready");
  expect(client.observe().players).toEqual(authority.session.observeFor("p0").players);
});

it("holds the submitted play frame if a predicted point arrives before the countdown's play packet", async () => {
  const authority = new MatchAuthority("room", true, "rift-volley");
  for (const id of ["p0", "p1"]) { authority.join(id, id); authority.ready(id); }
  authority.start();
  advanceToPlay(authority);
  const checkpoint = authority.session.capture();
  checkpoint.state.phase = "ready";
  checkpoint.state.phaseTicks = 1;
  checkpoint.state.volley!.serving = false;
  Object.assign(checkpoint.state.ball, { x: -100 * 256, y: 0, z: 20 * 256, vx: 0, vy: 0, vz: -240 * 256 });
  authority.session.restore(checkpoint);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "rift-volley" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  fake.messages.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));
  const interpolation = new FrameInterpolation();
  const render = () => {
    const source = client.observe();
    return client.presentFrame(interpolation.draw(source, now, 0.5), source, source.tick - 0.5);
  };
  let lastPlay = render();
  for (let frame = 0; frame < 20; frame++) {
    now += 1000 / 60;
    client.step(frame ? { moveY: 1 } : {});
    if (client.rawObserve().phase !== "play") break;
    lastPlay = render();
  }
  expect(lastPlay.phase).toBe("play");
  expect(client.rawObserve().phase).toBe("goal");
  const clock = client.presentationTick;
  for (let frame = 0; frame < 3; frame++) {
    now += 1000 / 60;
    const held = render();
    expect(held.phase).toBe("play");
    expect(held.phaseTicks).toBe(lastPlay.phaseTicks);
    expect(held.tick).toBe(lastPlay.tick);
    expect(held.players).toEqual(lastPlay.players);
    expect(held.ball).toEqual(lastPlay.ball);
    expect(held.score).toEqual(checkpoint.state.score);
    expect(client.presentationTick).toBe(clock);
  }
});

it.each([true, false])("resolves a sideways dive timed from the displayed snowball at 100 ms RTT (dive=%s)", async (dodge) => {
  const authority = new MatchAuthority("room", true, "snowball");
  for (const id of ["p0", "p1"]) {
    authority.join(id, "Guest");
    authority.ready(id);
  }
  authority.start();
  for (let tick = 0; tick < 245; tick++) authority.advance();
  for (const id of ["p0", "p1"]) authority.suspend(id, false);
  const checkpoint = authority.session.capture();
  const [defender, thrower] = checkpoint.state.players;
  defender.x = 0;
  thrower.x = -110 * 256;
  defender.y = thrower.y = 60 * 256;
  authority.session.restore(checkpoint);
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball" });
  await client.connect("quick");
  fake.messages.get("lobby")!(authority.lobby());
  const snapshot = () => encodeSnapshot(authority.snapshot("p0", [], undefined, now));
  fake.messages.get("snapshot")!(snapshot());
  const interpolation = new FrameInterpolation();
  const deliveries = new Map<number, (() => void)[]>();
  const later = (frame: number, deliver: () => void) => {
    deliveries.set(frame + 3, [...deliveries.get(frame + 3) ?? [], deliver]);
  };
  let sent = 0;
  let sawIncomingShot = false;
  let dodgeAccepted = false;
  for (let frame = 0; frame < 90; frame++) {
    now = frame * 1000 / 60;
    for (const deliver of deliveries.get(frame) ?? []) deliver();
    if (frame === 30) {
      const cp = authority.session.capture();
      const athlete = cp.state.snowball!.athletes[thrower.id];
      Object.assign(athlete, { phase: "throw", actionStart: cp.state.tick - 5, actionEnd: cp.state.tick + 1, charge: 30, heading: 0 });
      authority.session.restore(cp);
    }
    authority.advance();
    if (frame % 3 === 0) {
      const bytes = snapshot();
      later(frame, () => fake.messages.get("snapshot")!(bytes));
    }
    if (frame % 6 === 0) authority.heartbeat("p1", {
      epoch: authority.epoch, generation: authority.peers.get("p1")!.generation,
      revision: authority.session.getControllerRevision("p1")!,
    });
    const state = client.observe();
    const drawn = client.presentFrame(interpolation.draw(state, now, 0.5), state);
    const shot = drawn.snowball!.shots[0];
    const distance = shot ? (drawn.players[0].x - shot.x) / 256 : Infinity;
    const inReach = !sawIncomingShot && distance > 0 && distance <= 67;
    if (inReach) sawIncomingShot = true;
    // Clear the incoming throw by moving across its path.
    client.step(inReach && dodge ? { slide: true, moveY: 1 } : {});
    while (sent < fake.sent.length) {
      const [type, value] = fake.sent[sent++];
      if (type === "input") later(frame, () => {
        const accepted = authority.receive("p0", value);
        if ((value as import("../protocol").InputPacket).command.slide) dodgeAccepted = accepted;
      });
      if (type === "heartbeat") later(frame, () => { authority.heartbeat("p0", value); });
      if (type === "ping") later(frame, () => {
        const pong = { ...value as object, serverTime: now, tick: authority.session.getTick(), epoch: authority.epoch, phase: authority.phase };
        later(frame + 3, () => fake.messages.get("pong")!(pong));
      });
    }
  }
  expect(client.diagnostics.rttMs).toBeCloseTo(100);
  expect(sawIncomingShot).toBe(true);
  expect(dodgeAccepted).toBe(dodge);
  expect(authority.session.observe().snowball!.athletes[defender.id].health).toBe(dodge ? 3 : 2);
  expect(client.observe().snowball!.athletes[defender.id].health).toBe(dodge ? 3 : 2);
});

it("sends side selections only in a waiting Snowball team room", async () => {
  const authority = new MatchAuthority("room", true, "snowball-teams");
  authority.join("p0", "Guest", undefined, "captain");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball-teams", preferredSide: 0 });
  await client.connect("quick");
  expect(fake.joins.at(-1)).toMatchObject({ sportId: "snowball-teams", preferredSide: 0 });
  const deliverLobby = () => fake.messages.get("lobby")!(authority.lobby());
  deliverLobby();
  expect(fake.sent.some(([type]) => type === "ready")).toBe(false);
  client.selectSide(1);
  expect(fake.sent.at(-1)).toEqual(["side", { side: 1 }]);
  authority.selectSide("p0", 1);
  deliverLobby();
  expect(client.lobby?.seats[0]).toMatchObject({ team: 1, skin: "captain", avatarColor: "foxes" });
  authority.phase = "countdown";
  deliverLobby();
  const before = fake.sent.length;
  client.selectSide(0);
  expect(fake.sent).toHaveLength(before);
});

for (const sportId of ["snowball", "snowball-teams"] as const) {
  it.each(["receipt", "rescheduled receipt", "restored charge", "terminal without receipt"] as const)(`${sportId} reconciles a predicted fake after %s`, async outcome => {
    const match = new MatchAuthority("room", true, sportId);
    for (let i = 0; i < match.capacity; i++) {
      match.join(`p${i}`, "Player");
      match.ready(`p${i}`);
    }
    match.start();
    advanceToPlay(match);
    match.session.drainEvents();
    const client = createOnlineSession({ endpoint: "ws://test", sportId });
    await client.connect("quick");
    fake.messages.get("lobby")!(match.lobby());
    const deliver = (events = match.session.drainEvents()) =>
      fake.messages.get("snapshot")!(encodeSnapshot(match.snapshot("p0", events)));
    deliver();
    const sent = () => fake.sent.filter(([type]) => type === "input").map(([, packet]) => packet as InputPacket);
    client.step({ fake: true });
    expect(sent()).toHaveLength(0);
    expect(client.inputNeutralPending).toBe(true);
    expect(client.inputAuthority()?.tick).toBe(match.session.getTick());
    client.step({});
    now += TICK_MS;
    client.step({ strikePressed: true, strikeHeld: true });
    now += TICK_MS;
    client.step({ fake: true, aim: 48 });
    const [neutral, charge, pump] = sent();
    expect(pump.command.fake).toBe(true);
    expect(client.inputAuthority()?.players.find(p => p.id === client.rawObserve().controlledId)?.charging).toBe(false);

    const fakes = new WinterFakes();
    const drawn = () => client.presentFrame(client.observe());
    const sample = (events = client.drainEvents()) => {
      const scene = drawn();
      fakes.ingest(scene, events, now);
      return fakes.sample(scene, scene.players.find(p => p.id === scene.controlledId)!, now, true);
    };
    const predicted = client.drainEvents();
    expect(predicted).toEqual([expect.objectContaining({ type: "snowball-fake", predicted: true, tick: pump.tick, heading: 48 })]);
    expect(sample(predicted)?.age).toBe(0);

    expect(match.receive("p0", neutral)).toBe(true);
    expect(match.receive("p0", charge)).toBe(true);
    // Arrive one tick late. The accepted execution slot is now beyond the last predicted tick.
    if (outcome === "rescheduled receipt")
      while (match.session.getTick() < pump.tick) match.advance();
    if (outcome !== "restored charge") expect(match.receive("p0", pump)).toBe(true);
    while (match.session.getTick() < pump.tick - 1) match.advance();
    now += TICK_MS;
    deliver();
    expect(client.drainEvents()).toEqual([]);
    expect(sample([])?.age).toBeCloseTo(1);
    expect(client.inputAuthority()?.players.find(p => p.id === client.rawObserve().controlledId)?.charging).toBe(true);

    match.advance();
    now += TICK_MS;
    const authoritative = match.session.drainEvents();
    expect(authoritative.some(event => event.type === "snowball-fake")).toBe(outcome !== "restored charge");
    deliver(outcome === "terminal without receipt" ? [] : authoritative);
    expect(client.drainEvents()).toEqual([]);
    if (outcome === "receipt" || outcome === "rescheduled receipt") {
      expect(sample([])?.age).toBeCloseTo(2);
      expect(client.diagnostics.cosmeticConfirmed).toBe(1);
    } else {
      expect(sample([])).toBeUndefined();
      expect(client.rawObserve().players.find(p => p.id === client.rawObserve().controlledId)?.charging)
        .toBe(outcome === "restored charge");
      expect(client.diagnostics.cosmeticExpired).toBe(1);
    }
    deliver(authoritative);
    expect(client.drainEvents()).toEqual([]);
    client.suspend();
    expect(client.inputAuthority()).toBeNull();
    expect(sample([])).toBeUndefined();
  });
}

it("delivers fresh Snowball fakes to the delayed spectator view and ignores a stalled backlog", async () => {
  const match = new MatchAuthority("room", true, "snowball", false, true);
  for (let i = 1; i <= match.capacity; i++) {
    match.join(`p${i}`, "Player");
    match.ready(`p${i}`);
  }
  match.start();
  advanceToPlay(match);
  match.admit("p0", "Viewer", undefined, "watch");
  const client = createOnlineSession({ endpoint: "ws://test", sportId: "snowball" });
  await client.connect("join", "room");
  fake.messages.get("lobby")!(match.lobby());
  const deliver = (events = match.session.drainEvents()) =>
    fake.messages.get("snapshot")!(encodeSnapshot(match.observerSnapshot(events)));
  deliver();
  client.drainEvents();
  expect(client.spectator).toBe(true);
  expect(client.inputAuthority()).toBeNull();

  const p1 = match.peers.get("p1")!;
  const send = (command: InputPacket["command"]) => expect(match.receive("p1", {
    epoch: match.epoch, generation: p1.generation, revision: match.session.getControllerRevision("p1"),
    seq: p1.lastSeq + 1, tick: match.session.getTick() + 1, command,
  })).toBe(true);
  send({ strikePressed: true, strikeHeld: true });
  match.advance();
  now += TICK_MS;
  send({ fake: true });
  match.advance();
  now += TICK_MS;
  const authoritative = match.session.drainEvents();
  deliver(authoritative);
  const event = client.drainEvents().find(e => e.type === "snowball-fake")!;
  expect(event).toMatchObject({ type: "snowball-fake", playerId: p1.playerId });
  expect(client.coveredObservation(now)?.tick).toBeLessThan(event.tick);
  now += 100;
  const covered = client.coveredObservation(now)!;
  expect(covered.tick).toBe(event.tick);
  const fakes = new WinterFakes();
  fakes.ingest(covered.state, [event], now);
  expect(fakes.sample(covered.state, covered.state.players.find(p => p.id === p1.playerId)!, now, true)?.age).toBe(0);

  const resync = match.observerSnapshot([{ ...event, counter: Number(event.counter) + 1 }]);
  resync.resyncId = 1;
  fake.messages.get("snapshot")!(encodeSnapshot(resync));
  expect(client.drainEvents()).toEqual([]);
  const resynced = client.coveredObservation(now)!;
  fakes.ingest(resynced.state, [event], now);
  expect(fakes.sample(resynced.state, resynced.state.players.find(p => p.id === p1.playerId)!, now, true)).toBeUndefined();

  now += 250;
  deliver(authoritative.map(e => ({ ...e, counter: Number(e.counter) + 100 })));
  expect(client.drainEvents()).toEqual([]);
});
