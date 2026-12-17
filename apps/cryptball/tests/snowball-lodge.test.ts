import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CommandFrame, Observation, Player } from "../sim/contract";
import { getSnowballMap, YARD_MAP, type CompiledSnowballMap, type SnowballOpening } from "../sim/modes/snowball/maps";
import { coverContact, coverTime, routeSnowball, snowballCanStandInMap, type Point } from "../sim/modes/snowball/geometry";
import { navigationSweepClear } from "../sim/modes/snowball/navigation-geometry";
import { snowballNavigationStats } from "../sim/modes/snowball/navigation";
import { snowballAttack, snowballChargeFromSpeed, snowballHeightAt } from "../sim/modes/snowball/flight";
import {
  SNOWBALL_CHARGE_TICKS, SNOWBALL_GATHER_TICKS, snowballFlightTicks,
  SNOWBALL_APEX_HEIGHT, SNOWBALL_DUCK_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_STANDING_HEIGHT,
  SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS,
} from "../sim/modes/snowball/spec";
import { aimHeading, FIXED as F, RULES } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { BUILD } from "../build-identity";

const trialIds = ["open-yard", "lantern-lodge"] as const;
const sports = ["snowball", "snowball-teams"] as const;
type Sport = typeof sports[number];
const lodge = getSnowballMap("lantern-lodge");
const seed = 7;
const point = (x: number, y: number): Point => ({ x: x * F, y: y * F });
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const heading = (a: Point, b: Point) => aimHeading(b.x - a.x, b.y - a.y);
const gatePoint = ({ center, outward }: SnowballOpening, normal: number, tangent = 0): Point => ({
  x: center.x + (normal * outward.x - tangent * outward.y) * F,
  y: center.y + (normal * outward.y + tangent * outward.x) * F,
});
const note = (value: unknown) => {
  const path = process.env.SNOWBALL_LODGE_EVIDENCE_PATH;
  if (path) appendFileSync(path, JSON.stringify(value) + "\n");
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function start(sportId: Sport, map: CompiledSnowballMap, count: number, practice = false) {
  const seats = sportId === "snowball"
    ? [7, 0, 6, 2, 4, 5, 1, 3].slice(0, count)
    : [3, 0, 2, 1].slice(0, count).concat([7, 5, 4, 6].slice(0, count));
  return createCryptballSession({
    sportId, seed, snowballMap: map, mode: practice ? "practice" : "match",
    snowballActiveIds: seats.map(seat => `player-${seat}`),
  });
}
type Session = ReturnType<typeof start>;
const players = (session: Session) => session.observe().players;

function stage(sport: Sport, marks: readonly Point[], botIndices: readonly number[] = [], warmupTicks = 0) {
  const session = sport === "snowball-teams" && botIndices.length
    ? createCryptballSession({ sportId: sport, seed, snowballMap: lodge, mode: "practice" })
    : start(sport, lodge, 2, true);
  const participants = players(session).map(p => ({ id: p.id, playerId: p.id, team: p.team }));
  session.setParticipants(participants);
  while (session.getPhase() === "ready") session.stepParticipants();
  for (let i = 0; i < warmupTicks; i++) session.stepParticipants();
  session.setParticipants(participants.filter((_, i) => !botIndices.includes(i)));
  const checkpoint = session.capture();
  for (const [i, mark] of marks.entries()) Object.assign(checkpoint.state.players[i], mark);
  session.restore(checkpoint);
  session.drainEvents();
  return session;
}

const sidelined = [point(-255, 108), point(240, 110)] as const;
function duel(sport: Sport, from: Point, to: Point, bot = false, warmupTicks = 0) {
  const marks = sport === "snowball" ? [from, to] : bot
    ? [from, sidelined[0], point(-226, 112), point(-196, 120), to, sidelined[1], point(258, 58), point(254, -78)]
    : [from, sidelined[0], to, sidelined[1]];
  return stage(sport, marks, bot ? [0] : [], warmupTicks);
}

const world = ({ x, y }: Point) => ({ x: x / F, y: y / F });
const doorNormal = ({ center, outward }: SnowballOpening, p: Point) =>
  ((p.x - center.x) * outward.x + (p.y - center.y) * outward.y) / F;
const doorTangent = ({ center, outward }: SnowballOpening, p: Point) =>
  (-(p.x - center.x) * outward.y + (p.y - center.y) * outward.x) / F;
const jambClearance = 13; // Six-unit half-depth and seven-unit body radius.

function aimMove(from: Point, to: Point): CommandFrame {
  const { x, y } = delta(from, to);
  const magnitude = Math.max(2 * F, Math.hypot(x, y));
  return { moveX: x / magnitude, moveY: y / magnitude };
}

function sceneIdentity(session: Session) {
  const { version, state } = session.capture();
  return { build: BUILD, checkpointVersion: version, sport: state.sportId, map: state.snowballMap,
    seed, hz: RULES.hz, startTick: state.tick };
}

function botAction(state: Observation, bot: Player) {
  const royale = state.snowball?.athletes[bot.id];
  const teams = state.dodge?.athletes[bot.id];
  return {
    chargeTicks: bot.chargeTicks, slideTicks: bot.slideTicks, slideRecovery: bot.slideRecovery, traverse: bot.traverse,
    ...(royale && { phase: royale.phase, actionStart: royale.actionStart, actionEnd: royale.actionEnd,
      charge: royale.charge, targetId: royale.targetId }),
    ...(teams && { packUntil: teams.packUntil, pendingThrow: teams.pendingThrow,
      holdsBall: state.dodge!.balls.some(ball => ball.mode.state === "held" && ball.mode.holderId === bot.id) }),
  };
}

function lines(map: CompiledSnowballMap, sport: Sport, starts: readonly Player[]) {
  const crossesFullCover = (from: Point, to: Point) => map.blockers.some(({ rect, height }) => {
    if (height < 32 * F) return false;
    let enter = 0, leave = 1;
    for (const [start, end, low, high] of [
      [from.x, to.x, rect.x, rect.x + rect.width],
      [from.y, to.y, rect.y, rect.y + rect.height],
    ]) {
      if (start === end) {
        if (start < low || start > high) return false;
        continue;
      }
      const a = (low - start) / (end - start), b = (high - start) / (end - start);
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    return enter <= leave;
  });
  let pairs = 0, clear = 0, shotWidthClear = 0, quickHits = 0;
  for (const [i, from] of starts.entries()) {
    for (const [j, to] of starts.entries()) {
      if (i === j || (sport === "snowball-teams" && from.team === to.team)) continue;
      if (i < j) {
        pairs++;
        if (!crossesFullCover(from, to)) clear++;
        if (coverTime(from, delta(from, to), 32 * F, SNOW_SHOT_RADIUS, map) === Infinity) shotWidthClear++;
      }
      const allies = sport === "snowball-teams" ? starts.filter(p => p.team === from.team) : [];
      if (snowballAttack(from, to, heading(from, to), 0, SNOWBALL_STANDING_HEIGHT, false,
        sport === "snowball-teams", allies, map)) quickHits++;
    }
  }
  return { pairs, clear, shotWidthClear, quickHits };
}

it("scales the complete Yard control and holds the M1 default", () => {
  const open = getSnowballMap("open-yard");
  const scale = ({ x, y }: Point) => ({
    x: Math.round(x / (F / 2) * 600 / 504) * (F / 2),
    y: Math.round(y / (F / 2) * 288 / 188) * (F / 2),
  });
  expect(createCryptballSession({ sportId: "snowball" }).observe().snowballMap).toEqual(YARD_MAP.identity);
  expect(open.cover).toEqual(expect.arrayContaining(YARD_MAP.cover.map(cover => {
    const { x, y } = scale(point(cover.x, cover.y));
    return { ...cover, x: x / F, y: y / F };
  })));
  expect(open.cover).toHaveLength(YARD_MAP.cover.length);
  expect(open.vaults.map(({ id, vault }) => ({ id, vault })).sort((a, b) => a.id.localeCompare(b.id)))
    .toEqual(YARD_MAP.vaults.map(({ id, vault }) => ({ id, vault })).sort((a, b) => a.id.localeCompare(b.id)));
  for (const count of [2, 3, 4, 5, 6, 7, 8]) expect(open.royale[count]).toEqual(YARD_MAP.royale[count]!.map(scale));
  for (const count of [2, 3, 4]) expect(open.teams[count]).toEqual(YARD_MAP.teams[count]!.map(side => side.map(scale)));
});

describe.each(trialIds)("%s formations", id => {
  const map = getSnowballMap(id);
  for (const sport of sports) {
    const counts = sport === "snowball" ? [2, 3, 4, 5, 6, 7, 8] : [2, 3, 4];
    it.each(counts)(`starts and restores every ${sport} seat at count %i`, count => {
      const session = start(sport, map, count);
      const state = session.capture();
      const starts = state.state.players;
      const coordinate = ({ x, y }: Point) => [x / F, y / F];
      expect(map.bounds).toMatchObject({ halfLength: 300 * F, halfWidth: 144 * F });
      expect(state.state.snowballMap).toEqual(map.identity);
      for (const [i, player] of starts.entries()) {
        expect(snowballCanStandInMap(player, map)).toBe(true);
        expect(starts.slice(0, i).every(p => distance(p, player) >= 2 * SNOW_BODY_RADIUS)).toBe(true);
      }
      if (sport === "snowball") {
        expect(starts).toHaveLength(count);
        const available = map.royale[count]!;
        expect(starts.map(coordinate).every(mark => available.some(p => coordinate(p).join() === mark.join()))).toBe(true);
      } else {
        for (const side of [0, 1] as const) {
          expect(starts.filter(p => p.team === side).map(coordinate)).toEqual(map.teams[count]![side].map(coordinate));
        }
      }
      session.restore(JSON.parse(JSON.stringify(state)));
      expect(session.capture()).toEqual(state);
      note({
        kind: "spawn-lines", id, sport, count, identity: map.identity,
        starts: starts.map(p => [p.id, p.team, ...coordinate(p)]), ...lines(map, sport, starts),
      });
    });
  }
});

it("reserves both complete doorway approaches and the rear loop", () => {
  expect(lodge.openings.map(({ id, center, width }) => [id, center.x / F, center.y / F, width / F])).toEqual([
    ["lodge/south-door", -55, 8, 36], ["lodge/west-door", -137, -44, 36],
  ]);
  for (const door of lodge.openings) {
    // The thickened jambs extend six units inward from the centerline.
    const approaches = [-21 * F, 21 * F];
    const edges = [-15 * F, 15 * F];
    const [minX, maxX] = door.outward.x ? approaches : edges;
    const [minY, maxY] = door.outward.y ? approaches : edges;
    for (const { rect } of lodge.blockers) {
      const left = door.center.x + minX, top = door.center.y + minY;
      const right = door.center.x + maxX, bottom = door.center.y + maxY;
      expect(rect.x < right && rect.x + rect.width > left && rect.y < bottom && rect.y + rect.height > top)
        .toBe(false);
    }
    for (const tangent of [-9, 0, 9]) {
      expect(navigationSweepClear(gatePoint(door, -21, tangent), gatePoint(door, 21, tangent), lodge.blockers)).toBe(true);
    }
  }
  const [south, west] = lodge.openings;
  for (const [from, to] of [[west.center, south.center], [south.center, west.center]]) {
    expect(coverContact(from, delta(from, to), SNOWBALL_APEX_HEIGHT, SNOW_SHOT_RADIUS,
      SNOWBALL_APEX_HEIGHT, lodge)?.id).toBe("stove");
    expect(snowballAttack(from, to, heading(from, to), 0, SNOWBALL_APEX_HEIGHT, false, false, [], lodge)).toBe(false);
  }
  const loop = [point(-156, -88), point(-156, -121), point(20, -121), point(20, -29)];
  expect(loop.slice(1).every((p, i) => navigationSweepClear(loop[i], p, lodge.blockers))).toBe(true);
  expect(lodge.cover.map(c => c.id)).toEqual(lodge.blockers.map(b => b.id));
  expect(lodge.cover.filter(c => c.id.startsWith("lodge/")).every(c => c.height >= 32)).toBe(true);
  note({ kind: "navigation", stats: snowballNavigationStats(lodge) });
});

describe.each(sports)("%s live Lodge", sport => {
  it.each(lodge.openings)("escapes and re-enters by $id on oblique input", door => {
    const inside = gatePoint(door, -22, -7);
    const outside = gatePoint(door, 23, 7);
    const session = duel(sport, inside, point(181, -87));
    const id = players(session)[0].id;
    for (const target of [outside, inside]) {
      for (let i = 0; distance(players(session)[0], target) > F && i < 80; i++) {
        const motion = delta(players(session)[0], target);
        const magnitude = Math.hypot(motion.x, motion.y);
        session.stepParticipants({ [id]: { moveX: motion.x / magnitude, moveY: motion.y / magnitude } });
        expect(snowballCanStandInMap(players(session)[0], lodge)).toBe(true);
      }
      expect(distance(players(session)[0], target)).toBeLessThanOrEqual(F);
    }
    expect(() => session.restore(session.capture())).not.toThrow();
  });

  it.each(lodge.openings)("reaches $id from the same indoor refuge", door => {
    const refuge = point(-69, -62);
    const outside = gatePoint(door, 37);
    const session = duel(sport, refuge, point(181, -87));
    const id = players(session)[0].id;
    let crossedTick: number | undefined;
    const trace: number[][] = [];
    for (let i = 0; distance(players(session)[0], outside) > F && i < 200; i++) {
      const player = players(session)[0];
      const next = routeSnowball(player, outside, lodge);
      const motion = delta(player, next);
      const magnitude = Math.max(F, Math.hypot(motion.x, motion.y));
      session.stepParticipants({ [id]: { moveX: motion.x / magnitude, moveY: motion.y / magnitude } });
      const moved = players(session)[0];
      expect(snowballCanStandInMap(moved, lodge)).toBe(true);
      const local = delta(door.center, moved);
      if (local.x * door.outward.x + local.y * door.outward.y > 12 * F) crossedTick ??= i + 1;
      if (i % 8 === 0) trace.push([i + 1, moved.x / F, moved.y / F]);
    }
    expect(crossedTick).toBeDefined();
    expect(distance(players(session)[0], outside)).toBeLessThanOrEqual(F);
    note({ kind: "escape", sport, opening: door.id, refuge, outside, crossedTick, trace });
  });

  for (const door of lodge.openings) {
    it.each([-1, 1])(`fires obliquely through ${door.id} and into its wall from side %i`, side => {
      for (const posture of [SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_APEX_HEIGHT]) {
        for (const blocked of [false, true]) {
          const offset = blocked ? (door.outward.x ? -32 : -36) : 0;
          const from = gatePoint(door, side * 22, offset - 6);
          const to = gatePoint(door, -side * 22, offset + 6);
          const session = duel(sport, from, to);
          const [thrower] = players(session);
          const target = players(session)[sport === "snowball" ? 1 : 2];
          const aim = heading(from, to);
          const step = (command: CommandFrame = {}) => session.stepParticipants({ [thrower.id]: command });
          const tap = { strikePressed: true, strikeReleased: true, aim };
          if (posture === SNOWBALL_APEX_HEIGHT) {
            step({ jump: true });
            for (let i = 0; i < 4; i++) step();
          }
          step({ ...tap, jump: posture === SNOWBALL_JUMP_HEIGHT, duckHeld: posture === SNOWBALL_DUCK_HEIGHT });
          for (let i = 0; i < 37; i++) step();
          const events = session.drainEvents();
          const thrown = events.find(e => e.type === (sport === "snowball" ? "snowball-throw" : "dodge-throw"));
          const hit = events.find(e => e.type === (sport === "snowball" ? "snowball-hit" : "dodge-ding"));
          const cover = events.find(e => e.coverId);
          expect(thrown).toMatchObject({ playerId: thrower.id, z: posture });
          if (blocked) {
            expect(cover?.coverId).toMatch(door.outward.x ? /^lodge\/west-/ : /^lodge\/south-/);
            expect(hit).toBeUndefined();
          } else {
            expect(hit?.playerId).toBe(target.id);
            expect(cover).toBeUndefined();
          }
          note({ kind: "door-shot", sport, opening: door.id, side, blocked, from, to, thrown, hit, cover });
        }
      }
    });
  }

  it("blocks the closed north shutter and stove diagonal in live play", () => {
    const scenarios = [
      [point(-106, -122), point(-106, -78), "lodge/north"],
      [point(-121, -59), point(-67, -14), "stove"],
    ] as const;
    for (const [from, to, coverId] of scenarios) {
      const session = duel(sport, from, to);
      const id = players(session)[0].id;
      session.stepParticipants({ [id]: { strikePressed: true, strikeReleased: true, aim: heading(from, to) } });
      for (let i = 0; i < 37; i++) session.stepParticipants();
      const events = session.drainEvents();
      expect(events.some(e => e.type === "snowball-hit" || e.type === "dodge-ding")).toBe(false);
      expect(events).toContainEqual(expect.objectContaining({ coverId }));
      note({ kind: "solid-shot", sport, from, to, coverId, events });
    }
  });
});

describe.each(sports)("%s Lodge bot pursuit", sport => {
  it.each([
    { label: "west doorway", from: point(-181, -81), to: point(-65, -52),
      reached: (p: Point) => p.x > -155 * F, routed: (p: Point) => p.y > -62 * F && p.y < -26 * F },
    { label: "south doorway", from: point(-40, 64), to: point(-88, -8),
      reached: (p: Point) => p.y < 40 * F, routed: (p: Point) => p.x > -72 * F && p.x < -38 * F },
    { label: "rear loop", from: point(-154, -80), to: point(37, -89),
      reached: (p: Point) => p.x > -105 * F, routed: (p: Point) => p.y < -112 * F },
  ])("chases an occluded opponent by the $label, throws and repacks", ({ label, from, to, reached, routed }) => {
    const session = duel(sport, from, to, true);
    const bot = players(session)[0];
    expect(navigationSweepClear(from, to, lodge.blockers)).toBe(false);
    let routeTick: number | undefined;
    let throwTick: number | undefined;
    let readyTick: number | undefined;
    const trace: Array<readonly [number, number, number]> = [];
    for (let i = 0; i < 420 && readyTick === undefined; i++) {
      session.stepParticipants();
      const player = players(session)[0];
      if (i % 12 === 0) trace.push([i + 1, player.x / F, player.y / F]);
      if (routeTick === undefined && reached(player) && routed(player)) routeTick = i + 1;
      for (const event of session.drainEvents()) {
        if (event.playerId !== bot.id) continue;
        if (event.type === "snowball-throw" || event.type === "dodge-throw") throwTick ??= i + 1;
        if (event.type === "snowball-ready") readyTick ??= i + 1;
      }
    }
    note({ kind: "bot-pursuit", sport, label, seed, from, to, routeTick, throwTick, readyTick, trace });
    expect(routeTick, JSON.stringify(trace)).toBeDefined();
    expect(throwTick).toBeGreaterThanOrEqual(routeTick!);
    expect(readyTick).toBeGreaterThan(throwTick!);
    expect(() => session.restore(session.capture())).not.toThrow();
  });
});

it("separates two opposing Teams bodies beside the west wall", () => {
  const front = point(-149 - 1 / F, -80);
  const rear = point(-154, -80);
  const session = duel("snowball-teams", front, rear);
  const [leading, , following] = players(session);
  const commands = { [leading.id]: { moveX: 1 }, [following.id]: { moveX: 1 } };
  for (let i = 0; i < 24; i++) session.stepParticipants(i < 12 ? commands : {});
  const [first, , second] = players(session);
  expect(first.x).toBeLessThanOrEqual(-149 * F);
  expect(first.x - second.x).toBeGreaterThanOrEqual(2 * SNOW_BODY_RADIUS - 2);
  for (const player of [first, second]) expect(snowballCanStandInMap(player, lodge)).toBe(true);
  expect(() => session.restore(session.capture())).not.toThrow();
  note({ kind: "body-separation", front, rear, first: [first.x, first.y], second: [second.x, second.y] });
});

it.each(sports)("%s stock AI fully exits the west door after a moving evader", sport => {
  const door = lodge.openings.find(opening => opening.id === "lodge/west-door")!;
  const from = point(-69, -62);
  const to = point(-158, -72);
  const waypoints = [point(-164, -121), point(25, -121), point(25, -40)];
  const warmupTicks = 140;
  const session = duel(sport, from, to, true, warmupTicks);
  const identity = sceneIdentity(session);
  const botId = players(session)[0].id;
  const evaderId = players(session)[sport === "snowball" ? 1 : 4].id;
  expect(session.capture().state.controllers.map(controller => controller.playerId)).not.toContain(botId);
  const frames = [];
  let waypoint = 0;
  let crossedTick: number | undefined;
  let centerTick: number | undefined;
  let throwTick: number | undefined;
  let gatherTick: number | undefined;
  let readyTick: number | undefined;
  let previous = from;
  for (let i = 0; i < 360 && readyTick === undefined; i++) {
    const evader = players(session).find(p => p.id === evaderId)!;
    if (waypoint < waypoints.length && distance(evader, waypoints[waypoint]) <= F) waypoint++;
    const command = waypoint < waypoints.length ? aimMove(evader, waypoints[waypoint]) : {};
    session.stepParticipants({ [evaderId]: command });
    const state = session.observe();
    const bot = state.players.find(p => p.id === botId)!;
    const runner = state.players.find(p => p.id === evaderId)!;
    const events = session.drainEvents();
    if (centerTick === undefined && doorNormal(door, previous) < 0 && doorNormal(door, bot) >= 0) {
      expect(Math.abs(doorTangent(door, bot))).toBeLessThan(door.width / (2 * F) - SNOW_BODY_RADIUS / F);
      centerTick = state.tick;
    }
    if (crossedTick === undefined && centerTick !== undefined && doorNormal(door, bot) >= jambClearance) {
      expect(distance(evader, runner)).toBeGreaterThan(0);
      crossedTick = state.tick;
    }
    previous = bot;
    for (const event of events.filter(e => e.playerId === botId)) {
      if (event.type === "snowball-throw" || event.type === "dodge-throw") throwTick ??= event.tick;
      if (event.type === "snowball-gather") gatherTick ??= event.tick;
      if (event.type === "snowball-ready") readyTick ??= event.tick;
    }
    frames.push({ tick: state.tick, waypoint, command, bot: world(bot), evader: world(runner),
      normal: doorNormal(door, bot), tangent: doorTangent(door, bot), range: distance(bot, runner) / F,
      ...botAction(state, bot), events });
    for (const p of [bot, runner]) expect(p.traverse || snowballCanStandInMap(p, lodge)).toBeTruthy();
  }
  note({ kind: "moving-evader", ...identity, opening: door.id, warmupTicks, botId, evaderId,
    from: world(from), to: world(to), waypoints: waypoints.map(world),
    centerTick, crossedTick, throwTick, gatherTick, readyTick, frames });
  expect(navigationSweepClear(from, to, lodge.blockers)).toBe(false);
  expect(doorNormal(door, from)).toBeLessThan(-jambClearance);
  expect(crossedTick).toBeDefined();
  expect(throwTick).toBeGreaterThan(crossedTick!);
  const launch = frames.find(frame => frame.tick === throwTick)!;
  const thrown = launch.events.find(event => event.playerId === botId &&
    (event.type === "snowball-throw" || event.type === "dodge-throw"))!;
  const evaderAim = heading(launch.bot, launch.evader);
  expect(Math.abs(((Number(thrown.heading) - evaderAim + 384) % 256) - 128)).toBeLessThanOrEqual(12);
  expect(gatherTick).toBeGreaterThan(throwTick!);
  expect(readyTick! - gatherTick!).toBe(SNOWBALL_GATHER_TICKS);
  expect(() => session.restore(session.capture())).not.toThrow();
});

it.each(sports)("%s repacks after retreating beside the sled", sport => {
  const from = point(57, 29);
  const to = point(57, 3);
  const warmupTicks = 140;
  const session = duel(sport, from, to, true, warmupTicks);
  const identity = sceneIdentity(session);
  const botId = players(session)[0].id;
  const opponentId = players(session)[sport === "snowball" ? 1 : 4].id;
  const frames = [];
  let throwTick: number | undefined;
  let gatherTick: number | undefined;
  let readyTick: number | undefined;
  for (let i = 0; i < 160 && readyTick === undefined; i++) {
    session.stepParticipants();
    const state = session.observe();
    const bot = state.players.find(p => p.id === botId)!;
    const opponent = state.players.find(p => p.id === opponentId)!;
    const events = session.drainEvents();
    for (const event of events.filter(e => e.playerId === botId)) {
      if (event.type === "snowball-throw" || event.type === "dodge-throw") throwTick ??= event.tick;
      if (event.type === "snowball-gather") gatherTick ??= event.tick;
      if (event.type === "snowball-ready") readyTick ??= event.tick;
    }
    frames.push({ tick: state.tick, bot: world(bot), opponent: world(opponent),
      range: distance(bot, opponent) / F, ...botAction(state, bot), events });
    expect(bot.traverse || snowballCanStandInMap(bot, lodge)).toBeTruthy();
  }
  const retreat = frames.filter(frame => frame.tick > throwTick! && frame.tick < gatherTick!);
  note({ kind: "sled-retreat", ...identity, warmupTicks, botId, opponentId,
    from: world(from), to: world(to), throwTick, gatherTick, readyTick, frames });
  expect(gatherTick).toBeGreaterThan(throwTick!);
  expect(readyTick! - gatherTick!).toBe(SNOWBALL_GATHER_TICKS);
  expect(retreat.at(-1)?.range).toBeGreaterThan(distance(from, to) / F);
  if (sport === "snowball-teams") {
    expect(retreat.some(frame => frame.traverse?.id === "sled")).toBe(true);
    expect(frames.find(frame => frame.tick === readyTick)?.holdsBall).toBe(true);
  } else {
    expect(retreat.every(frame => !frame.traverse && frame.phase === "empty")).toBe(true);
    expect(gatherTick! - throwTick!).toBeLessThan(20);
    expect(retreat.at(-1)?.range).toBeGreaterThan(32);
    let previous = frames.find(frame => frame.tick === throwTick)!.bot;
    for (const { bot } of retreat) {
      expect(navigationSweepClear(point(previous.x, previous.y), point(bot.x, bot.y), lodge.blockers)).toBe(true);
      previous = bot;
    }
    expect(frames.find(frame => frame.tick === readyTick)?.phase).toBe("ready");
  }
  expect(() => session.restore(session.capture())).not.toThrow();
});

it("queues two opposing Teams bodies head-on and passes them in the 36-unit west door", () => {
  const door = lodge.openings.find(opening => opening.id === "lodge/west-door")!;
  const outside = gatePoint(door, 24);
  const inside = gatePoint(door, -22);
  const session = duel("snowball-teams", outside, inside);
  const identity = sceneIdentity(session);
  const [first, , second] = players(session);
  const bodies = () => {
    const [a, , b] = players(session);
    return [a, b] as const;
  };
  const frames: Array<{
    tick: number;
    phase: "head-on" | "split" | "pass";
    commands: [CommandFrame, CommandFrame];
    bodies: Array<Point & { normal: number; tangent: number }>;
    gap: number;
  }> = [];
  const step = (phase: typeof frames[number]["phase"], firstCommand: CommandFrame, secondCommand: CommandFrame) => {
    session.stepParticipants({ [first.id]: firstCommand, [second.id]: secondCommand });
    const [a, b] = bodies();
    for (const player of [a, b]) expect(snowballCanStandInMap(player, lodge)).toBe(true);
    const gap = distance(a, b);
    expect(gap).toBeGreaterThanOrEqual(2 * SNOW_BODY_RADIUS - 2);
    frames.push({ tick: session.observe().tick, phase, commands: [firstCommand, secondCommand],
      bodies: [a, b].map(p => ({ ...world(p), normal: doorNormal(door, p), tangent: doorTangent(door, p) })),
      gap: gap / F });
  };

  expect(first.team).not.toBe(second.team);
  expect(door.width / F).toBe(36);
  for (let i = 0; i < 24; i++) step("head-on", { moveX: 1 }, { moveX: -1 });
  const [queuedFirst, queuedSecond] = bodies();
  expect(distance(queuedFirst, queuedSecond)).toBeLessThanOrEqual(2 * SNOW_BODY_RADIUS + 2);
  expect(frames[23].bodies).toEqual(frames[15].bodies);
  expect(doorNormal(door, queuedFirst)).toBeGreaterThan(0);
  expect(doorNormal(door, queuedSecond)).toBeLessThan(0);

  const firstLane = gatePoint(door, doorNormal(door, queuedFirst), 8);
  const secondLane = gatePoint(door, doorNormal(door, queuedSecond), -8);
  for (let i = 0; i < 12; i++) {
    const [a, b] = bodies();
    step("split", aimMove(a, firstLane), aimMove(b, secondLane));
  }
  for (let i = 0; i < 20; i++) step("pass", { moveX: 1 }, { moveX: -1 });
  const [passedFirst, passedSecond] = bodies();
  note({ kind: "opposing-door-pass", ...identity, opening: door.id, width: door.width / F,
    players: [first, second].map(p => ({ id: p.id, team: p.team, start: world(p) })), frames });
  expect(Math.abs(doorTangent(door, passedFirst) - 8)).toBeLessThan(1);
  expect(Math.abs(doorTangent(door, passedSecond) + 8)).toBeLessThan(1);
  expect(frames.some(frame => frame.phase === "pass" && frame.bodies[0].normal < frame.bodies[1].normal &&
    frame.bodies.every(body => Math.abs(body.normal) < jambClearance))).toBe(true);
  expect(doorNormal(door, passedFirst)).toBeLessThan(-jambClearance);
  expect(doorNormal(door, passedSecond)).toBeGreaterThan(jambClearance);
  expect(() => session.restore(session.capture())).not.toThrow();
});

describe.each(sports)("%s full-charge Lodge flight", sport => {
  const cases = lodge.openings.flatMap(door => [-1, 1].map(side => ({ door, side })));
  it.each(cases)("arcs through $door.id and strikes the adjacent wall from side $side", ({ door, side }) => {
    for (const blocked of [false, true]) {
      const offset = blocked ? (door.outward.x ? -32 : -36) : 0;
      const from = gatePoint(door, side * (blocked ? 34 : 22), offset - 6);
      const to = gatePoint(door, -side * 22, offset + 6);
      const session = duel(sport, from, to);
      const identity = sceneIdentity(session);
      const [thrower] = players(session);
      const target = players(session)[sport === "snowball" ? 1 : 2];
      const standingAim = heading(from, to);
      const step = (command: CommandFrame = {}) =>
        session.stepParticipants({ [thrower.id]: { ...command, aim: standingAim } });
      step({ strikePressed: true, strikeHeld: true });
      for (let i = 0; i < SNOWBALL_CHARGE_TICKS; i++) step({ strikeHeld: true });
      expect(players(session)[0].chargeTicks).toBe(SNOWBALL_CHARGE_TICKS);
      const releaseTick = session.observe().tick + 1;
      step({ strikeReleased: true });

      const flight = [];
      const events = session.drainEvents();
      const duration = snowballFlightTicks(SNOWBALL_STANDING_HEIGHT, SNOWBALL_CHARGE_TICKS);
      for (let i = 0; i < duration; i++) {
        step();
        events.push(...session.drainEvents());
        const state = session.observe();
        const shot = state.snowball?.shots.find(s => s.ownerId === thrower.id);
        const teamShot = state.dodge?.balls.find(b =>
          b.mode.passerId === thrower.id && b.mode.state === "hostile-flight");
        const ball = shot ?? teamShot?.physical;
        if (ball) {
          const spawnTick = shot?.spawnTick ?? teamShot!.mode.releaseTick;
          const age = state.tick - spawnTick;
          flight.push({ tick: state.tick, age, ...world(ball), normal: doorNormal(door, ball),
            z: snowballHeightAt(ball.z, duration, age) / F,
            charge: snowballChargeFromSpeed(ball.vx, ball.vy, shot ? RULES.hz : 1) });
        }
      }
      const thrown = events.find(e => e.type === (sport === "snowball" ? "snowball-throw" : "dodge-throw"));
      const hit = events.find(e => e.type === (sport === "snowball" ? "snowball-hit" : "dodge-ding"));
      const cover = events.find(e => e.coverId);
      note({ kind: "full-charge-arc", ...identity, opening: door.id, side, blocked,
        from: world(from), to: world(to), thrower: thrower.id, target: target.id, aim: standingAim,
        heldTicksAfterPress: SNOWBALL_CHARGE_TICKS, releaseTick, flight, events });
      expect(thrown).toMatchObject({ playerId: thrower.id, z: SNOWBALL_STANDING_HEIGHT });
      expect(flight.length).toBeGreaterThan(1);
      expect(flight.every(sample => sample.charge === SNOWBALL_CHARGE_TICKS)).toBe(true);
      expect(flight.at(-1)!.z).toBeGreaterThan(flight[0].z);
      if (blocked) {
        expect(cover?.coverId).toMatch(door.outward.x ? /^lodge\/west-/ : /^lodge\/south-/);
        expect(hit).toBeUndefined();
        expect(flight.every(sample => sample.normal * side > 0)).toBe(true);
      } else {
        expect(hit?.playerId).toBe(target.id);
        expect(cover).toBeUndefined();
        expect(flight.some(sample => sample.normal * side < 0)).toBe(true);
      }
    }
  });
});

it("replays both new maps with interleaved eight-bot sessions at 60 Hz", () => {
  const options = trialIds.flatMap(id => sports.map(sport => ({ id, sport, count: 8 })));
  const newRoom = ({ id, sport }: typeof options[number]) => {
    const session = createCryptballSession({ sportId: sport, snowballMap: getSnowballMap(id), seed });
    session.setParticipants([]);
    return session;
  };
  const rooms = options.map(newRoom);
  const hashes = rooms.map(() => createHash("sha256"));
  const throws = rooms.map(() => 0);
  const hits = rooms.map(() => 0);
  const tick = (room: Session) => {
    room.stepParticipants();
    return room.drainEvents();
  };
  for (let i = 0; i < 360; i++) {
    for (const room of rooms) tick(room);
  }
  const starting = rooms.map(room => room.capture());
  const replay = options.map(newRoom);
  for (const [i, replica] of replay.entries()) replica.restore(JSON.parse(JSON.stringify(starting[i])));
  for (let i = 0; i < 1080; i++) {
    for (const [j, room] of rooms.entries()) {
      const expected = tick(room);
      expect(tick(replay[j])).toEqual(expected);
      throws[j] += expected.filter(e => e.type === "snowball-throw" || e.type === "dodge-throw").length;
      hits[j] += expected.filter(e => e.type === "snowball-hit" || e.type === "dodge-ding").length;
      hashes[j].update(JSON.stringify(expected) + "\n");
      if (i % 120 === 119) {
        const saved = room.capture();
        expect(replay[j].capture()).toEqual(saved);
        hashes[j].update(JSON.stringify(saved) + "\n");
      }
    }
  }
  for (const [i, optionsForRoom] of options.entries()) {
    expect(throws[i]).toBeGreaterThan(0);
    expect(hits[i]).toBeGreaterThan(0);
    note({
      kind: "bot-replay", ...optionsForRoom, seed, firstTick: 360, lastTick: 1440,
      throws: throws[i], hits: hits[i], startHash: digest(starting[i]), replayHash: hashes[i].digest("hex"),
    });
  }
}, 20_000);
