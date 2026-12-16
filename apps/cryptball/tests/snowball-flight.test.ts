import { describe, expect, it } from "vitest";
import type { CommandFrame, Observation } from "../sim/contract";
import { createCryptballSession } from "../sim/session";
import { SNOW_TEAM_BALL_LIMIT } from "../sim/modes/crypt-dodge/spec";
import { snowballAttack, snowballChargeFromSpeed, snowballHeightAt, snowballLaunch, snowballStepBoundary, snowballThreat, teamSnowballFlight } from "../sim/modes/snowball/flight";
import { snowballBodyPosture, snowballBodyTime, snowballSoleLift } from "../sim/modes/snowball/body-height";
import {
  SNOWBALL_APEX_HEIGHT, SNOWBALL_DUCK_HEIGHT, SNOWBALL_GATHER_TICKS, SNOWBALL_MAX_SHOTS, SNOWBALL_STANDING_HEIGHT,
  SNOWBALL_THROW_TICKS, SNOWBALL_DIVE_TICKS, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, snowballFlightTicks,
} from "../sim/modes/snowball/spec";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { CoveredViewBuffer } from "../src/online/covered-view-buffer";
import { confirmedCombatPresentation } from "../src/online/confirmed-combat";
import { snowballPoseId } from "../src/online/poses";
import { incomingSnowballFlight } from "../src/snowball-warning";
import { athleteAnimation } from "../src/animation";
import { FIXED as F, length, RULES } from "../sim/rules";

const modes = ["snowball", "snowball-teams"] as const;
const roster = Array.from({ length: 8 }, (_, i) => `player-${i}`);
const chargeCases = [
  [0, 210, 60], [1, 214.666667, 60], [14, 275.333333, 60], [15, 280, 60], [16, 284.666667, 61],
  [29, 345.333333, 82], [30, 350, 84],
] as const;

function fixture(sportId: typeof modes[number], positions: Record<string, [number, number]> = {}) {
  const session = createCryptballSession({ sportId, snowballActiveIds: roster, mode: "practice" });
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })));
  const checkpoint = session.capture();
  for (const [i, p] of checkpoint.state.players.entries()) {
    const [x, y] = positions[p.id] ?? [202 + (i % 2) * 16, -70 + Math.floor(i / 2) * 16];
    Object.assign(p, { x: x * F, y: y * F });
  }
  session.restore(checkpoint);
  return session;
}

function advance(session: ReturnType<typeof fixture>, ticks: number, frames: Record<string, CommandFrame> = {}) {
  for (let i = 0; i < ticks; i++) session.stepParticipants(frames);
}

function launch(session: ReturnType<typeof fixture>, headings: Record<string, number>, charge: number, low = false, hold = charge) {
  const frames = (frame: CommandFrame) => Object.fromEntries(Object.entries(headings)
    .map(([id, aim]) => [id, { ...frame, aim }]));
  session.drainEvents();
  session.stepParticipants(frames({ strikePressed: true, strikeHeld: charge > 0, strikeReleased: charge === 0, duckHeld: low }));
  if (charge > 0) {
    for (let elapsed = 1; elapsed <= hold; elapsed++) {
      if (elapsed === hold) {
        session.stepParticipants(frames({ strikeReleased: true, duckHeld: low }));
      } else {
        session.stepParticipants(frames({ strikeHeld: true }));
        expect(session.observe().players.find(p => p.id === Object.keys(headings)[0])?.chargeTicks)
          .toBe(Math.min(elapsed, 30));
      }
    }
  }
  advance(session, SNOWBALL_THROW_TICKS - 1);
  expect(session.drainEvents().filter(e => e.type === "snowball-throw" || e.type === "dodge-throw")).toHaveLength(0);
  advance(session, 1);
}

function flights(s: Observation) {
  return s.snowball?.shots.map(shot => ({
    id: snowballPoseId(shot), ownerId: shot.ownerId, launchTick: shot.spawnTick,
    duration: shot.expiresTick - shot.spawnTick, x: shot.x, z: shot.z, speed: shot.vx * RULES.hz,
  })) ?? s.dodge!.balls.filter(ball => ball.mode.state === "hostile-flight").map(({ id, mode, physical }) => ({
    id: `ball:${id}`, ownerId: mode.passerId!, launchTick: mode.releaseTick,
    duration: teamSnowballFlight(physical, s.tick - mode.releaseTick, { x: mode.lastX, y: mode.lastY }).duration,
    x: physical.x, z: physical.z, speed: physical.vx,
  }));
}

