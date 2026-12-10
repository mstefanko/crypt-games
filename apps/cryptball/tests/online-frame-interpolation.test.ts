import { expect, it, vi } from "vitest";
import { createInitialState } from "../sim/session";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { extractPoses } from "../src/online/poses";

for (const mode of [
  "cryptball",
  "cryptkick",
  "rift-volley",
  "cryptcheck",
  "crypt-dodge",
  "crypt-guardian",
] as const) {
  it(`${mode}: interpolates adjacent prediction with at most one tick of local delay`, () => {
    const f = new FrameInterpolation(),
      s = createInitialState("match", {}, mode);
    s.phase = "play";
    const p = s.players[0],
      x = p.x;
    f.capture(s);
    s.tick++;
    p.x += 256;
    f.capture(s);
    const drawn = f.draw(s, 16, 0.5);
    expect(drawn.players[0].x).toBe(x + 128);
    expect(p.x).toBe(x + 256);
    expect(f.draw(s, 20, 1).players[0].x).toBe(p.x);
    expect(drawn.tick).toBe(s.tick);
  });
}
it("captures intermediate simulation ticks during catch-up and clamps without extrapolation", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  for (let i = 0; i < 3; i++) {
    s.tick++;
    s.players[0].x += 256;
    f.capture(s);
  }
  expect(f.draw(s, 50, 0.5).players[0].x).toBe(s.players[0].x - 128);
  expect(f.draw(s, 51, 9).players[0].x).toBe(s.players[0].x);
});
it("ownership resets only that ball and keeps held balls attached to rendered holders", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  s.tick++;
  s.players[0].x += 256;
  s.possessionId = s.players[0].id;
  s.ball.x = s.players[0].x + 500;
  const drawn = f.draw(s, 16, 0.5);
  expect(drawn.players[0].x).toBe(s.players[0].x - 128);
  expect(drawn.ball.x - drawn.players[0].x).toBe(500);
});
it("resets scene on scores and long pauses, preserves authoritative values", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  s.tick++;
  s.players[0].x += 256;
  s.score[0]++;
  expect(f.draw(s, 16, 0).players[0].x).toBe(s.players[0].x);
  s.tick++;
  s.players[0].x += 256;
  expect(f.draw(s, 1000, 0).players[0].x).toBe(s.players[0].x);
  s.phase = "goal";
  expect(f.draw(s, 1010, 0)).toBe(s);
});
it("corrects only equal logical times and decays in the sole presentation owner", () => {
  const f = new FrameInterpolation(),
    before = createInitialState();
  before.phase = "play";
  const after = structuredClone(before);
  after.players[0].x += 256;
  f.correct(before, after, 0, "epoch");
  expect(f.draw(after, 0).players[0].x).toBe(before.players[0].x);
  expect(f.draw(after, 65).players[0].x).toBeGreaterThan(before.players[0].x);
  after.tick++;
  f.correct(before, after, 70, "epoch");
  expect(f.draw(after, 70).players[0].x).toBe(after.players[0].x);
});
it("uses all Dodge ball IDs, keeps primary alias, and resets retired/throw entities independently", () => {
  const f = new FrameInterpolation(),
    s = createInitialState("match", {}, "crypt-dodge");
  s.phase = "play";
  for (const b of s.dodge!.balls) {
    b.mode.holderId = null;
    b.mode.state = "dead-loose";
    b.physical.vx = 256;
  }
  f.capture(s);
  s.tick++;
  for (const b of s.dodge!.balls) b.physical.x += 256;
  const b = s.dodge!.balls[1];
  b.mode.throwId++;
  const result = f.draw(s, 16, 0.5);
  expect(result.dodge!.balls[0].physical.x).toBe(
    s.dodge!.balls[0].physical.x - 128,
  );
  expect(result.dodge!.balls[1].physical.x).toBe(b.physical.x);
  expect(result.ball).toBe(result.dodge!.balls[0].physical);
  expect(
    [...extractPoses(s).entities.keys()].filter((k) => k.startsWith("ball:")),
  ).toHaveLength(s.dodge!.balls.length);
});
it("covers Guardian orbs, moving boss and projectiles without changing telegraph timing", () => {
  const f = new FrameInterpolation(),
    s = createInitialState("match", {}, "crypt-guardian"),
    g = s.guardian!;
  s.phase = "play";
  for (const orb of g.orbs) {
    orb.possessionId = null;
    orb.ball.vx = 256;
  }
  g.projectiles.push({
    id: "test",
    x: 0,
    y: 0,
    vx: 256,
    vy: 0,
    radius: 1,
    lifeTicks: 20,
    attackId: 1,
    endX: 100,
    endY: 0,
    rx: 0,
    ry: 0,
  });
  f.capture(s);
  s.tick++;
  g.descriptor.x += 256;
  g.projectiles[0].x += 256;
  for (const orb of g.orbs) orb.ball.x += 256;
  const result = f.draw(s, 16, 0.5),
    drawn = result.guardian!;
  expect(drawn.descriptor.x).toBe(g.descriptor.x - 128);
  expect(drawn.projectiles[0].x).toBe(128);
  for (let i = 0; i < g.orbs.length; i++)
    expect(drawn.orbs[i].ball.x).toBe(g.orbs[i].ball.x - 128);
  expect(result.ball).toBe(
    drawn.orbs.find((o) => o.id === drawn.activeOrbId)!.ball,
  );
  expect(drawn.attack).toBe(g.attack);
  expect(drawn.projectiles[0].lifeTicks).toBe(20);
});
it("snaps rebound/contact direction changes instead of extrapolating through them", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  s.ball.vx = 256;
  f.capture(s);
  s.tick++;
  s.ball.x += 256;
  s.ball.vx = -256;
  expect(f.draw(s, 16, 0.5).ball.x).toBe(s.ball.x);
});
it("periodic zero and nonzero corrections preserve the adjacent render interval", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  for (let tick = 1; tick <= 12; tick++) {
    s.tick++;
    s.players[0].x += 256;
    f.capture(s);
    const before = structuredClone(s);
    if (tick % 3 === 0) {
      if (tick % 6 === 0) s.players[0].x += 128;
      f.correct(before, s, tick * 16, "epoch");
    }
    const a = f.draw(s, tick * 16, 0),
      b = f.draw(s, tick * 16, 0.5),
      c = f.draw(s, tick * 16, 1);
    expect(b.players[0].x - a.players[0].x).toBe(128);
    expect(c.players[0].x - b.players[0].x).toBe(128);
  }
});
it("never carries a correction offset across a ball generation", () => {
  const f = new FrameInterpolation(),
    a = createInitialState();
  a.phase = "play";
  const b = structuredClone(a);
  b.ball.x += 256;
  f.correct(a, b, 0, "epoch");
  const next = structuredClone(b);
  next.possessionId = next.players[0].id;
  f.correct(next, next, 10, "epoch");
  expect(f.draw(next, 10).ball.x).toBe(next.ball.x);
});
it("keeps corrected Volley ball centers above the radius floor", () => {
  const f = new FrameInterpolation(),
    a = createInitialState("match", {}, "rift-volley");
  a.phase = "play";
  a.ball.z = 0;
  const b = structuredClone(a);
  b.ball.z = 1;
  f.correct(a, b, 0, "epoch");
  expect(f.draw(b, 0).ball.z).toBeGreaterThan(1);
});
it("does not retain offsets when confirmed correction pairs already reflect a new scene", () => {
  const f = new FrameInterpolation(),
    a = createInitialState();
  a.phase = "play";
  const b = structuredClone(a);
  b.players[0].x += 256;
  f.correct(a, b, 0, "epoch");
  const round = structuredClone(b);
  round.score[0]++;
  f.correct(round, round, 10, "epoch");
  expect(f.draw(round, 10).players[0].x).toBe(round.players[0].x);
});
it("bounds fast-ball teleport detection using per-tick displacement rather than per-second velocity", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  s.ball.vx = 600 * 256;
  f.capture(s);
  s.tick++;
  s.ball.x += 10 * 256;
  expect(f.draw(s, 16, 0.5).ball.x).toBe(s.ball.x - 5 * 256);
  s.tick++;
  s.ball.x += 100 * 256;
  expect(f.draw(s, 32, 0.5).ball.x).toBe(s.ball.x);
});
it("normal control switches preserve unrelated entity interpolation while explicit ownership resets snap", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  s.tick++;
  s.players[1].x += 256;
  f.capture(s);
  const before = structuredClone(s);
  s.controlledId = s.players[1].id;
  f.correct(before, s, 16, "epoch:generation:participant");
  expect(f.draw(s, 16, 0.5).players[1].x).toBe(s.players[1].x - 128);
  expect(f.draw(s, 17, 1).players[1].x).toBe(s.players[1].x);
  f.correct(s, s, 18, "epoch:generation:participant", true);
  expect(f.draw(s, 18, 0.5).players[1].x).toBe(s.players[1].x);
});
it("captured rendering reuses lifecycle extraction and safely falls back after reset", () => {
  const f = new FrameInterpolation(),
    s = createInitialState();
  s.phase = "play";
  f.capture(s);
  s.tick++;
  s.players[0].x += 256;
  f.capture(s);
  Object.defineProperty(s.ball, "passTick", {
    get() {
      throw Error("duplicate pose extraction");
    },
    enumerable: false,
    configurable: true,
  });
  expect(f.drawCaptured(s, 16, 0.5).players[0].x).toBe(s.players[0].x - 128);
  Object.defineProperty(s.ball, "passTick", { value: 0, configurable: true });
  f.reset();
  expect(f.drawCaptured(s, 32, 0.5).players[0].x).toBe(s.players[0].x);
});
it("generation markers do not serialize entity identities and remain detached", () => {
  const s = createInitialState();
  s.phase = "play";
  s.ball.lastTouch = 'player:[null,"marker"]';
  const frame = extractPoses(s),
    generation = frame.entities.get("ball:primary")!.generation;
  expect(generation).toContain(s.ball.lastTouch);
  s.ball.lastTouch = "different";
  expect(generation).not.toContain("different");
});

