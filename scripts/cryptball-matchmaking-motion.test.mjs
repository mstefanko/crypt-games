import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "./cryptball-matchmaking-motion.mjs";

function trace(
  sport,
  {
    jumpAt,
    faded = false,
    contactAt,
    scoreAt,
    ordinary = false,
    samePhase = false,
    protection = 0,
  } = {},
) {
  return Array.from({ length: 80 }, (_, i) => {
    const launch = i >= 10;
    const touched = ordinary || launch;
    const b = {
      tick: i,
      x: launch ? (i - 9) * 2 : 0,
      y: 0,
      z: 0,
      vx: launch ? 120 : 0,
      vy: 0,
      vz: 0,
      lastTouch: touched ? "p0" : null,
      restartTeam: 0,
      protection,
      serving: sport === "rift-volley" ? !launch : undefined,
      contactTick:
        sport === "rift-volley"
          ? i >= (contactAt ?? Infinity)
            ? 20
            : launch
              ? 10
              : 0
          : undefined,
    };
    if (i >= (jumpAt ?? Infinity)) b.x += 80;
    if (i >= (contactAt ?? Infinity)) b.lastTouch = "p1";
    return {
      at: i * 17,
      tick: i,
      screen: "play",
      phase: !samePhase && i === 9 ? "ready" : "play",
      epoch: 1,
      round: 1,
      score: i >= (scoreAt ?? Infinity) ? "1-0" : "0-0",
      covered: false,
      balls: [],
      bodies: [],
      pendingAuthorityTick: 0,
      ballAlpha: faded ? 0.5 : 1,
      evidence: {
        raw: { ...b, x: b.x + 3 },
        authority: { ...b },
        submitted: b,
      },
    };
  });
}
const launchFailures = (r) =>
  r.failures.filter((f) => f.kind.startsWith("excessive "));
for (const sport of ["cryptkick", "rift-volley"]) {
  test(`${sport}: benign ready/play and same-phase launches count once`, () => {
    for (const samePhase of [false, true]) {
      const r = inspect(sport, trace(sport, { samePhase }));
      assert.equal(r.launchOpportunities.length, 1);
      assert.equal(launchFailures(r).length, 0);
      assert.ok(r.launchOpportunities[0].samples.length > 5);
    }
  });
  test(`${sport}: deferred visible jumps fail once per opportunity`, () => {
    const f = trace(sport, { jumpAt: 14 });
    f[16].evidence.submitted.x += 100;
    const r = inspect(sport, f);
    assert.equal(r.launchOpportunities.length, 1);
    assert.equal(launchFailures(r).length, 1);
    assert.equal(launchFailures(r)[0].frame, 14);
  });
  test(`${sport}: faded fallback is separate and retains raw/drawn evidence`, () => {
    const r = inspect(sport, trace(sport, { jumpAt: 14, faded: true }));
    assert.equal(launchFailures(r).length, 0);
    assert.equal(r.launchOpportunities[0].fadedJumps, 1);
    const s = r.launchOpportunities[0].samples.find((s) => s.frame === 14);
    assert.equal(s.classification, "softened fallback");
    assert.equal(s.rawToDrawn, 3);
  });
  test(`${sport}: contact and score resets end launch window`, () => {
    for (const opts of [{ contactAt: 14 }, { scoreAt: 14 }]) {
      const r = inspect(sport, trace(sport, { jumpAt: 14, ...opts }));
      assert.equal(launchFailures(r).length, 0);
    }
  });
  test(`${sport}: jump outside window is excluded`, () => {
    assert.equal(
      launchFailures(inspect(sport, trace(sport, { jumpAt: 27 }))).length,
      0,
    );
  });
}
test("kick restart anchor survives expired protection; ordinary possession release excluded", () => {
  assert.equal(
    inspect("cryptkick", trace("cryptkick", { protection: 0 }))
      .launchOpportunities.length,
    1,
  );
  assert.equal(
    inspect("cryptkick", trace("cryptkick", { ordinary: true, protection: 30 }))
      .launchOpportunities.length,
    0,
  );
});
test("historical trace lacking evidence is labeled insufficient", () => {
  const f = trace("rift-volley");
  for (const frame of f) delete frame.evidence;
  const r = inspect("rift-volley", f);
  assert.ok(
    r.failures.some(
      (f) =>
        f.kind ===
        "insufficient historical evidence for restart/serve launch gate",
    ),
  );
});

