import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILD } from "../build-identity";
import type { CommandFrame, Observation } from "../sim/contract";
import { coverTime, snowballCanStandInMap, type Point } from "../sim/modes/snowball/geometry";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { SNOWBALL_STANDING_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const lodge = getSnowballMap("lantern-lodge");
const south = lodge.openings.find(door => door.id === "lodge/south-door")!;
const jambClearance = 13 * F; // Six units of jamb and seven of body radius.
const west = lodge.openings.find(door => door.id === "lodge/west-door")!;
type Door = typeof south;
const depth = (door: Door, p: Point) =>
  (p.x - door.center.x) * door.outward.x + (p.y - door.center.y) * door.outward.y;
const lateral = (door: Door, p: Point) =>
  (p.x - door.center.x) * door.outward.y - (p.y - door.center.y) * door.outward.x;
const seed = 7;
const sports = ["snowball", "snowball-teams"] as const;
type Sport = typeof sports[number];
type Session = ReturnType<typeof createCryptballSession>;
type Commands = Record<string, CommandFrame>;

const point = (x: number, y: number): Point => ({ x: x * F, y: y * F });
const delta = (from: Point, to: Point): Point => ({ x: to.x - from.x, y: to.y - from.y });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const world = ({ x, y }: Point) => [x / F, y / F] as const;
const occludedByCover = (from: Point, to: Point) =>
  coverTime(from, delta(from, to), SNOWBALL_STANDING_HEIGHT, SNOW_SHOT_RADIUS, lodge) !== Infinity;
const athlete = (state: Observation, id: string) => state.players.find(p => p.id === id)!;

function note(value: object) {
  const path = process.env.SNOWBALL_CONGESTION_EVIDENCE;
  if (path) appendFileSync(path, JSON.stringify({ build: BUILD, seed, ...value }) + "\n");
}

function moveToward(from: Point, to: Point): CommandFrame {
  const { x, y } = delta(from, to);
  const scale = Math.max(2 * F, distance(from, to));
  return { moveX: x / scale, moveY: y / scale };
}

function room(sportId: Sport, third: boolean): Session {
  return createCryptballSession({
    sportId, mode: "practice", seed, snowballMap: lodge,
    ...(sportId === "snowball" && { snowballActiveIds: ["player-7", "player-0", "player-6"].slice(0, third ? 3 : 2) }),
  });
}

function stage(sport: Sport, options: { offset?: number; secondBot?: true; pinned?: "south" | "west" } = {}) {
  const { offset, secondBot, pinned } = options;
  const door = pinned === "west" ? west : south;
  const royale = sport === "snowball";
  const session = room(sport, offset !== undefined);
  const roster = session.observe().players;
  const participants = roster.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
  const bot = roster[0].id;
  const evader = roster[royale ? 1 : 4].id;
  const occupant = secondBot || offset !== undefined ? roster[royale ? 2 : 1].id : undefined;
  const bots = secondBot ? [bot, occupant!] : [bot];
  session.setParticipants(participants);
  while (session.getPhase() === "ready") session.stepParticipants();
  for (let i = 0; i < 140; i++) session.stepParticipants();
  session.setParticipants(participants.filter(({ id }) => !bots.includes(id)));
  const checkpoint = session.capture();
  const botStart = pinned === "west" ? point(-117, -38) : pinned ? point(-49, -35) : point(-116, -80);
  const evaderStart = pinned === "west" ? point(-152, -44) : pinned ? point(-55, 23) : point(-55, -13);
  const occupantStart = secondBot ? point(-49, -29)
    : offset !== undefined ? { x: door.center.x + door.outward.y * offset * F, y: door.center.y - door.outward.x * offset * F } : point(-255, 108);
  const marks = royale ? [botStart, evaderStart, occupantStart]
    : [botStart, occupantStart, point(-226, 112), point(-196, 120),
       evaderStart, secondBot ? point(35, -57) : point(240, 110), point(258, 58), point(254, -78)];
  for (const [i, p] of checkpoint.state.players.entries()) Object.assign(p, marks[i]);
  if (checkpoint.state.snowball && occupant) {
    // Begin with an existing target lock. Stock Royale can retarget normally as it expires.
    const a = checkpoint.state.snowball.athletes[bot];
    a.targetId = evader;
    a.retargetTick = checkpoint.state.tick + 120;
  }
  session.restore(checkpoint);
  expect(session.capture()).toEqual(checkpoint);
  expect(checkpoint.state.controllers.filter(c => bots.includes(c.playerId))).toEqual([]);
  if (checkpoint.state.dodge) expect(checkpoint.state.dodge.humanOnly).toBeUndefined();
  return { session, sport, bot, bots, evader, occupant, offset, secondBot, pinned, door, botStart, evaderStart, occupantStart };
}

function restoreReplica(scene: ReturnType<typeof stage>) {
  const replica = room(scene.sport, scene.offset !== undefined);
  const saved = scene.session.capture();
  replica.restore(JSON.parse(JSON.stringify(saved)));
  expect(replica.capture()).toEqual(saved);
  return replica;
}

function sweptGap(oldA: Point, newA: Point, oldB: Point, newB: Point) {
  const start = delta(oldA, oldB);
  const motion = delta(start, delta(newA, newB));
  const speed2 = motion.x ** 2 + motion.y ** 2;
  const t = speed2 ? Math.max(0, Math.min(1, -(start.x * motion.x + start.y * motion.y) / speed2)) : 0;
  return Math.hypot(start.x + t * motion.x, start.y + t * motion.y);
}

function run(scene: ReturnType<typeof stage>) {
  const { session, sport, bot, bots, evader, occupant, secondBot, pinned, door } = scene;
  const releaseTick = pinned ? 360 : 200;
  const totalTicks = pinned ? 440 : 370;
  const idle = occupant && !secondBot ? occupant : undefined;
  const runnerPath = pinned === "west" ? [point(-153, -44), point(-153, -76), point(-150, -76)]
    : pinned ? [point(-55, 24), point(-87, 24), point(-87, 21)]
    : [point(-55, 22), point(24, 22), point(30, -72)];
  const tracked = [bot, evader, ...(occupant ? [occupant] : [])];
  const startTick = session.observe().tick;
  let replay = restoreReplica(scene);
  let waypoint = 0, obscuredTravel = 0, minGap = Infinity, blockerGap = Infinity;
  let wallPenetration: { step: number; id: string; endpoint: boolean } | undefined;
  let stationaryBeforeRelease = true;
  let pursuitStreak = 0, maxPursuitStreak = 0;
  let crossing: number | undefined, fullExit: number | undefined, runnerExit: number | undefined;
  let releaseClear: number | undefined, otherExit: number | undefined;
  let pursuitStart: Point | undefined;
  const throws: { step: number; id?: string; position: readonly [number, number] }[] = [];
  const samples = [];

  for (let step = 1; step <= totalTicks; step++) {
    const before = session.observe();
    const oldBot = athlete(before, bot), oldRunner = athlete(before, evader);
    if (waypoint < runnerPath.length && distance(oldRunner, runnerPath[waypoint]) <= F) waypoint++;
    const target = runnerPath[waypoint];
    const commands: Commands = { [evader]: target ? moveToward(oldRunner, target) : {} };
    if (idle && step > releaseTick) {
      commands[idle] = pinned === "west" ? { moveX: -0.5, moveY: 1 }
        : pinned ? { moveX: 1, moveY: 0.5 } : { moveY: 1 };
    }
    if (step === releaseTick + 1) replay = restoreReplica(scene);

    session.stepParticipants(commands);
    replay.stepParticipants(commands);
    const state = session.observe(), events = session.drainEvents();
    expect(replay.drainEvents()).toEqual(events);
    expect(replay.observe()).toEqual(state);
    if (step % 30 === 0 || step === totalTicks) expect(replay.capture()).toEqual(session.capture());

    const pursuer = athlete(state, bot), runner = athlete(state, evader);
    const blocker = occupant ? athlete(state, occupant) : undefined;
    if (depth(door, runner) >= jambClearance) runnerExit ??= step;
    if (depth(door, oldBot) < 0 && depth(door, pursuer) >= 0 &&
        Math.abs(lateral(door, pursuer)) <= door.width / 2 - SNOW_BODY_RADIUS) {
      crossing ??= step;
    }
    if (crossing !== undefined && depth(door, pursuer) >= jambClearance) fullExit ??= step;
    if (secondBot && blocker && depth(door, blocker) >= jambClearance) otherExit ??= step;
    if (runnerExit !== undefined && fullExit === undefined && occludedByCover(oldBot, oldRunner) &&
        distance(oldBot, pursuer) > F / 2) obscuredTravel++;
    if (blocker) {
      if (!pinned || step <= releaseTick) blockerGap = Math.min(blockerGap, distance(pursuer, blocker) / F);
      if (idle && step <= releaseTick && sport === "snowball") {
        stationaryBeforeRelease &&= distance(blocker, scene.occupantStart) === 0;
      }
      const cleared = pinned ? lateral(door, blocker) > 3 * F : depth(door, blocker) >= jambClearance;
      if (idle && step > releaseTick && cleared) releaseClear ??= step;
    }
    for (const id of tracked) {
      const p = athlete(state, id), previous = athlete(before, id);
      if (!p.traverse && (!snowballCanStandInMap(p, lodge) || (!previous.traverse &&
          coverTime(previous, delta(previous, p), 0, 0, lodge) !== Infinity))) {
        wallPenetration ??= { step, id, endpoint: !snowballCanStandInMap(p, lodge) };
      }
    }
    // Royale bodies pass through one another. Teams separates allies and enemies,
    // with shallow contact overlap from its discrete, wall-constrained solver.
    if (sport === "snowball-teams") {
      for (const [index, first] of tracked.entries()) {
        for (const second of tracked.slice(index + 1)) {
          minGap = Math.min(minGap, sweptGap(athlete(before, first), athlete(state, first),
            athlete(before, second), athlete(state, second)) / F);
        }
      }
    }

    const packing = !!state.dodge?.athletes[bot].packUntil;
    const held = state.dodge?.balls.some(ball => ball.mode.state === "held" && ball.mode.holderId === bot);
    const launches = events.filter(e => bots.includes(e.playerId ?? "") &&
      (e.type === "snowball-throw" || e.type === "dodge-throw"));
    for (const e of launches) throws.push({ step, id: e.playerId, position: world(athlete(state, e.playerId!)) });
    // Count stationary and oscillating pursuit alike until the bot clears the
    // jamb or launches a shot, including pauses for aiming or body contact.
    if (pinned && waypoint === runnerPath.length && step <= releaseTick && held &&
        fullExit === undefined && !throws.length) {
      if (!pursuitStart || distance(pursuitStart, pursuer) > 3 * F) {
        pursuitStart = pursuer;
        pursuitStreak = 0;
      }
      maxPursuitStreak = Math.max(maxPursuitStreak, ++pursuitStreak);
    } else {
      pursuitStart = undefined;
      pursuitStreak = 0;
    }
    if (step % 12 === 0 || launches.length || step === releaseTick) {
      samples.push({ step, bot: world(pursuer), runner: world(runner), occupant: blocker && world(blocker),
        held, packing, charging: pursuer.charging, occluded: occludedByCover(pursuer, runner), pursuitStreak });
    }
  }

  const result = { startTick, runnerExit, crossing, fullExit, otherExit, releaseTick, releaseClear,
    obscuredTravel, throws, maxPursuitStreak, minGap, blockerGap, stationaryBeforeRelease, wallPenetration, waypoint };
  note({ sport, offset: scene.offset ?? null, secondBot: !!secondBot, pinned: pinned ?? null,
    bot, evader, occupant, botStart: world(scene.botStart), evaderStart: world(scene.evaderStart),
    occupantStart: occupant && world(scene.occupantStart), runnerPath: runnerPath.map(world),
    ...result, samples });
  return result;
}

describe.each(sports)("%s Lodge south doorway", sport => {
  it.each([undefined, 0, -6, 6, -10, 10])("follows an evader past a doorway occupant at offset %s", offset => {
    const scene = stage(sport, { offset });
    const result = run(scene);
    expect(occludedByCover(scene.botStart, scene.evaderStart)).toBe(true);
    expect(result.runnerExit).toBeLessThan(result.crossing!);
    expect(result.obscuredTravel).toBeGreaterThan(20);
    expect(result.fullExit).toBeLessThan(310);
    expect(result.throws.some(shot => shot.step > result.fullExit!)).toBe(true);
    expect(result.wallPenetration).toBeUndefined();
    if (offset !== undefined) expect(result.releaseClear).toBeLessThan(result.releaseTick + 30);
    if (sport === "snowball-teams") expect(result.minGap).toBeGreaterThanOrEqual(13.5);
    else expect(result.stationaryBeforeRelease).toBe(true);
    if (sport === "snowball" && offset === 6) expect(result.blockerGap).toBeLessThan(2);
  });
});

it("routes two stock Teams bots through the south door while maintaining body separation", () => {
  const scene = stage("snowball-teams", { secondBot: true });
  const result = run(scene);
  expect(result.fullExit).toBeLessThan(150);
  expect(result.otherExit).toBeLessThan(150);
  expect(result.minGap).toBeGreaterThanOrEqual(13.5);
  expect(result.wallPenetration).toBeUndefined();
  for (const id of scene.bots) expect(result.throws.some(shot => shot.id === id)).toBe(true);
});

it("attacks by 35 ticks after the center-lane teammate is released at the south exit", () => {
  const result = run(stage("snowball-teams", { offset: 0, pinned: "south" }));
  expect(result.releaseClear).toBeLessThan(result.releaseTick + 25);
  // An attack while the teammate is still idle also satisfies the recovery deadline.
  expect(result.throws[0]?.step).toBeLessThan(result.releaseTick + 35);
});

it.each(["south", "west"] as const)("breaks off pinned Teams pursuit at the %s door", pinned => {
  const result = run(stage("snowball-teams", { offset: 0, pinned }));
  expect(result.waypoint).toBe(3);
  expect(result.obscuredTravel).toBeGreaterThan(pinned === "south" ? 20 : 0);
  expect(result.blockerGap).toBeLessThan(14.5);
  expect(result.minGap).toBeGreaterThanOrEqual(13.5);
  expect(result.wallPenetration).toBeUndefined();
  expect(result.maxPursuitStreak).toBeLessThanOrEqual(120);
  expect(Math.min(result.fullExit ?? Infinity, result.throws[0]?.step ?? Infinity))
    .toBeLessThanOrEqual(result.releaseTick);
});
