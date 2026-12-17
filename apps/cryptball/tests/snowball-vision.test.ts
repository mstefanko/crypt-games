import { describe, expect, it } from "vitest";
import { dodgeAI, resetDodge } from "../sim/modes/crypt-dodge";
import { snowballBot } from "../sim/modes/snowball/ai";
import { snowballCanStandInMap, type Point } from "../sim/modes/snowball/geometry";
import { SNOWBALL_HEALTH, SNOW_BODY_RADIUS } from "../sim/modes/snowball/spec";
import {
  SNOWBALL_LAST_SEEN_TICKS, snowballActorVisible,
} from "../sim/modes/snowball/vision";
import { createCryptballSession, getSnowballMap, type State } from "../sim/session";
import { FIXED as F } from "../sim/rules";

const lodge = getSnowballMap("lantern-lodge");
const point = (x: number, y: number) => ({ x: x * F, y: y * F });
const atDoor = (id: string, distance: number, offset = 0) => {
  const { center, outward } = lodge.openings.find(door => door.id === `lodge/${id}-door`)!;
  return {
    x: center.x + F * (distance * outward.x + offset * outward.y),
    y: center.y + F * (distance * outward.y - offset * outward.x),
  };
};
const sports = ["snowball", "snowball-teams"] as const;
type Sport = typeof sports[number];

function session(sportId: Sport, snowballConcealment = true) {
  return createCryptballSession({ sportId, snowballConcealment, snowballMap: lodge, mode: "practice", seed: 7 });
}
function place(state: State, id: string, position: Point) {
  expect(snowballCanStandInMap(position, lodge)).toBe(true);
  return Object.assign(state.players.find(p => p.id === id)!, position);
}
const sees = snowballActorVisible;

describe("Lodge actor sight", () => {
  it.each(["west", "south"])("uses the %s aperture and its opaque jambs", door => {
    const { state } = session("snowball").capture();
    const viewer = place(state, "player-0", atDoor(door, -18));
    const actor = place(state, "player-1", atDoor(door, 18));
    expect(sees(state, viewer.id, actor.id)).toBe(true);
    expect(sees(state, actor.id, viewer.id)).toBe(true);
    Object.assign(viewer, atDoor(door, -21, -28));
    Object.assign(actor, atDoor(door, 21, -28));
    expect(sees(state, viewer.id, actor.id)).toBe(false);
    viewer.heading = (viewer.heading + 128) % 256;
    expect(sees(state, viewer.id, actor.id)).toBe(false);
    expect(sees(state, viewer.id, viewer.id)).toBe(true);
    expect(sees({ ...state, snowballConcealment: undefined }, viewer.id, actor.id)).toBe(true);
  });

  it("clips a ray through both apertures and blocks an adjacent route through the shell", () => {
    const { state } = session("snowball").capture();
    const west = place(state, "player-0", point(-155, -50));
    const south = place(state, "player-1", point(-47, 23));
    expect(sees(state, west.id, south.id)).toBe(true);
    place(state, south.id, point(-16, 29));
    expect(sees(state, west.id, south.id)).toBe(false);
  });

  it("can see over a low sled while standing and loses sight behind it when both duck", () => {
    const { state } = session("snowball").capture();
    const north = place(state, "player-0", point(56, 26));
    const south = place(state, "player-1", point(56, 74));
    expect(sees(state, north.id, south.id)).toBe(true);
    state.snowball!.athletes[north.id].ducking = state.snowball!.athletes[south.id].ducking = true;
    expect(sees(state, north.id, south.id)).toBe(false);
  });

  it("keeps teammate markers but gives each viewer their own enemy sight", () => {
    const { state } = session("snowball-teams").capture();
    const outside = place(state, "player-0", atDoor("west", 22, -28));
    const inside = place(state, "player-1", atDoor("west", -16, -28));
    const rival = place(state, "player-4", atDoor("west", -16, -12));
    expect(sees(state, outside.id, inside.id)).toBe(true);
    expect(sees(state, inside.id, rival.id)).toBe(true);
    expect(sees(state, outside.id, rival.id)).toBe(false);
    expect(sees(state, "observer", rival.id)).toBe(false);
  });
});