it("serializes only the scene key rather than every entity generation", () => {
  const s = createInitialState("match", {}, "crypt-dodge");
  const stringify = vi.spyOn(JSON, "stringify");
  try {
    const pose = extractPoses(s);
    expect(pose.entities.size).toBeGreaterThan(1);
    expect(stringify).toHaveBeenCalledTimes(1);
  } finally {
    stringify.mockRestore();
  }
});

it("keeps moving through ordinary Dodge damage and snaps to the sideline on elimination", () => {
  const frame = new FrameInterpolation();
  const state = createInitialState("match", {}, "crypt-dodge");
  state.phase = "play";
  const player = state.players[0];
  const athlete = state.dodge!.athletes[player.id];
  frame.capture(state);
  state.tick++;
  athlete.lives--;
  player.x += 256;
  expect(frame.draw(state, 16, 0.5).players[0].x).toBe(player.x - 128);
  state.tick++;
  athlete.lives = 0;
  player.y = 86 * 256;
  expect(frame.draw(state, 32, 0.5).players[0].y).toBe(player.y);
});

it("keeps Volley serve release local to the ball generation", () => {
  const f = new FrameInterpolation(),
    before = createInitialState("match", {}, "rift-volley");
  before.phase = "play";
  f.capture(before);
  const after = structuredClone(before);
  after.tick++;
  after.volley!.serving = false;
  after.players[3].x += 256;
  after.ball.x += 6 * 256;
  const drawn = f.draw(after, 16, 0.5);
  expect(drawn.players[3].x).toBe(before.players[3].x + 128);
  expect(drawn.ball.x).toBe(after.ball.x);
  // A same-tick authority correction still smooths athletes at release.
  const correction = new FrameInterpolation(),
    corrected = structuredClone(before);
  corrected.volley!.serving = false;
  corrected.players[3].x += 256;
  corrected.ball.x += 6 * 256;
  correction.correct(before, corrected, 20, "epoch");
  const reconciled = correction.draw(corrected, 20);
  expect(reconciled.players[3].x).toBe(before.players[3].x);
  expect(reconciled.ball.x).toBe(corrected.ball.x);
});
it("attaches a waiting Volley serve to its interpolated server on either team", () => {
  for (const team of [0, 1] as const) {
    const f = new FrameInterpolation(),
      state = createInitialState("match", {}, "rift-volley");
    state.phase = "play";
    state.volley!.serveTeam = team;
    const server = state.players.find((p) => p.team === team)!;
    state.ball.x = server.x + (team === 0 ? 11 : -11) * 256;
    state.ball.y = server.y;
    f.capture(state);
    state.tick++;
    server.x += 256;
    server.y += 256;
    state.ball.x += 256;
    state.ball.y += 256;
    const drawn = f.draw(state, 16, 0.5),
      drawnServer = drawn.players.find((p) => p.id === server.id)!;
    expect(drawnServer.x).toBe(server.x - 128);
    expect(drawn.ball.x - drawnServer.x).toBe((team === 0 ? 11 : -11) * 256);
    expect(drawn.ball.y).toBe(drawnServer.y);
  }
});

