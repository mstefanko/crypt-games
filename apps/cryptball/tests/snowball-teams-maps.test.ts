import { describe, expect, it } from "vitest";
import type { CommandFrame, SportId } from "../sim/contract";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { snowTeamBallLine } from "../sim/modes/crypt-dodge/snowball";
import { snowballContains } from "../sim/modes/snowball/boundary";
import { snowballCanStandInMap } from "../sim/modes/snowball/geometry";
import { compileSnowballMap, getSnowballMap, type CompiledSnowballMap } from "../sim/modes/snowball/maps";
import { SNOWBALL_STANDING_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const ids = ["yard", "expanded-yard", "c-lite"] as const;
const cabin = getSnowballMap("c-lite");
const rosters = [
  [7, 3, 5, 1],
  [7, 3, 0, 4, 6, 2],
  [7, 0, 4, 2, 6, 1, 5, 3],
].map(seats => seats.map(seat => `player-${seat}`));

function humanSession(map: CompiledSnowballMap, mode: "match" | "practice" = "practice", snowballActiveIds = rosters[0]) {
  const session = createCryptballSession({ sportId: "snowball-teams", mode, snowballMap: map, snowballActiveIds });
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  return session;
}

type Session = ReturnType<typeof humanSession>;

function step(session: Session, ticks: number, commands: Record<string, CommandFrame> = {}) {
  for (let i = 0; i < ticks; i++) session.stepParticipants(commands);
}

function throwBall(session: Session, id: string, aim: number) {
  session.stepParticipants({ [id]: { aim, strikePressed: true, strikeHeld: true } });
  session.stepParticipants({ [id]: { strikeReleased: true } });
  step(session, DODGE.throwTell);
}

function poses(session: Session) {
  return session.observe().players.map(({ id, x, y, heading }) => ({ id, x, y, heading }));
}

describe.each(ids)("Snowball Teams on %s", id => {
  const map = getSnowballMap(id);
  it.each(rosters.map(roster => ({ roster, count: roster.length / 2 })))(
    "starts and resets both $count-player sides by rank with stable seats", ({ roster, count }) => {
      const session = humanSession(map, "match", roster);
      const formations = map.teams[count]!;
      const expected = formations.flatMap((side, team) => roster.filter(seat => (Number(seat.slice(7)) >= 4 ? 1 : 0) === team)
        .sort().map((id, rank) => ({ id, ...side[rank], heading: team === 0 ? 0 : 128 })));
      expect(poses(session)).toEqual(expected);
      expect(session.observe().snowballMap).toEqual(map.identity);
      step(session, DODGE.countdown);
      step(session, 8, { [expected[0].id]: { moveX: 1 } });
      expect(poses(session)).not.toEqual(expected);

      const last = session.capture();
      last.state.remainingTicks = 1;
      last.state.dodge!.athletes[expected[count].id].lives--;
      session.restore(last);
      session.stepParticipants();
      expect(session.observe()).toMatchObject({ score: [1, 0], phase: "goal", snowballMap: map.identity });
      step(session, DODGE.roundPause + DODGE.countdown);
      expect(poses(session)).toEqual(expected);
      expect(session.observe().dodge).toMatchObject({ round: 2, humanOnly: true });
      expect(session.observe().dodge!.balls.map(b => b.mode.holderId)).toEqual(expected.map(p => p.id));
      expect(() => session.restore(session.capture())).not.toThrow();
    },
  );
});

it("interleaves Teams on all maps, Royale and plain Dodge against independent replays", () => {
  const start = ([sportId, map]: readonly [SportId, typeof ids[number]?]) => {
    const session = createCryptballSession({ sportId, snowballMap: map && getSnowballMap(map), seed: 205 });
    session.setParticipants([]);
    return session;
  };
  const settings = [
    ["snowball-teams", "yard"],
    ["snowball-teams", "expanded-yard"],
    ["snowball-teams", "c-lite"],
    ["snowball", "c-lite"],
    ["crypt-dodge"],
  ] as const;
  const rooms = settings.map(start);
  for (let tick = 0; tick < 420; tick++) {
    for (const room of rooms) room.stepParticipants();
  }
  const saved = rooms.map(room => room.capture());
  expect(saved[1].state.players).not.toEqual(saved[2].state.players);
  expect(() => rooms[1].restore(saved[2])).toThrow("differs from the session map");
  expect(rooms[1].capture()).toEqual(saved[1]);
  const replay = settings.map(start);
  for (const [i, room] of replay.entries()) {
    const reference = start(settings[i]);
    step(reference, 420);
    expect(reference.capture()).toEqual(saved[i]);
    expect(reference.drainEvents()).toEqual(rooms[i].drainEvents());
    room.restore(JSON.parse(JSON.stringify(saved[i])));
  }
  for (let tick = 0; tick < 600; tick++) {
    for (const room of rooms) room.stepParticipants();
  }
  for (const [i, room] of replay.entries()) {
    step(room, 600);
    expect(room.capture()).toEqual(rooms[i].capture());
    expect(room.drainEvents()).toEqual(rooms[i].drainEvents());
    expect(() => room.restore(room.capture())).not.toThrow();
  }
}, 20_000);

it.each([-1, 1])("restores the C-lite bank from world-Y approach %i with a held ball", direction => {
  const session = humanSession(cabin);
  const saved = session.capture();
  const player = saved.state.players[0];
  const { id, rect } = cabin.vaults[0];
  const startY = direction > 0 ? rect.y - 9 * F : rect.y + rect.height + 9 * F;
  const endY = direction > 0 ? rect.y + rect.height + 9 * F : rect.y - 9 * F;
  Object.assign(player, { x: rect.x + rect.width / 2, y: startY });
  session.restore(saved);
  session.stepParticipants({ [player.id]: { slide: true, moveY: direction } });
  step(session, 9);
  const crossing = session.capture();
  expect(crossing.state.players[0].traverse).toEqual({ id, startY });
  const replay = humanSession(cabin);
  replay.restore(JSON.parse(JSON.stringify(crossing)));
  const forged = structuredClone(crossing);
  forged.state.players[0].traverse!.id = "yard-mound";
  expect(() => replay.restore(forged)).toThrow("Invalid Snowball athlete supply");
  expect(replay.capture()).toEqual(crossing);
  for (const room of [session, replay]) room.drainEvents();
  for (let i = 0; i < 35; i++) {
    session.stepParticipants();
    replay.stepParticipants();
    expect(replay.capture()).toEqual(session.capture());
    expect(replay.drainEvents()).toEqual(session.drainEvents());
  }
  expect(replay.observe().players[0]).toMatchObject({ y: endY });
  expect(replay.observe().players[0].traverse).toBeUndefined();
});

it("steers a C-lite bot onto the directed vault mark and across the bank", () => {
  const session = createCryptballSession({ sportId: "snowball-teams", snowballMap: cabin, mode: "practice", seed: 7 });
  session.setParticipants(session.observe().players.slice(1).map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  const saved = session.capture();
  const [bot, ...humans] = saved.state.players;
  const { id, rect } = cabin.vaults[0];
  const center = rect.x + rect.width / 2;
  const startY = rect.y - 9 * F;
  Object.assign(bot, { x: center + 4 * F, y: startY });
  for (const [i, player] of humans.entries()) {
    Object.assign(player, i < 3
      ? { x: (160 + i * 20) * F, y: -105 * F }
      : { x: center + (i - 3) * 35 * F, y: 100 * F });
  }
  session.restore(saved);

  for (let tick = 0; tick < 80; tick++) {
    const before = session.observe().players[0];
    session.stepParticipants();
    if (session.observe().players[0].traverse) {
      expect(before).toMatchObject({ x: center, y: startY });
      expect(session.observe().players[0].traverse).toEqual({ id, startY });
      step(session, cabin.vaults[0].vault!.ticks - 1);
      expect(session.observe().players[0]).toMatchObject({ x: center, y: rect.y + rect.height + 9 * F });
      return;
    }
  }
  expect.fail("The C-lite bot did not start its directed vault within 80 ticks");
});

it("lands a C-lite knockout mid-vault and excludes the eliminated runner from later contacts after restore", () => {
  const session = humanSession(cabin);
  const saved = session.capture();
  const [thrower, followup, target, runner] = saved.state.players;
  const { id, rect } = cabin.vaults[0];
  const x = rect.x + rect.width / 2;
  const startY = rect.y - 9 * F;
  const endY = rect.y + rect.height + 9 * F;
  Object.assign(thrower, { x: x - 55 * F, y: -2 * F });
  Object.assign(followup, { x: x - 58 * F, y: endY });
  Object.assign(target, { x, y: startY });
  Object.assign(runner, { x: x - 23 * F, y: endY });
  saved.state.dodge!.athletes[target.id].lives = 1;
  session.restore(saved);
  throwBall(session, thrower.id, 0);
  session.stepParticipants({ [target.id]: { slide: true, moveY: 1 } });
  step(session, 7);
  const crossing = session.capture();
  expect(crossing.state.players[2].traverse).toEqual({ id, startY });
  const replay = humanSession(cabin);
  replay.restore(JSON.parse(JSON.stringify(crossing)));
  session.drainEvents();

  const resolve = (room: Session) => {
    for (let tick = 0; tick < 12; tick++) {
      const before = room.observe().players[2];
      room.stepParticipants();
      if (room.observe().dodge!.athletes[target.id].lives === 0) {
        expect(before.traverse).toEqual({ id, startY });
        expect(before.slideTicks).toBeGreaterThan(1);
        return;
      }
    }
    expect.fail("The first shot did not eliminate the active crosser");
  };
  for (const room of [session, replay]) {
    resolve(room);
    expect(room.observe().players[2]).toMatchObject({ x, y: endY, slideTicks: 0, slideRecovery: 0, vx: 0, vy: 0 });
    expect(room.observe().players[2].traverse).toBeUndefined();
    expect(room.observe().dodge!.balls.some(ball => ball.mode.holderId === target.id)).toBe(false);
  }
  expect(replay.capture()).toEqual(session.capture());
  const knockoutEvents = session.drainEvents();
  expect(knockoutEvents).toContainEqual(expect.objectContaining({ type: "dodge-out", playerId: target.id }));
  expect(replay.drainEvents()).toEqual(knockoutEvents);
  replay.restore(JSON.parse(JSON.stringify(session.capture())));

  for (const room of [session, replay]) {
    step(room, 26, { [runner.id]: { moveX: 1 }, [target.id]: { moveX: -1, slide: true } });
    expect(room.observe().players[3].x).toBeGreaterThan(x + SNOW_BODY_RADIUS);
    throwBall(room, followup.id, 0);
    step(room, 28);
    expect(room.observe().players[2]).toMatchObject({ x, y: endY });
    expect(room.observe().dodge!.athletes[runner.id].lives).toBe(DODGE.lives - 1);
  }
  const followupEvents = session.drainEvents();
  expect(followupEvents.filter(e => e.type === "dodge-ding").map(e => e.playerId)).toEqual([runner.id]);
  expect(replay.drainEvents()).toEqual(followupEvents);
  expect(replay.capture()).toEqual(session.capture());
});

it("lands a crossing at round end and restores the resocketed ball", () => {
  const session = humanSession(cabin, "match");
  step(session, DODGE.countdown);
  const saved = session.capture();
  const { rect } = cabin.vaults[0];
  const player = saved.state.players[0];
  Object.assign(player, { x: rect.x + rect.width / 2, y: rect.y - 9 * F });
  saved.state.remainingTicks = 2;
  saved.state.dodge!.athletes[saved.state.players[2].id].lives--;
  session.restore(saved);
  session.stepParticipants({ [player.id]: { slide: true, moveY: 1 } });
  expect(session.observe().players[0].traverse).toBeDefined();
  session.stepParticipants();
  expect(session.getPhase()).toBe("goal");
  expect(session.observe().players[0]).toMatchObject({ y: rect.y + rect.height + 9 * F });
  expect(session.observe().players[0].traverse).toBeUndefined();
  expect(() => session.restore(session.capture())).not.toThrow();
});

it("separates opposing bodies against the C-lite cabin wall without pushing either through it", () => {
  const session = humanSession(cabin);
  const saved = session.capture();
  const [west, , east] = saved.state.players;
  const { rect } = cabin.blockers.find(b => b.id === "cabin/west")!;
  Object.assign(west, { x: rect.x - SNOW_BODY_RADIUS - 1, y: 30 * F });
  Object.assign(east, { x: west.x - 5 * F, y: west.y });
  session.restore(saved);
  step(session, 12, { [west.id]: { moveX: 1 }, [east.id]: { moveX: 1 } });
  step(session, 12);
  const { players } = session.observe();
  expect(players[0].x).toBeLessThanOrEqual(rect.x - SNOW_BODY_RADIUS);
  expect(players[0].x - players[2].x).toBeGreaterThanOrEqual(2 * SNOW_BODY_RADIUS - 2);
  for (const player of players) expect(snowballCanStandInMap(player, cabin)).toBe(true);
  expect(() => session.restore(session.capture())).not.toThrow();
});

it.each([-1, 1])("uses the C-lite door and wall for shots from world-Y side %i", side => {
  for (const x of [0, 44]) {
    const session = humanSession(cabin);
    const saved = session.capture();
    const [thrower, , target] = saved.state.players;
    Object.assign(thrower, { x: x * F, y: side * 70 * F });
    Object.assign(target, { x: 0, y: side * 20 * F });
    const cover = side < 0 ? "cabin/north-right" : "cabin/south-right";
    expect(snowTeamBallLine(thrower, { x: thrower.x, y: target.y }, SNOWBALL_STANDING_HEIGHT, cabin)?.id)
      .toBe(x === 0 ? undefined : cover);
    session.restore(saved);
    throwBall(session, thrower.id, side < 0 ? 64 : 192);
    const launched = session.capture();
    expect(launched.state.dodge!.balls.some(b => b.mode.state === "hostile-flight")).toBe(true);
    session.restore(JSON.parse(JSON.stringify(launched)));
    step(session, 18);
    const events = session.drainEvents();
    if (x === 0) {
      expect(events).toContainEqual(expect.objectContaining({ type: "dodge-ding", playerId: target.id }));
      expect(session.observe().players[2].staggerTicks).toBeGreaterThan(0);
    } else {
      expect(events).toContainEqual(expect.objectContaining({ type: "snow-cover-hit", coverId: cover }));
      expect(session.observe().dodge!.athletes[target.id].lives).toBe(DODGE.lives);
    }
    expect(() => session.restore(session.capture())).not.toThrow();
  }
});

it("eliminates a runner in the expanded clearing and keeps a legal restore pose", () => {
  const map = getSnowballMap("expanded-yard");
  const session = humanSession(map);
  const saved = session.capture();
  const [thrower, , target] = saved.state.players;
  Object.assign(thrower, { x: -110 * F, y: 115 * F });
  Object.assign(target, { x: -80 * F, y: 115 * F });
  saved.state.dodge!.athletes[target.id].lives = 1;
  session.restore(saved);
  throwBall(session, thrower.id, 0);
  step(session, 16);
  expect(session.observe().dodge!.athletes[target.id].lives).toBe(0);
  expect(session.observe().players[2]).toMatchObject({ x: target.x, y: target.y });
  expect(() => session.restore(session.capture())).not.toThrow();
});

it("restores a ball beyond Yard and splats it on Expanded Yard's wall", () => {
  const map = getSnowballMap("expanded-yard");
  const session = humanSession(map);
  const saved = session.capture();
  const player = saved.state.players[0];
  Object.assign(player, { x: 283 * F, y: 110 * F });
  session.restore(saved);
  throwBall(session, player.id, 0);
  const launched = session.capture();
  expect(launched.state.dodge!.balls[0].mode.state).toBe("hostile-flight");
  expect(launched.state.ball.x).toBe(294 * F);
  expect(snowballContains(launched.state.ball, SNOW_SHOT_RADIUS, false, getSnowballMap("yard"))).toBe(false);
  session.restore(JSON.parse(JSON.stringify(launched)));
  step(session, 5);
  expect(session.drainEvents()).toContainEqual(expect.objectContaining({
    type: "snow-splat", contact: "wall", x: map.bounds.halfLength - SNOW_SHOT_RADIUS, y: player.y,
  }));
});

it("rejects unsupported rotations, illegal team starts, and incompatible checkpoint pins", () => {
  const document = JSON.parse(cabin.canonicalDocument);
  const bank = document.placements.find((placement: { id: string }) => placement.id === "outer-bank");
  bank.turn = 1;
  expect(() => compileSnowballMap(document)).toThrow("vaults require");
  bank.turn = 2;
  document.teams[2][0][0] = { x: -132, y: 0 };
  expect(() => compileSnowballMap(document)).toThrow("illegal or overlapping spawn");
  document.teams[2][0][0] = { x: 390, y: -160 };
  expect(() => compileSnowballMap(document)).toThrow("opposing sides");
  const session = humanSession(cabin, "match");
  const saved = session.capture();
  for (const version of [24, 27, 28]) {
    expect(() => session.restore({ ...saved, version })).toThrow("Incompatible Snowball checkpoint map");
  }
  for (const snowballMap of [undefined, { ...cabin.identity, digest: "0".repeat(64) }]) {
    expect(() => session.restore({ ...saved, state: { ...saved.state, snowballMap } })).toThrow("Snowball map identity");
  }
  const invalid = structuredClone(saved);
  Object.assign(invalid.state.players[0], { x: -66 * F, y: 0 });
  expect(() => session.restore(invalid)).toThrow("Invalid Snowball athlete position");
  const embeddedBall = structuredClone(saved);
  Object.assign(embeddedBall.state.ball, { x: -66 * F, y: 0 });
  Object.assign(embeddedBall.state.dodge!.balls[0].physical, embeddedBall.state.ball);
  expect(() => session.restore(embeddedBall)).toThrow("Invalid Snowball physics");
  expect(session.capture()).toEqual(saved);
});