const splats = (session: ReturnType<typeof fixture>) => session.drainEvents()
  .filter(e => e.type === "snowball-splat" || e.type === "snow-splat");
const lives = (s: Observation, id: string) => s.snowball?.athletes[id].health ?? s.dodge!.athletes[id].lives;

it("recovers every charge from both stored velocity formats across all headings", () => {
  for (const stepsPerSecond of [1, RULES.hz]) for (let charge = 0; charge <= 30; charge++) {
    for (let heading = 0; heading < 256; heading++) {
      const { velocity } = snowballLaunch(heading, charge, stepsPerSecond);
      expect(snowballChargeFromSpeed(velocity.x, velocity.y, stepsPerSecond)).toBe(charge);
    }
  }
});

it("traces AI aim through low cover early and rejects descending or unreachable trajectories", () => {
  const right = { x: -169 * F, y: 39 * F };
  const left = { x: 45 * F, y: 39 * F };
  for (const teams of [false, true]) {
    expect(snowballAttack(right, { x: -77 * F, y: right.y }, 0, 0, SNOWBALL_STANDING_HEIGHT, false, teams)).toBe(true);
    expect(snowballAttack(right, { x: -77 * F, y: right.y }, 0, 0, SNOWBALL_STANDING_HEIGHT, true, teams)).toBe(false);
    expect(snowballAttack(left, { x: -177 * F, y: left.y }, 128, 0, SNOWBALL_STANDING_HEIGHT, false, teams)).toBe(false);
    expect(snowballAttack(left, { x: -177 * F, y: left.y }, 128, 20, SNOWBALL_STANDING_HEIGHT, false, teams)).toBe(true);
    const start = { x: -230 * F, y: 66 * F }, far = { x: 229 * F, y: 66 * F };
    expect(snowballAttack(start, far, 0, 15, SNOWBALL_STANDING_HEIGHT, false, teams)).toBe(false);
    expect(snowballAttack(start, far, 0, 30, SNOWBALL_STANDING_HEIGHT, false, teams)).toBe(true);
    if (teams) {
      const ally = { x: -130 * F, y: start.y };
      expect(snowballAttack(start, far, 0, 30, SNOWBALL_STANDING_HEIGHT, false, true, [start, ally])).toBe(false);
      ally.y -= 30 * F;
      expect(snowballAttack(start, far, 0, 30, SNOWBALL_STANDING_HEIGHT, false, true, [start, ally])).toBe(true);
    }
  }
});

it("sweeps through the muzzle before the first flight step around a grazing cut", () => {
  const start = { x: 238 * F, y: 80 * F - 2 };
  const muzzle = { x: start.x + 1000, y: start.y - 997 };
  const end = { x: muzzle.x + 300, y: muzzle.y - 302 };
  expect(snowballStepBoundary(start, muzzle, end, false)).toBe(Infinity);
  const stop = snowballStepBoundary(start, muzzle, end, true);
  expect(stop).toBeGreaterThan(0);
  expect(stop).toBeLessThan(65536);
});

it.each([undefined, "slide"] as const)("lowers %s only on the established travel ticks", snowMove => {
  const duration = snowMove ? 24 : SNOWBALL_DIVE_TICKS;
  const lowered = (tick: number) => snowballBodyPosture({ snowMove, slideTicks: duration - tick + 1 }).lowered;
  expect(lowered(3)).toBe(false);
  expect(lowered(4)).toBe(true);
  expect(lowered(duration - 3)).toBe(true);
  expect(lowered(duration - 2)).toBe(false);
  expect(lowered(duration + 1)).toBe(false);
  expect(snowballBodyPosture({ slideTicks: 12, traverse: { id: "yard-shed", startY: 0 } }).lowered).toBe(false);
});