const WORLD = 256;

function snowballHandoffFrame(x: number, y: number) {
  const state = createInitialState("match", {}, "snowball-teams");
  state.phase = "play";
  state.tick = 620;
  state.dodge!.subphase = "live";
  const player = state.players[1];
  player.x = x * WORLD;
  player.y = y * WORLD;
  const ball = state.dodge!.balls[1];
  ball.mode.state = "held";
  ball.mode.holderId = player.id;
  ball.physical.x = player.x + 5 * WORLD;
  ball.physical.y = player.y - 3 * WORLD;
  return { state, player, ball };
}

function moveSnowballHolder(state: ReturnType<typeof createInitialState>, x: number, y: number) {
  const player = state.players[1];
  const ball = state.dodge!.balls[1];
  player.x += x * WORLD;
  player.y += y * WORLD;
  ball.physical.x += x * WORLD;
  ball.physical.y += y * WORLD;
}

it("blends the tick-620 Snowball takeover while attaching and releasing its ball", () => {
  const frame = new FrameInterpolation();
  // The submitted player-1 positions from frames 677 and 678, used
  // here as a same-tick fixture for the 23.93-unit presentation correction.
  const { state, player } = snowballHandoffFrame(-198.92578125, -19.2421875);
  const { state: after } = snowballHandoffFrame(-175.62890625, -13.75390625);
  after.players[0].x += 24 * WORLD;
  after.players[2].x += 24 * WORLD;
  frame.draw(state, 84);
  frame.correct(state, after, 100, "match", false, { started: [player.id], ended: [] });
  const corrected = frame.draw(after, 100);
  expect(corrected.players[1].x).toBe(player.x);
  expect(corrected.players[1].y).toBe(player.y);
  expect(corrected.players[0].x).toBe(after.players[0].x);
  expect(corrected.players[2].x).toBe(after.players[2].x);
  expect(corrected.dodge!.balls[1].physical.x - corrected.players[1].x).toBe(5 * WORLD);
  expect(corrected.dodge!.balls[1].physical.y - corrected.players[1].y).toBe(-3 * WORLD);

  after.tick++;
  moveSnowballHolder(after, 1, 0);
  const moving = frame.draw(after, 116, 0.5);
  expect(moving.players[1].x - player.x).toBeLessThan(12 * WORLD);
  expect(moving.dodge!.balls[1].physical.x - moving.players[1].x).toBe(5 * WORLD);
  after.tick++;
  const flight = after.dodge!.balls[1];
  flight.mode.state = "hostile-flight";
  flight.mode.holderId = null;
  flight.mode.throwId++;
  flight.physical.x += 4 * WORLD;
  const released = frame.draw(after, 132, 0.5);
  expect(released.dodge!.balls[1].physical.x).toBe(flight.physical.x);
  expect(released.players[1].x).toBeLessThan(after.players[1].x);
  for (let time = 148; time < 306; time += 16) frame.draw(after, time);
  expect(frame.draw(after, 306).players[1].x).toBeLessThan(after.players[1].x);
  expect(frame.draw(after, 307).players[1]).toEqual(after.players[1]);
});