test("focused free-kick scenario requires actual remote contact and waives unrelated pending-point coverage", () => {
  const f = trace("cryptkick");
  for (const frame of f) {
    delete frame.pendingAuthorityTick;
    const b = frame.evidence.submitted;
    b.possessionId = null;
    if (b.lastTouch) b.lastTouch = "player-2";
  }
  assert.ok(
    inspect("cryptkick", f, "kick-restart").failures.some(
      (f) =>
        f.kind ===
        "remote free kick did not exercise a late prediction correction",
    ),
  );
  for (const frame of f.slice(10)) frame.evidence.raw.x += 60;
  const r = inspect("cryptkick", f, "kick-restart");
  assert.equal(r.failures.length, 0);
  for (const frame of f)
    if (frame.evidence.submitted.lastTouch)
      frame.evidence.submitted.possessionId = "player-2";
  assert.ok(
    inspect("cryptkick", f, "kick-restart").failures.some(
      (f) =>
        f.kind === "focused fixture did not produce actual remote free kick",
    ),
  );
});

function snowballHandoffTrace({ smooth = false, blocked = false } = {}) {
  // Submitted positions and elapsed time from frames 677–678 of the saved
  // tick-620 jump. The fixture supplies the controller edge missing there.
  const id = "player-1";
  const before = { id, x: -198.92578125, y: -19.2421875, lives: 3, speed: 0 };
  const after = { id, x: -175.62890625, y: -13.75390625, lives: 3, speed: 96.377451587 };
  const f = trace("snowball-teams").map((frame, i) => ({
    ...frame, tick: 610 + i, at: i * 15.9, phase: "play", controlledId: "player-0",
    bodies: [{ ...(i < 10 ? before : after) }],
    balls: [{ id: "dodge-0", throwId: 5, mode: "hostile-flight", holder: null,
      sprite: [i, 0], x: i, y: 0, vx: 60, vy: 0 }],
    checkpoints: [],
  }));
  for (const [frame, active, revision] of [[9, true, 0], [10, false, 1]]) {
    f[frame].checkpoints.push({
      epoch: 1, participantId: "local", generation: 1, round: 1, tick: 598 + frame,
      at: f[frame].at, controllers: [{ id: "remote", playerId: id, active, revision }],
      lives: { [id]: 3 },
    });
  }
  f[10].departed = id;
  f[10].correction = { before: { tick: 619, athletes: [before] }, after: { tick: 619, athletes: [after] } };
  for (let i = 10; i < 15; i++) {
    f[i].ground = [{ id, stepClear: !blocked, stand: true, correctionClear: !blocked,
      correctionEndpointsStand: true, heldBall: "dodge-1", attachmentError: 0 }];
    f[i].unblended = { [id]: { ...after, blending: smooth && !blocked && i < 14 } };
    if (smooth && !blocked)
      for (const axis of ["x", "y"])
        f[i].bodies[0][axis] = before[axis] + (after[axis] - before[axis]) * (i - 9) / 5;
  }
  return f;
}

test("saved tick-620 body jump fails only after a confirmed living remote handoff", () => {
  const f = snowballHandoffTrace();
  const r = inspect("snowball-teams", f, "snowball-handoff");
  const jump = r.failures.find(x => x.kind === "excessive living bot handoff step");
  assert.equal(jump?.frame, 10);
  assert.ok(Math.abs(jump.step - 23.9346) < 0.001);
  assert.ok(jump.step > jump.allowance);
  assert.ok(r.handoffEdges[0].sameTick);
  assert.equal(r.handoffEdges[0].heldBall, "dodge-1");

  f[9].checkpoints[0].controllers[0].active = false;
  const noEdge = inspect("snowball-teams", f, "snowball-handoff");
  assert.equal(noEdge.handoffs.length, 0);
  assert.ok(noEdge.failures.some(x => x.kind.startsWith("focused scenario missed")));
});

test("living handoff measures held ball, cover, and exact convergence", () => {
  const f = snowballHandoffTrace({ smooth: true });
  const r = inspect("snowball-teams", f, "snowball-handoff");
  assert.deepEqual(r.failures, []);
  assert.equal(r.handoffs[0].blendedFrames, 4);
  assert.equal(r.handoffs[0].heldFrames, 5);
  assert.ok(Math.abs(r.handoffs[0].convergenceMs - 63.6) < 0.001);

  f[12].ground[0].stepClear = false;
  f[13].ground[0].attachmentError = 4;
  assert.deepEqual(inspect("snowball-teams", f, "snowball-handoff").failures.map(f => f.kind), [
    "handed-off athlete crossed ground cover",
    "held snowball detached from submitted athlete",
  ]);
});

test("covered correction keeps its fallback and does not qualify as an open handoff", () => {
  const f = snowballHandoffTrace({ blocked: true });
  const r = inspect("snowball-teams", f);
  assert.equal(r.handoffs[0].clearCorrection, false);
  assert.equal(r.handoffs[0].blendedFrames, 0);
  assert.deepEqual(r.failures, []);
  f[10].unblended["player-1"].blending = true;
  assert.ok(inspect("snowball-teams", f).failures.some(x => x.kind === "handoff blended across a blocked correction"));
});