describe.each(sports)("%s concealment authority", sport => {
  const botId = "player-0", rivalId = sport === "snowball" ? "player-1" : "player-4";
  const parkedAt = point(-118, -70);
  const seenAt = atDoor("west", 18);
  const westSide = atDoor("west", -20);

  function age(room: ReturnType<typeof session>, leaveBot = true) {
    room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    for (let i = 0; i < 170; i++) room.stepParticipants();
    if (leaveBot) room.setParticipants(room.observe().players.filter(p => p.id !== botId)
      .map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  }

  function botCommand(state: State) {
    if (sport === "snowball") return snowballBot(state, state.players[0], lodge);
    return dodgeAI(state, new Map(state.players.filter(p => p.id !== botId)
      .map(p => [p.id, {}]))).get(botId)!;
  }

  it("does not react to two hidden paths and reacquires a rival through the opening", () => {
    const room = session(sport);
    age(room);
    const { state } = room.capture();
    place(state, botId, westSide);
    if (state.dodge) place(state, "player-1", atDoor("west", 0));
    const sighting = { ...seenAt, tick: state.tick };
    state.snowballConcealment!.lastSeen[botId] = { [rivalId]: sighting };
    for (const door of ["west", "south"]) {
      const offsets = door === "west" ? [-44, -42, -40] : [36, 38, 40];
      for (const offset of offsets) {
        const hiddenA = structuredClone(state), hiddenB = structuredClone(state);
        const positionA = atDoor(door, 19, offset);
        const positionB = atDoor(door, 24, offset - 4);
        place(hiddenA, rivalId, positionA);
        place(hiddenB, rivalId, positionB).immunityTicks = 20;
        if (hiddenB.snowball) hiddenB.snowball.athletes[rivalId].ducking = true;
        else hiddenB.dodge!.athletes[rivalId].ducking = true;
        expect(sees(hiddenA, botId, rivalId), `${door} offset ${offset}`).toBe(false);
        expect(sees(hiddenB, botId, rivalId), `${door} offset ${offset - 4}`).toBe(false);
        const pursuit = botCommand(hiddenA);
        expect(pursuit).toEqual(botCommand(hiddenB));
        expect(hiddenA.snowballConcealment!.lastSeen[botId]).toEqual({ [rivalId]: sighting });
        expect(hiddenA.snowballConcealment).toEqual(hiddenB.snowballConcealment);
        hiddenA.snowballConcealment!.lastSeen = {};
        hiddenB.snowballConcealment!.lastSeen = {};
        const search = botCommand(hiddenA);
        expect(search).not.toEqual(pursuit);
        expect(search).toEqual(botCommand(hiddenB));
        if (hiddenA.snowball) {
          hiddenA.snowball.athletes[botId].phase = hiddenB.snowball!.athletes[botId].phase = "empty";
        } else {
          hiddenA.dodge!.balls = hiddenA.dodge!.balls.filter(ball => ball.mode.holderId !== botId);
          hiddenB.dodge!.balls = hiddenB.dodge!.balls.filter(ball => ball.mode.holderId !== botId);
        }
        expect(botCommand(hiddenA)).toEqual(botCommand(hiddenB));
      }
    }
    const visible = place(state, rivalId, atDoor("west", 24, 3));
    state.tick++;
    expect(sees(state, botId, rivalId)).toBe(true);
    botCommand(state);
    expect(state.snowballConcealment!.lastSeen[botId][rivalId])
      .toEqual({ x: visible.x, y: visible.y, tick: state.tick });
  });

  it.each([true, false])("ignores two moving hidden paths with visible rivals (loaded=%s)", loaded => {
    const other = sport === "snowball" ? "player-2" : "player-5";
    const second = sport === "snowball" ? "player-3" : "player-6";
    const make = (x: number) => {
      const room = session(sport);
      age(room);
      const saved = room.capture();
      const parked = [atDoor("west", 25, -41), point(-177, -113), point(-193, -113),
        point(-209, -113), point(-225, -113), point(-241, -113), point(-257, -113)];
      saved.state.players.filter(p => p.id !== botId).forEach((p, i) => place(saved.state, p.id, parked[i]));
      place(saved.state, botId, point(-118, -54));
      place(saved.state, rivalId, point(x, -113));
      place(saved.state, other, point(-152, -46));
      place(saved.state, second, point(-172, -46));
      if (saved.state.dodge) place(saved.state, "player-1", point(-130, -46));
      if (!loaded) {
        if (saved.state.snowball) {
          saved.state.snowball.athletes[botId].phase = "empty";
        } else {
          const dodge = saved.state.dodge!;
          dodge.balls = dodge.balls.filter(ball => ball.mode.holderId !== botId);
          const primary = dodge.balls[0];
          dodge.ball = structuredClone(primary.mode);
          saved.state.ball = structuredClone(primary.physical);
          saved.state.possessionId = primary.mode.holderId;
        }
      }
      room.restore(saved);
      return room;
    };
    const a = make(-267), b = make(-283);
    const view = (state: State) => ({
      player: state.players.find(p => p.id === botId),
      athlete: (state.snowball ?? state.dodge)!.athletes[botId],
      memory: state.snowballConcealment!.lastSeen[botId],
    });
    for (let i = 0; i < 8; i++) {
      const left = a.capture().state, right = b.capture().state;
      for (const state of [left, right]) {
        expect(sees(state, botId, rivalId)).toBe(false);
        expect(sees(state, botId, other)).toBe(true);
        expect(sees(state, botId, second)).toBe(true);
      }
      const hidden = (right.snowball ?? right.dodge)!.athletes[rivalId];
      hidden.ducking = true;
      right.players.find(p => p.id === rivalId)!.immunityTicks = 32;
      const command = botCommand(left);
      expect(command).toEqual(botCommand(right));
      if (!i) {
        if (loaded) expect(command.aim ?? command.waypoint).toBeDefined();
        else expect(command.pack || command.strikePressed).toBe(true);
      }
      expect(view(left)).toEqual(view(right));
      a.stepParticipants({ [rivalId]: { moveY: 1, sprintHeld: true } });
      b.stepParticipants({ [rivalId]: { moveX: -1, sprintHeld: true } });
      expect(view(a.capture().state)).toEqual(view(b.capture().state));
    }
    expect(a.observe().players.find(p => p.id === rivalId)!.y).toBeGreaterThan(-113 * F);
    expect(b.observe().players.find(p => p.id === rivalId)!.x).toBeLessThan(-283 * F);
  });

  it("keeps a real mid-vault sighting through checkpoint restore", () => {
    const room = session(sport);
    age(room);
    const saved = room.capture();
    const drift = lodge.vaults.find(({ id }) => id === "east-drift")!;
    const x = (drift.rect.x + drift.rect.width / 2) / F;
    const y = drift.rect.y / F;
    place(saved.state, rivalId, point(x, y - 12));
    place(saved.state, botId, point(x, y - 34));
    room.restore(saved);
    room.stepParticipants({ [rivalId]: { moveY: 1, slide: true } });
    expect(room.observe().players.find(p => p.id === rivalId)!.traverse?.id).toBe(drift.id);
    for (let i = 0; i < 24; i++) {
      room.stepParticipants();
      const captured = room.capture();
      const memory = captured.state.snowballConcealment!.lastSeen[botId]?.[rivalId];
      if (!memory || snowballCanStandInMap(memory, lodge)) continue;
      const replica = session(sport);
      replica.restore(JSON.parse(JSON.stringify(captured)));
      expect(replica.capture()).toEqual(captured);
      return;
    }
    throw Error("Expected a sighting inside the vault footprint");
  });

  it("rejects sightings before the start of live match play", () => {
    const room = createCryptballSession({ sportId: sport, snowballMap: lodge, snowballConcealment: true });
    room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (room.observe().phase !== "play") room.stepParticipants();
    const countdownEnd = room.observe().tick;
    room.stepParticipants();
    const saved = room.capture();
    const withSight = (tick: number) => {
      const fork = structuredClone(saved);
      fork.state.snowballConcealment!.lastSeen[botId] = { [rivalId]: { ...seenAt, tick } };
      return fork;
    };
    expect(() => room.restore(withSight(countdownEnd))).toThrow("Invalid Snowball concealment checkpoint");
    expect(room.capture()).toEqual(saved);
    expect(() => room.restore(withSight(countdownEnd + 1))).not.toThrow();
  });

  it("moves between public landmarks from a checkpoint with no sight or memory", () => {
    const room = session(sport);
    age(room);
    const saved = room.capture();
    place(saved.state, botId, point(-118, -54));
    saved.state.players.filter(p => p.id !== botId)
      .forEach((p, i) => place(saved.state, p.id, point(-165 - i * 19, -113)));
    const observer = saved.state.players[0];
    expect(saved.state.players.filter(p => p !== observer && (!saved.state.dodge || p.team !== observer.team))
      .every(p => !sees(saved.state, observer.id, p.id))).toBe(true);
    expect(saved.state.snowballConcealment!.lastSeen).toEqual({});
    room.restore(saved);
    const replica = session(sport);
    replica.restore(JSON.parse(JSON.stringify(saved)));
    for (let i = 0; i < 20; i++) {
      room.stepParticipants();
      replica.stepParticipants();
      expect(replica.capture()).toEqual(room.capture());
      expect(replica.drainEvents()).toEqual(room.drainEvents());
    }
    expect(room.observe().players[0].distance).toBeGreaterThan(observer.distance + 8 * F);
  });

  it("restores and predicts the same commands, sightings, and events", () => {
    const room = session(sport);
    age(room);
    const saved = room.capture();
    place(saved.state, botId, westSide);
    place(saved.state, rivalId, seenAt);
    room.restore(saved);
    room.drainEvents();
    room.stepParticipants();
    const prior = room.capture();
    expect(prior.state.snowballConcealment!.lastSeen[botId][rivalId]).toBeDefined();
    const replica = session(sport);
    replica.restore(JSON.parse(JSON.stringify(prior)));
    room.drainEvents();
    for (let i = 0; i < 100; i++) {
      const commands = { [rivalId]: { moveY: i < 38 ? -1 : 1, sprintHeld: i % 7 !== 0 } };
      room.stepParticipants(commands);
      replica.stepParticipants(commands);
      expect(replica.capture()).toEqual(room.capture());
      expect(replica.drainEvents()).toEqual(room.drainEvents());
    }
  });

  it("expires exactly 150 ticks after last sight, including during human control", () => {
    const room = session(sport);
    age(room, false);
    const saved = room.capture();
    place(saved.state, botId, parkedAt);
    place(saved.state, rivalId, point(-150, -80));
    saved.state.snowballConcealment!.lastSeen[botId] = {
      [rivalId]: { ...seenAt, tick: saved.state.tick - SNOWBALL_LAST_SEEN_TICKS + 2 },
    };
    room.restore(saved);
    room.stepParticipants();
    expect(room.observe().snowballConcealment!.lastSeen[botId][rivalId]).toBeDefined();
    room.stepParticipants();
    expect(room.observe().snowballConcealment!.lastSeen).toEqual({});
  });

  it("clears both sides of an eliminated player's memory and preserves other sightings", () => {
    const room = session(sport);
    age(room, false);
    const saved = room.capture();
    const attacker = place(saved.state, botId, point(130, -20));
    const defender = place(saved.state, rivalId, point(173, -20));
    const witness = saved.state.players.find(p => p.id === "player-2")!;
    const other = saved.state.players.find(p => p.id === "player-5")!;
    if (saved.state.snowball) {
      saved.state.snowball.athletes[rivalId].health = 1;
      saved.state.snowball.athletes[botId].hits = SNOWBALL_HEALTH - 1;
    } else saved.state.dodge!.athletes[rivalId].lives = 1;
    const remember = ({ x, y }: Point) => ({ x, y, tick: saved.state.tick });
    saved.state.snowballConcealment!.lastSeen = {
      [botId]: { [rivalId]: remember(defender) },
      [rivalId]: { [botId]: remember(attacker) },
      [witness.id]: { [other.id]: remember(other) },
    };
    room.restore(saved);
    room.stepParticipants({ [botId]: { aim: 0, strikePressed: true, strikeHeld: true } });
    for (let i = 0; i < 16; i++) room.stepParticipants({ [botId]: { aim: 0, strikeHeld: true } });
    room.stepParticipants({ [botId]: { aim: 0, strikeReleased: true } });
    for (let i = 0; i < 40; i++) room.stepParticipants();
    expect(room.drainEvents()).toContainEqual(expect.objectContaining({
      type: sport === "snowball" ? "snowball-eliminated" : "dodge-out", playerId: rivalId,
    }));
    expect(room.observe().snowballConcealment!.lastSeen).toEqual({ [witness.id]: { [other.id]: remember(other) } });
    expect(() => room.restore(room.capture())).not.toThrow();
  });

  it("blocks mode-crossing restores and malformed memories atomically", () => {
    const room = session(sport);
    const stock = session(sport, false);
    age(room);
    const saved = room.capture();
    expect(saved.version).toBe(29);
    expect(stock.capture().state).not.toHaveProperty("snowballConcealment");
    expect(stock.observe()).not.toHaveProperty("snowballConcealment");
    expect(() => stock.restore(saved)).toThrow("differs from the session rules");
    expect(() => room.restore(stock.capture())).toThrow("differs from the session rules");
    const validSighting = { ...seenAt, tick: saved.state.tick };
    const wall = lodge.blockers.find(({ id }) => id === "lodge/east")!.rect;
    const wallCenter = { x: wall.x + wall.width / 2, y: wall.y + wall.height / 2 };
    const noBodyClearance = { x: wall.x - SNOW_BODY_RADIUS / 2, y: wallCenter.y };
    for (const lastSeen of [
      null, { bot: { [rivalId]: validSighting } }, { [botId]: {} },
      { [botId]: { [botId]: validSighting } },
      { [botId]: { [rivalId]: { ...validSighting, x: Infinity } } },
      { [botId]: { [rivalId]: { ...validSighting, y: 1e6 } } },
      { [botId]: { [rivalId]: { ...validSighting, tick: saved.state.tick + 1 } } },
      { [botId]: { [rivalId]: { ...validSighting, tick: saved.state.tick - 150 } } },
      { [botId]: { [rivalId]: { ...validSighting, vx: 0 } } },
      { [botId]: { [rivalId]: { ...validSighting, ...wallCenter } } },
      { [botId]: { [rivalId]: { ...validSighting, ...noBodyClearance } } },
      { [botId]: { [rivalId]: { ...validSighting, ...point(299, 0) } } },
    ]) {
      const malformed = { ...saved, state: { ...saved.state, snowballConcealment: { lastSeen } } };
      expect(() => room.restore(malformed)).toThrow(/Invalid (Snowball concealment checkpoint|checkpoint number)/);
      expect(room.capture()).toEqual(saved);
    }
    if (saved.state.dodge) {
      saved.state.snowballConcealment!.lastSeen = { [botId]: { [rivalId]: validSighting } };
      resetDodge(saved.state);
      expect(saved.state.snowballConcealment!.lastSeen).toEqual({});
    }
  });
});

it("rejects the local sight flag outside supported Snowball maps", () => {
  for (const sportId of ["snowball", "snowball-teams", "cryptball"] as const) {
    expect(() => createCryptballSession({ sportId, snowballConcealment: true })).toThrow("requires Lantern Lodge or Timber Pass");
  }
});

it.each(sports)("completes an eight-bot D match with meaningful contact in %s", sportId => {
  const room = createCryptballSession({ sportId, snowballMap: lodge, snowballConcealment: true, seed: 208 });
  room.setParticipants([]);
  const teams = sportId === "snowball-teams";
  const events = new Map<string, number>();
  const attackers = new Set<string>();
  for (let i = 0; i < 4000 && room.observe().phase !== "results"; i++) {
    room.stepParticipants();
    for (const { type, playerId } of room.drainEvents()) {
      events.set(type, (events.get(type) ?? 0) + 1);
      if (type === (teams ? "dodge-throw" : "snowball-throw")) attackers.add(playerId!);
    }
  }
  const result = room.observe();
  expect(result.players).toHaveLength(8);
  expect(result.players.every(p => p.distance > 25 * F)).toBe(true);
  expect(attackers.size).toBeGreaterThanOrEqual(6);
  expect(events.get(teams ? "dodge-out" : "snowball-hit")).toBeGreaterThanOrEqual(8);
  expect(result.phase).toBe("results");
  if (teams) expect(Math.max(...result.score)).toBe(2);
  else expect(result.snowball!.finishReason).toBe("survivor");
}, 15_000);

describe("Snowball Teams concealment aim", () => {
  const botId = "player-0", hiddenId = "player-4", visibleId = "player-5";

  function make() {
    const room = session("snowball-teams");
    room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    return room;
  }

  function command(state: State) {
    return dodgeAI(state, new Map(state.players.filter(p => p.id !== botId)
      .map(p => [p.id, {}]))).get(botId)!;
  }

  it("varies aim across public time windows while ignoring a hidden rival's throws", () => {
    const baseline = make();
    for (let i = 0; i < 170; i++) baseline.stepParticipants();
    const saved = baseline.capture();
    place(saved.state, botId, point(-118, -54));
    place(saved.state, hiddenId, point(-267, -113));
    place(saved.state, visibleId, point(-152, -46));
    place(saved.state, "player-1", point(-130, -46));
    place(saved.state, "player-2", point(-177, -113));
    place(saved.state, "player-3", point(-193, -113));
    place(saved.state, "player-6", point(-209, -113));
    place(saved.state, "player-7", point(-225, -113));
    baseline.restore(saved);
    const hiddenThrower = make();
    hiddenThrower.restore(JSON.parse(JSON.stringify(saved)));
    const aims = new Set<number>();
    let throws = 0, activeShots = 0, changedSerial = false;
    for (let i = 0; i < 360; i++) {
      baseline.stepParticipants();
      const input = i % 90 === 0 ? { aim: 128, strikePressed: true, strikeHeld: true }
        : i % 90 === 1 ? { aim: 128, strikeReleased: true } : { pack: true };
      hiddenThrower.stepParticipants({ [hiddenId]: input });
      throws += hiddenThrower.drainEvents().filter(e => e.type === "dodge-throw" && e.playerId === hiddenId).length;
      const left = baseline.capture().state, right = hiddenThrower.capture().state;
      for (const state of [left, right]) {
        expect(sees(state, botId, hiddenId)).toBe(false);
        expect(sees(state, botId, visibleId)).toBe(true);
      }
      changedSerial ||= left.dodge!.throwSerial !== right.dodge!.throwSerial;
      if (right.dodge!.balls.some(b => b.mode.state === "hostile-flight" && b.mode.passerId === hiddenId)) activeShots++;
      const leftCommand = command(left);
      expect(leftCommand.aim).toBeDefined();
      aims.add(leftCommand.aim!);
      expect(command(right)).toEqual(leftCommand);
      expect(right.snowballConcealment!.lastSeen[botId]).toEqual(left.snowballConcealment!.lastSeen[botId]);
    }
    expect(throws).toBeGreaterThan(1);
    expect(activeShots).toBeGreaterThan(0);
    expect(changedSerial).toBe(true);
    expect(aims.size).toBeGreaterThan(1);
  });
});