it.each([
  [0, 14, 19, -1], // Valid stands with a blocked chord past the snowman.
  [-190, 62, -157, 62], // Open cover with a correction above the handoff cap.
])("snaps a Snowball takeover from (%i, %i) to (%i, %i) outside the blend limits", (x, y, targetX, targetY) => {
  const frame = new FrameInterpolation();
  const before = snowballHandoffFrame(x, y);
  const { state: after, player } = snowballHandoffFrame(targetX, targetY);
  frame.draw(before.state, 84);
  frame.correct(before.state, after, 100, "match", false, { started: [player.id], ended: [] });
  expect(frame.draw(after, 100).players[1]).toEqual(player);
});

it("ends the Snowball blend as a moving target would pull its displayed body into cover", () => {
  const frame = new FrameInterpolation();
  const before = snowballHandoffFrame(36, 0);
  const { state: after, player } = snowballHandoffFrame(56, 0);
  frame.draw(before.state, 84);
  frame.correct(before.state, after, 100, "match", false, { started: [player.id], ended: [] });
  expect(frame.draw(after, 100).players[1].x).toBe(before.player.x);
  after.tick++;
  moveSnowballHolder(after, -5, 2);
  expect(frame.draw(after, 116).players[1].x).toBeLessThan(player.x);
  after.tick++;
  moveSnowballHolder(after, -8, 8);
  expect(frame.draw(after, 132).players[1]).toEqual(player);
  after.tick++;
  moveSnowballHolder(after, 1, 0);
  expect(frame.draw(after, 148).players[1]).toEqual(player);
});