it("requires simultaneous horizontal and vertical overlap, including at the last time bucket", () => {
  const shot = { x: 0, y: 0, radius: SNOW_SHOT_RADIUS };
  const body = { x: 0, y: 0, radius: SNOW_BODY_RADIUS };
  const crouch = snowballBodyPosture({ ducking: true });
  const contact = (dx: number, before: number, after: number, muzzle = 0) =>
    snowballBodyTime(0, shot, { x: dx, y: 0 }, body, SNOWBALL_APEX_HEIGHT, before, after, muzzle, crouch, 0, 1);
  expect(contact(10 * F, 23 * F, 22 * F)).toBe(65536);
  expect(contact(10 * F + 1, 23 * F, 22 * F)).toBeNull();
  expect(contact(10 * F, 22 * F, 23 * F)).toBe(0);
  expect(contact(10 * F, 22 * F + 1, 22 * F + 1)).toBeNull();
  expect(contact(10 * F, 23 * F, 21 * F, .5)).toBe(49152);
  const hop = { snowMove: "hop", slideTicks: 12 } as const;
  expect(snowballSoleLift(hop)).toBe(16 * F);
  expect(snowballBodyTime(0, shot, { x: 1, y: 0 }, body, SNOWBALL_DUCK_HEIGHT,
    13 * F, 13 * F, 0, snowballBodyPosture(hop), 0, 1)).toBe(0);
});

it("forecasts a descending threat, standing counters, and a low miss under a hop", () => {
  const shot = { x: -110 * F, y: 69 * F, vx: 3.5 * F, vy: 0, age: 36, duration: 60, z: SNOWBALL_APEX_HEIGHT };
  const body = { x: -106 * F, y: shot.y, ducking: true };
  const descending = snowballThreat(shot, body, 1);
  expect(descending?.ticks).toBeGreaterThan(0);
  expect(descending?.ticks).toBeLessThan(1);
  expect(snowballThreat({ ...shot, z: SNOWBALL_STANDING_HEIGHT }, body, 1)?.ticks).toBe(0);
  const low = { ...shot, age: 15, duration: 30, z: SNOWBALL_DUCK_HEIGHT };
  const hop = { ...body, ducking: false, snowMove: "hop", slideTicks: 12 } as const;
  expect(snowballThreat(low, hop, 4)).toBeNull();
  expect(snowballThreat(low, body, 4)?.ticks).toBe(0);
});

it.each(["player-4", "player-5"])("gives low shelter priority over a simultaneous exposed body with %s sheltered", duckId => {
  // Both bodies enter the horizontal sweep together. They are two radii
  // apart, on opposite sides of the centre line through the wooden hurdle.
  const session = fixture("snowball", {
    "player-0": [115, -37], "player-4": [176, -45], "player-5": [176, -29],
  });
  const state = session.capture();
  const snow = state.state.snowball!;
  snow.tieOrder = [...snow.tieOrder.filter(id => id !== duckId), duckId];
  session.restore(state);
  const duck = { [duckId]: { duckHeld: true } };
  session.stepParticipants({ ...duck, "player-0": { jump: true, aim: 0, strikePressed: true, strikeReleased: true } });
  advance(session, SNOWBALL_THROW_TICKS + 18, duck);
  expect(splats(session)).toEqual([expect.objectContaining({ coverId: "yard-crib" })]);
  for (const id of ["player-4", "player-5"]) expect(lives(session.observe(), id)).toBe(3);
});

