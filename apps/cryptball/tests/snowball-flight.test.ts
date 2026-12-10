import { describe, expect, it } from "vitest";
import type { CommandFrame, Observation } from "../sim/contract";
import { createCryptballSession } from "../sim/session";
import { SNOW_TEAM_BALL_LIMIT } from "../sim/modes/crypt-dodge/spec";
import { snowballAttack, snowballChargeFromSpeed, snowballHeightAt, snowballLaunch, teamSnowballFlight } from "../sim/modes/snowball/flight";
import {
  SNOWBALL_DUCK_HEIGHT, SNOWBALL_GATHER_TICKS, SNOWBALL_MAX_SHOTS, SNOWBALL_STANDING_HEIGHT,
  SNOWBALL_THROW_TICKS, snowballFlightTicks,
} from "../sim/modes/snowball/spec";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { CoveredViewBuffer } from "../src/online/covered-view-buffer";
import { confirmedCombatPresentation } from "../src/online/confirmed-combat";
import { snowballPoseId } from "../src/online/poses";
import { incomingSnowballFlight } from "../src/snowball-warning";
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

describe.each(modes)("%s flight", sportId => {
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
    expect(() => resumed.restore({ ...midFlight, version: 24 })).toThrow(/Incompatible Snowball flight checkpoint/);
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

  it("uses the first body before a fence inside the muzzle offset", () => {
    const session = fixture(sportId, { "player-0": [227, 65], "player-4": [233, 65] });
    launch(session, { "player-0": 0 }, 0);
    advance(session, 3);
    expect(lives(session.observe(), "player-4")).toBe(2);
    expect(splats(session)).toHaveLength(1);
  });

  it("hits the far fence before the maximum flight runs out", () => {
    const session = fixture(sportId, { "player-0": [-233, 65] });
    launch(session, { "player-0": 0 }, 30);
    const [flight] = flights(session.observe());
    advance(session, 84);
    const impacts = splats(session);
    expect(impacts).toHaveLength(1);
    expect(impacts[0].tick - flight.launchTick).toBeLessThan(84);
    expect(impacts[0].x).toBe((sportId === "snowball" ? 240 : 237) * F);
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