it.each(["bench", "reactivation", "round", "reset"] as const)(
  "ends the Snowball blend immediately on %s",
  reason => {
    const frame = new FrameInterpolation();
    const { state: before, player } = snowballHandoffFrame(-160, 62);
    const after = structuredClone(before);
    moveSnowballHolder(after, 24, 0);
    frame.draw(before, 84);
    frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
    expect(frame.draw(after, 100).players[1].x).toBe(player.x);
    if (reason === "bench") {
      after.tick++;
      after.dodge!.athletes[player.id].lives = 0;
      after.players[1].x = -180 * WORLD;
      after.players[1].y = -75 * WORLD;
    }
    if (reason === "reactivation")
      frame.correct(after, after, 116, "match", false, { started: [], ended: [player.id] });
    if (reason === "round") after.dodge!.round++;
    if (reason === "reset") frame.reset();
    expect(frame.draw(after, 116, 0).players[1]).toEqual(after.players[1]);
  },
);

it("uses each Snowball correction once and duplicate checkpoints preserve the decay clock", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-160, 62);
  const after = structuredClone(before);
  moveSnowballHolder(after, 24, 0);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  const corrected = structuredClone(after);
  moveSnowballHolder(corrected, 1, 0);
  frame.correct(after, corrected, 100, "match");
  expect(frame.draw(corrected, 100).players[1].x).toBe(player.x);
  for (const time of [132, 164, 196, 228, 260, 292, 308]) {
    frame.correct(corrected, corrected, time, "match");
    expect(frame.draw(corrected, time).players[1].x).toBe(
      Math.round(corrected.players[1].x - 25 * WORLD * Math.exp(-(time - 100) / 65)),
    );
  }
  expect(frame.draw(corrected, 310).players[1].x).toBe(corrected.players[1].x);
});