test("the saved tick-694, tick-1071 and tick-1314 jumps must land at each athlete's bench", () => {
  // The last bench transition also changes possession in the original trace.
  for (const [tick, id, x, y, benchX] of [
    [694, "player-2", -13.62109375, 16.48046875, -202],
    [1071, "player-3", -33.19921875, -15.3828125, -224],
    [1314, "player-1", -99.59765625, -31.79296875, -180],
  ]) {
    const f = snowballHandoffTrace({ smooth: true });
    const [prev, next] = f.slice(17, 19);
    prev.tick = tick - 1;
    next.tick = tick;
    const standing = { id, x, y, lives: 1, speed: 0, z: 0 };
    const bench = { ...standing, x: benchX, y: -75, lives: 0 };
    prev.bodies = [standing, { ...standing, id: "unrelated", lives: 3 }];
    next.bodies = [{ ...bench }, { ...standing, id: "unrelated", x: x + 30, lives: 3 }];
    next.evidence.authority.athletes = [bench];
    if (tick === 1314) {
      prev.possessionId = id;
      next.possessionId = null;
    }
    const r = inspect("snowball-teams", [prev, next], "snowball-handoff");
    assert.deepEqual(r.benchTransitions.map(({ id, tick, atBench }) => ({ id, tick, atBench })), [{ id, tick, atBench: true }]);
    next.bodies[0].x++;
    assert.ok(inspect("snowball-teams", [prev, next], "snowball-handoff").failures.some(
      x => x.kind === "bench pose did not match the same-frame authority"));
  }
});

test("a blocked catch-up chord requires evidence that the proposed blend was blocked", () => {
  const f = snowballHandoffTrace({ smooth: true });
  f[14].ground[0].stepClear = false;
  assert.ok(inspect("snowball-teams", f, "snowball-handoff").failures.some(x => x.kind === "handed-off athlete crossed ground cover"));
  f[14].ground[0].attemptBlocked = true;
  const r = inspect("snowball-teams", f, "snowball-handoff");
  assert.deepEqual(r.failures, []);
  assert.equal(r.handoffs[0].convergenceMs, null);
  assert.ok(Math.abs(r.handoffs[0].guardedFallbackMs - 63.6) < 0.001);
});

test("same-tick corrections above 32 units do not qualify for exceptional blending", () => {
  const f = snowballHandoffTrace({ smooth: true });
  f[10].correction.after.athletes[0] = { ...f[10].correction.after.athletes[0], x: -160 };
  const r = inspect("snowball-teams", f);
  assert.equal(r.handoffs.length, 0);
  assert.ok(r.handoffEdges[0].rawCorrection > 32);
  assert.ok(r.failures.some(x => x.kind === "handoff blended beyond the correction cap"));
});


test("moving handoff scenario requires an exercised correction between the idle and moving caps", () => {
  const f = snowballHandoffTrace({ smooth: true });
  assert.ok(inspect("snowball-teams", f, "snowball-moving-handoff").failures.some(
    x => x.kind === "focused moving scenario missed a living clear correction above 32 units"));
  const before = f[10].correction.before.athletes[0], after = f[10].correction.after.athletes[0];
  before.speed = 96;
  after.x += 24;
  for (let i = 10; i < 15; i++) {
    const body = f[i].bodies[0];
    body.x += 24 * (i - 9) / 5;
    f[i].unblended[body.id].x = after.x;
  }
  const r = inspect("snowball-teams", f, "snowball-moving-handoff");
  assert.deepEqual(r.failures, []);
  assert.equal(r.handoffs[0].limit, 56);
  assert.ok(r.handoffs[0].rawCorrection > 32);
  assert.ok(r.handoffs[0].convergenceMs > 0);
});

test("interrupted blends do not fail convergence but cannot complete a focused coverage gate", () => {
  for (const [controls, reason] of [
    [[], "controller missing or replaced"],
    [[{ id: "remote", playerId: "different", active: false, revision: 1 }], "controller missing or replaced"],
    [[{ id: "remote", playerId: "player-1", active: false, revision: 2 }], "controller activity or revision changed"],
    [[{ id: "remote", playerId: "player-1", active: true, revision: 2 }], "controller activity or revision changed"],
  ]) {
    const f = snowballHandoffTrace({ smooth: true });
    f[12].checkpoints = [{ ...f[10].checkpoints[0], controllers: controls }];
    const r = inspect("snowball-teams", f, "snowball-handoff");
    assert.deepEqual(r.handoffs[0].interruption, { frame: 12, reason });
    assert.deepEqual(r.failures.map(f => f.kind), ["focused scenario ended before completing a qualifying handoff"]);
  }
  const f = snowballHandoffTrace({ smooth: true });
  f[12].correction = { reset: true };
  const r = inspect("snowball-teams", f, "snowball-handoff");
  assert.deepEqual(r.handoffs[0].interruption, { frame: 12, reason: "presentation reset" });
  assert.deepEqual(r.failures.map(f => f.kind), ["focused scenario ended before completing a qualifying handoff"]);

});
