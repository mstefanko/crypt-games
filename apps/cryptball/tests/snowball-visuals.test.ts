import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import { FIXED, headingVector } from "../sim/rules";
import { projectCourt } from "../src/projection";
import { snowballPointerHeading } from "../src/snowball-input";
import { footprintAim, snowballComboGuide, winterContacts, WinterFakes, WinterReleases } from "../src/snowball-visuals";
import { snowballFakePose } from "../src/animation";
import { TICK_MS } from "../protocol";
import { SNOWBALL_APEX_HEIGHT, SNOWBALL_COMBO_CAP, SNOWBALL_FAKE_RESET_TICKS, SNOWBALL_JUMP_HEIGHT, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { cryptballViewport, followCryptballOrigin } from "../src/viewport";

for (const mode of ["snowball", "snowball-teams"] as const) describe(mode, () => {
  it("starts the moving guide at the eventual launch position and points against travel", () => {
    const sim = createCryptballSession({ sportId: mode, mode: "practice" });
    const id = sim.observe().controlledId;
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (sim.getPhase() === "ready") sim.stepParticipants();
    const saved = sim.capture();
    const p = saved.state.players.find(p => p.id === id)!;
    Object.assign(p, { x: -183 * FIXED, y: -66 * FIXED });
    sim.restore(saved);
    const step = (command = {}) => sim.stepParticipants({ [id]: command });
    step({ skid: true, moveX: 1, aim: 128 });
    const current = sim.observe().players.find(p => p.id === id)!;
    const guide = snowballComboGuide(current, mode === "snowball-teams")!;
    expect(guide.start.x).toBeGreaterThan(current.x);
    expect(guide.points.at(-1)!.x).toBeLessThan(guide.start.x);
    expect(guide.blocked).toBe(false);
    step({ strikePressed: true, strikeReleased: true });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step();
    const launch = sim.drainEvents().find(e => e.playerId === id && ["snowball-throw", "dodge-throw"].includes(e.type))!;
    expect(guide.start).toEqual({ x: launch.launchX ?? launch.x, y: launch.launchY ?? launch.y });
    const view = sim.observe();
    const releases = new WinterReleases();
    expect(releases.sample(view, []).get(id)).toMatchObject({ tick: launch.tick, z: launch.z, heading: 128 });
    view.tick++;
    expect(releases.sample(view, [launch]).get(id)).toMatchObject({ presentationTick: view.tick - 1 });
  });

  it("clips the guide to static cover and the clearing while showing the cap and jump window", () => {
    const p = createCryptballSession({ sportId: mode }).observe().players[0];
    const teams = mode === "snowball-teams";
    Object.assign(p, { x: -168 * FIXED, y: 39 * FIXED, snowMove: "slide", slideTicks: 20,
      slideHeading: 0, heading: 0, charging: true, chargeTicks: 30, rx: 0, ry: 0 });
    const low = snowballComboGuide(p, teams)!;
    expect(low).toMatchObject({ charge: SNOWBALL_COMBO_CAP, blocked: true, apex: false });
    expect(low.start.x).toBeGreaterThan(p.x);
    expect(low.start.x).toBeLessThan(-158 * FIXED);
    expect(low.points.at(-1)!.x).toBeLessThan(-150 * FIXED);
    Object.assign(p, { x: -159 * FIXED, snowMove: "hop", slideTicks: 21 });
    const apex = snowballComboGuide(p, teams)!;
    expect(apex).toMatchObject({ apex: true, blocked: false });
    expect(apex.points[0].z).toBe(SNOWBALL_APEX_HEIGHT);
    for (const [remaining, isApex] of [[22, false], [21, true], [16, true], [15, false]] as const) {
      const sample = snowballComboGuide({ ...p, slideTicks: remaining }, teams)!;
      expect(sample.apex).toBe(isApex);
      expect(sample.points[0].z).toBe(isApex ? SNOWBALL_APEX_HEIGHT : SNOWBALL_JUMP_HEIGHT);
    }
    Object.assign(p, { x: 235 * FIXED, y: 70 * FIXED, snowMove: "jump", slideTicks: 7 });
    const bank = snowballComboGuide(p, teams)!;
    expect(bank.start.x + bank.start.y).toBe(78873);
    expect(bank.start.y).toBeLessThan(p.y);
    expect(bank.blocked).toBe(true);
    const impact = bank.points.at(-1)!;
    expect(impact.x + impact.y).toBe(teams ? 80321 : 81408);
    expect(impact.y).toBe(bank.start.y);
    expect(bank.window).toBeCloseTo(1 / 17);
    expect(snowballComboGuide({ ...p, slideTicks: 23 }, teams)?.window).toBe(1);
    expect(snowballComboGuide({ ...p, snowMove: undefined, slideTicks: 17 }, teams)?.window).toBe(1);
    expect(snowballComboGuide({ ...p, slideTicks: 6 }, teams)).toBeUndefined();
  });

  it("forecasts the launch position and bank impact during a tangent slide", () => {
    const sim = createCryptballSession({ sportId: mode, mode: "practice" });
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    const saved = sim.capture();
    const player = saved.state.players[0];
    Object.assign(player, { x: 78873 - 82 * FIXED, y: 82 * FIXED });
    sim.restore(saved);
    const step = (command = {}) => sim.stepParticipants({ [player.id]: command });
    step({ skid: true, moveX: 1, aim: 0 });
    const current = sim.observe().players[0];
    const teams = mode === "snowball-teams";
    const guide = snowballComboGuide(current, teams)!;
    expect(guide.start.x + guide.start.y).toBe(78873);
    expect(guide.start.x).toBeGreaterThan(current.x);
    step({ strikePressed: true, strikeReleased: true });
    for (let i = 0; i < SNOWBALL_THROW_TICKS + 8; i++) step();
    const events = sim.drainEvents();
    const launch = events.find(e => e.type === (teams ? "dodge-throw" : "snowball-throw"))!;
    expect(guide.start).toEqual({ x: launch.launchX ?? launch.x, y: launch.launchY ?? launch.y });
    const impact = events.find(e => e.type === (teams ? "snow-splat" : "snowball-splat"))!;
    expect(guide.points.at(-1)).toEqual({ x: impact.x, y: impact.y, z: impact.z });
    expect(winterContacts([impact]).get(impact)).toBe("powder");
  });

  it("aims through the same footprint from the torso and boots in both cameras", () => {
    const player = { x: -65 * FIXED, y: 12 * FIXED };
    for (const follow of [true, false]) {
      const view = cryptballViewport(390, 844, mode, follow);
      const camera = follow ? followCryptballOrigin(view, projectCourt(-65, 12, mode)) : view.overview;
      for (const range of [40, 80, 160]) {
        const body = { ...projectCourt(-65 + range, -18, mode), height: 35, eligible: true };
        for (const rise of [0, 17]) {
          const heading = snowballPointerHeading({
            x: (body.x - camera.x) * view.scale, y: (body.y - rise - camera.y) * view.scale,
          }, player, mode, point => ({
            x: point.x / view.scale + camera.x, y: point.y / view.scale + camera.y,
          }), point => footprintAim(point, [body]));
          const vector = headingVector(heading);
          expect(Math.abs(range * vector.y + 30 * vector.x) / 65536).toBeLessThan(3);
        }
      }
    }
  });
});

it("preserves lateral offset and leaves ambiguous, hidden and leading clicks alone", () => {
  const body = { x: 40, y: 42, height: 37, eligible: true };
  const click = { x: 44, y: 20 };
  expect(footprintAim(click, [body])).toEqual({ x: 44, y: 42 });
  expect(footprintAim(click, [body, { ...body, x: 47 }])).toBe(click);
  expect(footprintAim(click, [{ ...body, eligible: false }])).toBe(click);
  const lead = { x: 53, y: 21 };
  expect(footprintAim(lead, [body])).toBe(lead);
  expect(footprintAim(click, [{ ...body, y: 27, groundY: body.y }])).toEqual({ x: 44, y: 42 });
});

it("pairs one confirmed strike with the right splash even when two shots arrive together", () => {
  const splat = { type: "snowball-splat", tick: 100, x: 10, y: 0, z: 4096, ownerId: "p" };
  const second = { ...splat, x: 15 * FIXED };
  const wood = { ...splat, coverId: "yard-crib" };
  const hit = { ...splat, type: "snowball-hit", playerId: "b", health: 0 };
  expect([...winterContacts([second, wood, splat, hit]).values()]).toEqual(["deflection", "wood", "out"]);
  const team = { ...splat, type: "snow-splat", contact: "body", playerId: "a", throwId: 22, ballId: "ball" };
  const ding = { ...team, type: "dodge-ding", lives: 1 };
  expect([...winterContacts([{ ...team, throwId: 21 }, team, ding]).values()]).toEqual(["deflection", "hit"]);
});

it("starts release once on visible flight and honors a new point-blank throw without a flight", () => {
  const scene = createCryptballSession({ sportId: "snowball" }).observe();
  const releases = new WinterReleases();
  const playerId = scene.controlledId;
  scene.tick = 41;
  scene.snowball!.shots.push({ ownerId: playerId, sequence: 1, spawnTick: 40, expiresTick: 100,
    x: 0, y: 0, z: 4608, vx: 906, vy: 0 });
  expect(releases.sample(scene, []).get(playerId)).toMatchObject({ presentationTick: 41, heading: 0 });
  scene.tick = 49;
  const receipt = { type: "snowball-throw", playerId, tick: 40, sequence: 1, heading: 1 };
  expect(releases.sample(scene, [receipt]).get(playerId)).toMatchObject({ presentationTick: 41, heading: 1 });
  scene.tick = 90;
  expect(releases.sample(scene, [{ ...receipt, tick: 90, sequence: 2 }]).get(playerId)?.presentationTick).toBe(90);
  releases.clear();
  expect(releases.sample(scene, []).size).toBe(0);
});

function fakeScene() {
  const scene = createCryptballSession({ sportId: "snowball", mode: "match" }).observe();
  scene.phase = "play";
  scene.tick = 70;
  const players = scene.players.slice(0, 2);
  const events = players.map((p, i) => {
    p.actionReady = 45 + SNOWBALL_FAKE_RESET_TICKS;
    return { type: "snowball-fake", playerId: p.id, tick: 45, heading: i * 128,
      fakeViewKey: "court", fakeExpiresAt: 130 };
  });
  return { scene: { ...scene, snowballFakeView: { key: "court" } }, players, events };
}

it("starts independent fakes on the first visible frame even when prediction already leads by 25 ticks", () => {
  const { scene, players: [a, b], events } = fakeScene();
  const fakes = new WinterFakes();
  fakes.ingest(scene, events, 100);
  expect(fakes.sample(scene, a, 100, true)).toMatchObject({ age: 0, heading: 0 });
  expect(fakes.sample(scene, b, 100, false)).toBeUndefined();
  fakes.ingest(scene, events, 117); // A duplicate packet does not rewind A.
  expect(fakes.sample(scene, a, 117, true)?.age).toBeCloseTo(1.02);
  expect(fakes.sample(scene, b, 117, true)).toMatchObject({ age: 0, heading: 128 });
  expect(fakes.sample(scene, a, 251, true)).toBeUndefined();
  expect(fakes.sample(scene, b, 251, true)?.age).toBeCloseTo(8.04);
});

it("waits for the delayed scene, drops old presentation events and stops on a newer hit or charge", () => {
  const { scene, players: [a, b], events } = fakeScene();
  const fakes = new WinterFakes();
  scene.tick = 44;
  fakes.ingest(scene, events, 100);
  expect(fakes.sample(scene, a, 100, true)).toBeUndefined();
  expect(fakes.sample(scene, b, 100, true)).toBeUndefined();
  scene.tick = 45;
  expect(fakes.sample(scene, a, 112, true)?.age).toBe(0);
  expect(fakes.sample(scene, b, 112, true)?.age).toBe(0);
  fakes.ingest(scene, [{ type: "snowball-hit", playerId: a.id, tick: 46 }], 116);
  b.charging = true;
  expect(fakes.sample(scene, a, 116, true)).toBeUndefined();
  expect(fakes.sample(scene, b, 116, true)).toBeUndefined();
  b.charging = false;
  fakes.ingest(scene, events, 131);
  expect(fakes.sample(scene, b, 131, true)).toBeUndefined();
  scene.snowballFakeView.key = "resynced";
  fakes.ingest(scene, events, 120);
  expect(fakes.sample(scene, a, 120, true)).toBeUndefined();
});

it("uses the standing release silhouette, retracts the ball and holds a readable reduced-motion pose", () => {
  for (const [age, clip] of [[0, "throw-release"], [3, "throw-windup"], [6, "carry"]] as const) {
    expect(snowballFakePose(age, 45, false).clip).toBe(clip);
    expect(snowballFakePose(age, 45, true)).toMatchObject({ clip: "throw-release", phase: 0 });
  }
  const { scene, players: [a], events: [e] } = fakeScene();
  const fakes = new WinterFakes();
  fakes.ingest(scene, [e], 0);
  fakes.sample(scene, a, 0, true);
  scene.snowball!.athletes[a.id].phase = "empty";
  expect(fakes.sample(scene, a, TICK_MS, true)).toBeUndefined();
});