it("combines a later Snowball correction with the already decayed active offset", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-160, 62);
  const after = structuredClone(before);
  moveSnowballHolder(after, 24, 0);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  const active = frame.draw(after, 140).players[1].x;
  const corrected = structuredClone(after);
  moveSnowballHolder(corrected, 3, 0);
  frame.correct(after, corrected, 140, "match");
  expect(frame.draw(corrected, 140).players[1].x).toBe(active);
  const expectedOffset = (-24 * Math.exp(-40 / 65) - 3) * Math.exp(-16 / 65);
  expect(frame.draw(corrected, 156).players[1].x).toBe(
    Math.round(corrected.players[1].x + expectedOffset * WORLD),
  );
});

it("allows an ordinary correction after the Snowball handoff offset has decayed below one unit", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-160, 62);
  const after = structuredClone(before);
  moveSnowballHolder(after, 24, 0);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  for (const time of [100, 150, 200, 250, 300]) frame.draw(after, time);
  const corrected = structuredClone(after);
  moveSnowballHolder(corrected, 3, 0);
  frame.correct(after, corrected, 310, "match");
  expect(frame.draw(corrected, 310).players[1].x).toBe(after.players[1].x);
});

it.each([
  { correction: 48, speed: 96, blends: true },
  { correction: 48, speed: 47, blends: false },
  { correction: 57, speed: 96, blends: false },
])("bounds a moving Snowball handoff at $speed units/s and $correction units of correction", ({ correction, speed, blends }) => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-198, -7);
  player.vy = -speed * WORLD;
  const after = structuredClone(before);
  moveSnowballHolder(after, 0, -correction);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  const corrected = frame.draw(after, 100).players[1];
  expect(corrected.y).toBe(blends ? player.y : after.players[1].y);
  if (!blends) return;

  after.tick++;
  moveSnowballHolder(after, 0, -Math.round(96 * WORLD / 60) / WORLD);
  const moved = frame.draw(after, 116).players[1];
  expect(Math.abs(moved.y - corrected.y)).toBeLessThanOrEqual((12 + 96 * 0.016) * WORLD);
  expect(moved.y).toBeGreaterThan(after.players[1].y);
});

it("snaps when a rapid second moving correction pushes the existing handoff past its cap", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-198, -7);
  player.vy = -96 * WORLD;
  const after = structuredClone(before);
  moveSnowballHolder(after, 0, -48);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  expect(frame.draw(after, 100).players[1].y).toBe(player.y);
  const corrected = structuredClone(after);
  moveSnowballHolder(corrected, 0, -14);
  frame.correct(after, corrected, 104, "match");
  expect(frame.draw(corrected, 104).players[1].y).toBe(corrected.players[1].y);
});

it("keeps an ordinary correction when controller reactivation drops the exceptional tail", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-160, 62);
  const after = structuredClone(before);
  moveSnowballHolder(after, 24, 0);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  expect(frame.draw(after, 100).players[1].x).toBe(player.x);
  const regained = structuredClone(after);
  moveSnowballHolder(regained, 4, 0);
  frame.correct(after, regained, 116, "match", false, { started: [], ended: [player.id] });
  expect(frame.draw(regained, 116).players[1].x).toBe(after.players[1].x);
  expect(frame.draw(regained, 132).players[1].x).toBeGreaterThan(after.players[1].x);

  const confirmed = structuredClone(regained);
  moveSnowballHolder(confirmed, -2, 0);
  frame.correct(regained, confirmed, 132, "match", false, { started: [], ended: [player.id] });
  expect(frame.draw(confirmed, 132).players[1].x).toBeGreaterThan(after.players[1].x);
});

it("snaps a new 20-unit correction during an unrelated active handoff tail", () => {
  const frame = new FrameInterpolation();
  const { state: before, player } = snowballHandoffFrame(-160, 62);
  const after = structuredClone(before);
  moveSnowballHolder(after, 24, 0);
  frame.draw(before, 84);
  frame.correct(before, after, 100, "match", false, { started: [player.id], ended: [] });
  expect(frame.draw(after, 100).players[1].x).toBe(player.x);
  const corrected = structuredClone(after);
  moveSnowballHolder(corrected, 20, 0);
  frame.correct(after, corrected, 160, "match");
  expect(frame.draw(corrected, 160).players[1].x).toBe(corrected.players[1].x);
});