describe.each(modes)("%s flight", sportId => {
  it.each([-10.5, -9.5, 9.5, 10.5])("keeps a standing shot at a signed offset of %s consistent on replay", offset => {
    // Clear lane, level aim. Only the simulation's 7 + 3 radii count.
    const session = fixture(sportId, { "player-0": [-65, 68], "player-4": [-3, 68 + offset] });
    const start = session.capture();
    const play = () => {
      launch(session, { "player-0": 0 }, 0);
      advance(session, 20);
      return lives(session.observe(), "player-4");
    };
    const result = play();
    expect(result).toBe(Math.abs(offset) < 10 ? 2 : 3);
    session.restore(start);
    expect(play()).toBe(result);
  });

  it("keeps peak hop lift at 16 in the regular and reduced-motion previews", () => {
    const session = fixture(sportId);
    session.stepParticipants({ "player-0": { jump: true } });
    advance(session, 11);
    const state = session.observe();
    const player = state.players.find(p => p.id === "player-0")!;
    expect(athleteAnimation(player, state).lift).toBe(16);
    expect(athleteAnimation(player, state, undefined, true).lift).toBe(16);
  });

  it("resolves a crouched high-flight shelter contact before the open-height miss", () => {
    const session = fixture(sportId, { "player-0": [115, -37], "player-4": [176, -37] });
    const duck = { "player-4": { duckHeld: true } };
    session.stepParticipants({ ...duck, "player-0": { jump: true, aim: 0, strikePressed: true, strikeReleased: true } });
    advance(session, SNOWBALL_THROW_TICKS + 18, duck);
    expect(splats(session)).toEqual([expect.objectContaining({ coverId: "yard-crib", z: SNOWBALL_DUCK_HEIGHT })]);
    expect(lives(session.observe(), "player-4")).toBe(3);
  });

  it("lets a one-tick duck evade a high shot only for that tick of overlap", () => {
    const session = fixture(sportId, { "player-0": [-187, 66], "player-4": [-125, 66] });
    session.stepParticipants({ "player-0": { jump: true, aim: 0, strikePressed: true, strikeReleased: true } });
    let before = session.capture();
    for (let tick = 0; tick < 30 && lives(session.observe(), "player-4") === 3; tick++) {
      before = session.capture();
      session.stepParticipants({});
    }
    expect(lives(session.observe(), "player-4")).toBe(2);
    session.restore(before);
    session.stepParticipants({ "player-4": { duckHeld: true } });
    expect(lives(session.observe(), "player-4")).toBe(3);
    session.stepParticipants({});
    expect(lives(session.observe(), "player-4")).toBe(2);
  });

  it("preserves a fully earned standing charge while ducking before release", () => {
    const session = fixture(sportId, { "player-0": [-187, 66] });
    session.stepParticipants({ "player-0": { strikePressed: true, strikeHeld: true, aim: 0 } });
    advance(session, 30, { "player-0": { strikeHeld: true, aim: 0 } });
    advance(session, 6, { "player-0": { strikeHeld: true, duckHeld: true, aim: 0 } });
    session.stepParticipants({ "player-0": { strikeReleased: true, duckHeld: true, aim: 0 } });
    advance(session, SNOWBALL_THROW_TICKS);
    const [flight] = flights(session.observe());
    expect(flight.z).toBe(SNOWBALL_DUCK_HEIGHT);
    expect(Math.abs(flight.speed / F - 350)).toBeLessThan(.13);
  });

  it("pauses charge on every held duck tick and resumes on release of Duck", () => {
    const session = fixture(sportId);
    const id = "player-0";
    const charge = () => session.observe().players.find(p => p.id === id)!.chargeTicks;
    session.stepParticipants({ [id]: { strikePressed: true, strikeHeld: true } });
    for (let i = 1; i <= 6; i++) {
      session.stepParticipants({ [id]: { strikeHeld: true, duckHeld: i % 2 === 1 } });
      expect(charge()).toBe(Math.floor(i / 2));
    }
  });
  it.each(chargeCases)("commits charge %i and restores the launch facts", (charge, speed, duration) => {
    const session = fixture(sportId, { "player-0": [-225, 65] });
    launch(session, { "player-0": 0 }, charge, false, charge === 30 ? 45 : charge);
    const [flight] = flights(session.observe());
    expect(flight).toMatchObject({ ownerId: "player-0", z: SNOWBALL_STANDING_HEIGHT, duration });
    expect(Math.abs(flight.speed / F - speed)).toBeLessThan(0.13);
    expect(Math.abs(flight.speed * duration / RULES.hz / F - speed * duration / RULES.hz)).toBeLessThan(0.18);
    advance(session, 17);
    const midFlight = session.capture();
    const resumed = createCryptballSession({ sportId, snowballActiveIds: roster, mode: "practice" });
    resumed.restore(JSON.parse(JSON.stringify(midFlight)));
    expect(resumed.capture()).toEqual(midFlight);
    expect(() => resumed.restore({ ...midFlight, version: 24 })).toThrow("Incompatible Snowball clearing checkpoint");
    session.drainEvents();
    resumed.drainEvents();
    advance(session, duration);
    advance(resumed, duration);
    expect(resumed.capture()).toEqual(session.capture());
    expect(resumed.drainEvents()).toEqual(session.drainEvents());
  });

  it.each([
    { name: "quick standing", x: -220, charge: 0, low: false, range: 210, duration: 60 },
    { name: "half standing", x: -220, charge: 15, low: false, range: 280, duration: 60 },
    { name: "quick crouch", x: -220, charge: 0, low: true, range: 105, duration: 30 },
    { name: "half crouch", x: -220, charge: 15, low: true, range: 140, duration: 30 },
    { name: "full crouch", x: -220, charge: 30, low: true, range: 175, duration: 30 },
  ])("lands a $name miss at snow level and its nominal range", ({ x, charge, low, range, duration }) => {
    const session = fixture(sportId, { "player-0": [x, 65] });
    launch(session, { "player-0": 0 }, charge, low);
    const [flight] = flights(session.observe());
    expect(flight).toMatchObject({ z: low ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT, duration });
    advance(session, duration - 1);
    expect(flights(session.observe())).toHaveLength(1);
    advance(session, 1);
    const [impact] = splats(session);
    expect(impact).toMatchObject({ tick: flight.launchTick + duration, y: 65 * F, z: 0 });
    expect(Math.abs(Number(impact.x) / F - x - 11 - range)).toBeLessThan(.18);
    expect(flights(session.observe())).toHaveLength(0);
  });

  it.each([
    { name: "standing lift clears low cover", start: [-169, 39], target: [-77, 39], heading: 0, low: false, hit: true },
    { name: "low release hits low cover", start: [-169, 39], target: [-77, 39], heading: 0, low: true, coverId: "yard-mound" },
    { name: "descent enters low cover from above", start: [45, 39], target: [-177, 39], heading: 128, low: false, coverId: "yard-mound", descent: true },
    { name: "high cover stops a rising shot", start: [-171, -24], target: [-119, -24], heading: 0, low: false, coverId: "yard-spruce" },
    { name: "high cover stops a descending shot", start: [-81, 31], target: [112, 31], heading: 0, low: false, coverId: "yard-birch", descent: true },
  ])("$name", ({ start, target, heading, low, hit, coverId, descent }) => {
    const session = fixture(sportId, { "player-0": start as [number, number], "player-4": target as [number, number] });
    launch(session, { "player-0": heading }, 0, low);
    advance(session, 59);
    expect(lives(session.observe(), "player-4")).toBe(hit ? 2 : 3);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    expect(impacts[0].coverId).toBe(coverId);
    if (descent && coverId === "yard-mound") {
      expect(impacts[0].z).toBe(16 * F);
      expect(impacts[0].x).toBeLessThan(-99 * F);
      expect(impacts[0].x).toBeGreaterThan(-130 * F);
    } else if (descent) {
      expect(impacts[0].z).toBeLessThan(16 * F);
    }
  });

  it("lets an open crouching bystander intercept near the apex", () => {
    const session = fixture(sportId, {
      "player-0": [-187, 66], "player-4": [-105, 66], "player-5": [-70, 66],
    });
    launch(session, { "player-0": 0 }, 0);
    advance(session, 45, { "player-4": { duckHeld: true } });
    const s = session.observe();
    expect(lives(s, "player-4")).toBe(2);
    expect(lives(s, "player-5")).toBe(3);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    expect(impacts[0].z).toBeGreaterThan(21 * F);
  });

  it("uses the first body before a bank inside the muzzle offset", () => {
    const x = sportId === "snowball" ? 245 : 242;
    const session = fixture(sportId, { "player-0": [x, 43], "player-4": [245, 57] });
    launch(session, { "player-0": 32 }, 0);
    expect(flights(session.observe())).toHaveLength(1);
    session.restore(session.capture());
    advance(session, 3);
    expect(lives(session.observe(), "player-4")).toBe(2);
    expect(splats(session)).toHaveLength(1);
  });

  it("crosses the diagonal on the first tick after an in-bounds release", () => {
    const y = sportId === "snowball" ? 71 : 67;
    const session = fixture(sportId, { "player-0": [230, y] });
    launch(session, { "player-0": 32 }, 0);
    expect(flights(session.observe())).toHaveLength(1);
    session.restore(session.capture());
    advance(session, 1);
    expect(flights(session.observe())).toHaveLength(0);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    const sum = Number(impacts[0].x) + Number(impacts[0].y);
    const limit = sportId === "snowball" ? 81408 : 80321;
    expect(sum).toBeLessThanOrEqual(limit);
    expect(sum).toBeGreaterThanOrEqual(limit - 1);
    session.restore(session.capture());
  });

  it("ends an outward muzzle sweep at the diagonal without creating a flight", () => {
    const session = fixture(sportId, { "player-0": [233, 75] });
    launch(session, { "player-0": 32 }, 0);
    expect(flights(session.observe())).toHaveLength(0);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    const [impact] = impacts;
    expect(Number(impact.x) + Number(impact.y)).toBe(sportId === "snowball" ? 81408 : 80320);
    expect(impact.coverId).toBeUndefined();
    expect(impact.z).toBe(SNOWBALL_STANDING_HEIGHT);
    session.restore(session.capture());
  });

  it("rejects an in-flight ball and its launch origin beyond the diagonal", () => {
    const session = fixture(sportId, { "player-0": [-233, 70] });
    launch(session, { "player-0": 0 }, 0);
    const saved = session.capture();
    const invalid = JSON.parse(JSON.stringify(saved)) as typeof saved;
    if (invalid.state.snowball) {
      const [shot] = invalid.state.snowball.shots;
      Object.assign(shot, { x: 81409 - 80 * F, y: 80 * F });
    } else {
      const shot = invalid.state.dodge!.balls.find(({ mode }) => mode.state === "hostile-flight")!;
      Object.assign(shot.physical, { x: 80322 - 80 * F, y: 80 * F });
      Object.assign(invalid.state.ball, shot.physical);
    }
    expect(() => session.restore(invalid)).toThrow(/Invalid Snowball/);
    expect(session.capture()).toEqual(saved);
    const invalidOrigin = JSON.parse(JSON.stringify(saved)) as typeof saved;
    if (invalidOrigin.state.snowball) {
      Object.assign(invalidOrigin.state.snowball.shots[0],
        { launchX: -(78874 - 76 * F), launchY: 76 * F, x: -(78874 - 76 * F) + 11 * F, y: 76 * F });
    } else {
      const shot = invalidOrigin.state.dodge!.balls.find(({ mode }) => mode.state === "hostile-flight")!;
      Object.assign(shot.mode, { lastX: -(78874 - 76 * F), lastY: 76 * F });
      Object.assign(shot.physical, { x: shot.mode.lastX + 11 * F, y: shot.mode.lastY });
      Object.assign(invalidOrigin.state.dodge!.ball, shot.mode);
      Object.assign(invalidOrigin.state.ball, shot.physical);
    }
    expect(() => session.restore(invalidOrigin)).toThrow(/Invalid Snowball/);
    expect(session.capture()).toEqual(saved);
  });

  it.each([55, 70])("hits the far bank at depth %i before the maximum flight runs out", y => {
    const session = fixture(sportId, { "player-0": [-233, y] });
    launch(session, { "player-0": 0 }, 30);
    const [flight] = flights(session.observe());
    advance(session, 84);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    expect(impacts[0].tick - flight.launchTick).toBeLessThan(84);
    const limit = sportId === "snowball" ? 81408 : 80321;
    expect(impacts[0].x).toBe(Math.min((sportId === "snowball" ? 252 : 249) * F, limit - y * F));
    expect(impacts[0].y).toBe(y * F);
    expect(impacts[0].z).toBeGreaterThan(0);
  });

  it("uses interpolated flight age while keeping the release posture immutable", () => {
    const session = fixture(sportId, { "player-0": [-222, 65] });
    launch(session, { "player-0": 0 }, 30);
    advance(session, 45);
    const before = session.observe(), [flight] = flights(before);
    advance(session, 1);
    const after = session.observe();
    const interpolation = new FrameInterpolation();
    interpolation.capture(before);
    const between = interpolation.draw(after, 5, 0.5);
    expect(between.snowballAges?.[flight.id]).toBe(45.5);
    expect(flights(between)[0].z).toBe(SNOWBALL_STANDING_HEIGHT);
    expect(snowballHeightAt(flight.z, flight.duration, 41.5)).toBeGreaterThan(
      snowballHeightAt(flight.z, flight.duration, between.snowballAges![flight.id]),
    );
    const covered = new CoveredViewBuffer();
    covered.ingest(before, 0, "match");
    covered.ingest(after, 1000 / 60, "match");
    const sample = covered.draw(100 + 1000 / 120)!;
    expect(sample.state.snowballAges?.[flight.id]).toBeCloseTo(45.5);
    expect(flights(sample.state)[0].z).toBe(SNOWBALL_STANDING_HEIGHT);
    if (sportId === "snowball-teams") {
      const predicted = structuredClone(after);
      predicted.dodge!.balls = predicted.dodge!.balls.filter(b => b.mode.state !== "hostile-flight");
      const fallback = confirmedCombatPresentation(predicted, before);
      expect(fallback.snowballAges?.[flight.id]).toBe(45);
      expect(flights(fallback)[0].x).toBe(flight.x);
      const wrongCharge = structuredClone(after);
      const speculative = wrongCharge.dodge!.balls.find(b => b.mode.state === "hostile-flight")!;
      speculative.physical.vx = 280 * F;
      const corrected = confirmedCombatPresentation(wrongCharge, before);
      expect(corrected.snowballAges?.[flight.id]).toBe(45);
      expect(flights(corrected)[0]).toEqual(flight);
    }
  });

  it("sustains three concurrent throws from each of eight owners and recycles the spent slots", () => {
    const lanes = [-75, -63, 62, 74];
    const positions = Object.fromEntries(roster.map((id, i): [string, [number, number]] =>
      [id, [i < 4 ? -233 : 233, lanes[i % 4]]]));
    const directions = Object.fromEntries(roster.map((id, i) => [id, i < 4 ? 0 : 128]));
    const packs = Object.fromEntries(roster.map(id => [id, { pack: true }]));
    const session = fixture(sportId, positions);
    launch(session, directions, 30);
    for (let volley = 0; volley < 2; volley++) {
      advance(session, 1, packs);
      advance(session, SNOWBALL_GATHER_TICKS);
      launch(session, directions, 0);
    }
    const state = session.observe(), checkpoints = session.capture();
    expect(flights(state)).toHaveLength(sportId === "snowball" ? SNOWBALL_MAX_SHOTS : SNOW_TEAM_BALL_LIMIT);
    for (const id of roster) expect(flights(state).filter(f => f.ownerId === id)).toHaveLength(3);
    session.restore(checkpoints);
    advance(session, 84);
    expect(flights(session.observe())).toHaveLength(0);
    advance(session, 1, packs);
    advance(session, SNOWBALL_GATHER_TICKS);
    launch(session, directions, 0);
    expect(flights(session.observe())).toHaveLength(8);
  });
});

it("uses a teammate as a harmless interceptor in Teams", () => {
  const session = fixture("snowball-teams", {
    "player-0": [-183, 66], "player-1": [-103, 66], "player-4": [-73, 66],
  });
  launch(session, { "player-0": 0 }, 0);
  advance(session, 45);
  expect(lives(session.observe(), "player-1")).toBe(3);
  expect(lives(session.observe(), "player-4")).toBe(3);
  expect(splats(session)).toEqual([expect.objectContaining({ contact: "body" })]);
});

it("suppresses Teams offscreen warnings when a late standing shot descends into the mound", () => {
  const player = { id: "player-4", x: -174 * F, y: 39 * F };
  const origin = { x: 45 * F, y: player.y };
  const shot = (charge: number, age: number) => {
    const { velocity } = snowballLaunch(128, charge, 1);
    const ball = {
      x: 34 * F + Math.trunc(velocity.x * age / 60), y: player.y, vx: velocity.x, vy: 0, rx: 0, ry: 0,
      z: SNOWBALL_STANDING_HEIGHT,
    };
    return { ...teamSnowballFlight(ball, age, origin), ownerId: "player-0" };
  };
  const camera = { x: 0, y: 0, width: 165, height: 400 };
  expect(incomingSnowballFlight([shot(0, 24)], player, 24, "snowball-teams", camera, [])).toBeUndefined();
  expect(incomingSnowballFlight([shot(20, 22)], player, 22, "snowball-teams", camera, [])).toBeDefined();
});

it("uses the authored apex and ground height for both stances", () => {
  const stand = snowballFlightTicks(SNOWBALL_STANDING_HEIGHT, 30);
  const low = snowballFlightTicks(SNOWBALL_DUCK_HEIGHT, 30);
  expect(snowballHeightAt(SNOWBALL_STANDING_HEIGHT, stand, 24) / F).toBeCloseTo(21.43);
  expect(snowballHeightAt(SNOWBALL_DUCK_HEIGHT, low, 6) / F).toBeLessThan(11);
  expect(snowballHeightAt(SNOWBALL_STANDING_HEIGHT, stand, stand)).toBe(0);
  expect(snowballHeightAt(SNOWBALL_DUCK_HEIGHT, low, low)).toBe(0);
  const { velocity } = snowballLaunch(0, 30, 1);
  expect(length(velocity.x, velocity.y) / F * stand / RULES.hz).toBe(490);
});
