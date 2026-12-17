import { describe, expect, it } from "vitest";
import type { Checkpoint, CommandFrame } from "../sim/contract";
import { dodgeAI } from "../sim/modes/crypt-dodge";
import { snowballCanStand, snowballTraversalClear } from "../sim/modes/snowball/geometry";
import { advanceSnowballDive, moveSnowballTraversal, snowballTraversal, snowballTraversalTicks, startSnowballTraversal } from "../sim/modes/snowball/movement";
import { SNOW_COVER, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const crossingIds = ["yard-mound", "yard-crib", "yard-shed"] as const;
const sports = ["snowball", "snowball-teams"] as const;

function bank(id: typeof crossingIds[number], direction: number, runIn = 4) {
  const prop = SNOW_COVER.find(cover => cover.id === id)!;
  return { x: prop.x * F, y: (prop.y - (prop.depth / 2 + 7 + runIn) * direction) * F };
}

function fixture(sportId: typeof sports[number], mode: "practice" | "match" = "practice") {
  const snowballActiveIds = ["player-0", "player-1", "player-4", "player-5"];
  const options = { sportId, mode, snowballActiveIds };
  const sim = createCryptballSession(options);
  const participants = sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
  sim.setParticipants(participants);
  while (sim.getPhase() === "ready") sim.stepParticipants();
  return { sim, options, participants };
}

const actor = "player-0", opponent = "player-4";

function player(saved: Checkpoint, id = actor) {
  return saved.state.players.find(p => p.id === id)!;
}

function place(sim: ReturnType<typeof fixture>["sim"], id: string, x: number, y: number) {
  const checkpoint = sim.capture();
  Object.assign(player(checkpoint, id), { x, y });
  sim.restore(checkpoint);
}

describe("Snowball traversal approaches", () => {
  it("excludes the crossed prop and blocks a neighboring tangency or an out-of-bounds landing", () => {
    const x = -138 * F;
    const start = { x, y: 60 * F };
    expect(snowballTraversalClear(start, { x, y: -10 * F + 1 }, "yard-mound")).toBe(true);
    expect(snowballTraversalClear(start, { x, y: -10 * F + 1 }, "yard-crib")).toBe(false);
    expect(snowballTraversalClear(start, { x, y: -10 * F }, "yard-mound")).toBe(false);
    expect(snowballTraversalClear(start, { x, y: 87 * F + 1 }, "yard-mound")).toBe(false);
  });

  it.each(crossingIds)("preserves the pose and distance for one or four substeps across %s", id => {
    for (const direction of [-1, 1]) {
      const { sim } = fixture("snowball-teams");
      const origin = bank(id, direction, 4.125);
      const path = snowballTraversal(origin, 0, direction)!;
      const one = Object.assign(player(sim.capture()), origin);
      const four = structuredClone(one);
      startSnowballTraversal(one, sim.getTick(), path);
      startSnowballTraversal(four, sim.getTick(), path);
      for (let tick = 0; tick < path.ticks + 10; tick++) {
        moveSnowballTraversal(one);
        for (let step = 1; step <= 4; step++) moveSnowballTraversal(four, step, 4);
        advanceSnowballDive(one);
        advanceSnowballDive(four);
        expect(four).toEqual(one);
      }
      expect(one.y).toBe(path.endY);
      expect(one.traverse).toBeUndefined();
    }
  });

  it.each(crossingIds)("accepts both faces of %s through the full run-in and rejects glancing approaches", id => {
    for (const direction of [-1, 1]) {
      for (const runIn of [0, 4, 16]) {
        const origin = bank(id, direction, runIn);
        const path = snowballTraversal(origin, 0.55, direction)!;
        expect(path).toMatchObject({ id, startY: origin.y, ticks: snowballTraversalTicks(id) });
        expect(Math.sign(path.endY - origin.y)).toBe(direction);
        expect(snowballCanStand({ x: origin.x, y: path.endY })).toBe(true);
        for (const [x, y] of [[0, 0], [0, -direction], [1, 0], [0.60, direction], [0, 0.1 * direction]])
          expect(snowballTraversal(origin, x, y)).toBeNull();
      }
      expect(snowballTraversal(bank(id, direction, 16.01), 0, direction)).toBeNull();
      const origin = bank(id, direction);
      const prop = SNOW_COVER.find(cover => cover.id === id)!;
      const outsideInset = id === "yard-shed" ? 8 : prop.width / 2 - 6;
      expect(snowballTraversal({ x: origin.x + outsideInset * F, y: origin.y }, 0, direction)).toBeNull();
    }
  });
});

for (const sport of sports) describe(`${sport} traversal`, () => {
  it.each(crossingIds)("lets an AI runner cross %s toward a sheltered opponent", id => {
    const sim = createCryptballSession({ sportId: sport, mode: "practice" });
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    for (let i = 0; i < 160; i++) sim.stepParticipants();
    const saved = sim.capture();
    const direction = id === "yard-mound" ? -1 : 1;
    const start = bank(id, direction);
    for (const [i, p] of saved.state.players.entries()) {
      p.x = -Math.sign(start.x) * 218 * F;
      p.y = (i * 17 - 60) * F;
    }
    Object.assign(player(saved), start);
    Object.assign(player(saved, opponent), bank(id, -direction, 6));
    if (saved.state.snowball) {
      saved.state.snowball.athletes[actor].targetId = opponent;
      saved.state.snowball.athletes[actor].retargetTick = saved.state.tick + 60;
    }
    sim.restore(saved);
    sim.stepParticipants({ [opponent]: { duckHeld: true } });
    sim.setParticipantActive(actor, false);
    sim.stepParticipants({ [opponent]: { duckHeld: true } });
    expect(player(sim.capture()).traverse?.id).toBe(id);
  });

  it.each(crossingIds)("restores every travel and recovery tick of %s in both directions", id => {
    for (const direction of [-1, 1]) {
      const { sim, options } = fixture(sport);
      const restored = createCryptballSession(options);
      const origin = bank(id, direction);
      place(sim, actor, origin.x, origin.y);
      const path = snowballTraversal(origin, 0, direction)!;
      const startTick = sim.getTick() + 2;
      sim.stepParticipants({ [actor]: { strikePressed: true, strikeHeld: true } });
      sim.stepParticipants({ [actor]: { slide: true, moveY: direction, sprintHeld: true, strikeReleased: true, aim: 128 } });
      const locked: CommandFrame = { moveY: direction, sprintHeld: true, strikePressed: true, strikeHeld: true, pack: true, duckHeld: true, aim: 0 };
      for (let elapsed = 1; elapsed <= path.ticks + 10; elapsed++) {
        const checkpoint = sim.capture();
        const p = player(checkpoint);
        expect(p.x).toBe(origin.x);
        expect(p.y).toBe(origin.y + Math.trunc((path.endY - origin.y) * Math.min(elapsed, path.ticks) / path.ticks));
        expect(p.slideTicks).toBe(Math.max(0, path.ticks - elapsed));
        expect(p.slideRecovery).toBe(elapsed < path.ticks ? 0 : path.ticks + 10 - elapsed);
        if (elapsed < path.ticks + 10) expect(p.traverse).toEqual({ id, startY: origin.y });
        else expect(p).not.toHaveProperty("traverse");
        expect(p.slideReady).toBe(startTick + 66);
        expect(p.charging).toBe(false);
        if (checkpoint.state.snowball) {
          expect(checkpoint.state.snowball.athletes[actor]).toMatchObject({ phase: "ready", ducking: false });
        } else {
          const { dodge } = checkpoint.state;
          expect(dodge!.athletes[actor]).toMatchObject({ pendingThrow: null, packUntil: 0, ducking: false });
          const held = dodge!.balls.find(b => b.mode.holderId === actor)!;
          expect(held.physical.z).toBe(SNOWBALL_STANDING_HEIGHT);
          expect(Math.abs(held.physical.y - p.y)).toBeLessThanOrEqual(11 * F);
        }
        restored.restore(checkpoint);
        sim.stepParticipants({ [actor]: locked });
        restored.stepParticipants({ [actor]: locked });
        expect(restored.capture()).toEqual(sim.capture());
      }
      expect(player(sim.capture()).charging).toBe(false);
      const events = sim.drainEvents().map(e => e.type);
      for (const type of ["slide", "slide-recover", "snowball-throw", "dodge-throw", "snowball-fake"])
        expect(events).not.toContain(type);
    }
  });

  it("waits for a Dive edge, respects reuse, and keeps the ordinary aim-only dive", () => {
    const { sim } = fixture(sport);
    const start = bank("yard-shed", 1);
    place(sim, actor, start.x, start.y);
    const step = (command: CommandFrame = {}) => sim.stepParticipants({ [actor]: command });
    for (let i = 0; i < 8; i++) step({ moveY: 1 });
    expect(player(sim.capture()).traverse).toBeUndefined();
    step({ aim: 64, slide: true });
    expect(player(sim.capture())).toMatchObject({ slideTicks: 17, slideHeading: 64 });
    expect(player(sim.capture()).traverse).toBeUndefined();
    for (let i = 0; i < 33; i++) step();
    step({ moveY: 1, slide: true });
    expect(player(sim.capture()).traverse).toBeUndefined();
    while (sim.getTick() < player(sim.capture()).slideReady - 1) step();
    step({ moveY: 1, slide: true });
    expect(player(sim.capture()).traverse?.id).toBe("yard-shed");
  });

  it("cancels packing on takeoff and leaves an empty runner empty through recovery", () => {
    const { sim } = fixture(sport);
    sim.stepParticipants({ [actor]: { strikePressed: true, strikeReleased: true } });
    for (let i = 0; i < 6; i++) sim.stepParticipants();
    const start = bank("yard-shed", 1);
    place(sim, actor, start.x, start.y);
    sim.stepParticipants({ [actor]: { pack: true } });
    const packing = sim.capture().state;
    if (packing.snowball) expect(packing.snowball.athletes[actor].phase).toBe("gather");
    else expect(packing.dodge!.athletes[actor].packUntil).toBeGreaterThan(packing.tick);
    sim.stepParticipants({ [actor]: { slide: true, moveY: 1, pack: true } });
    for (let i = 1; i < 34; i++) sim.stepParticipants({ [actor]: { pack: true, duckHeld: true } });
    const recovered = sim.capture().state;
    if (recovered.snowball) expect(recovered.snowball.athletes[actor]).toMatchObject({ phase: "empty", ducking: false });
    else {
      expect(recovered.dodge!.athletes[actor]).toMatchObject({ packUntil: 0, ducking: false });
      expect(recovered.dodge!.balls.some(b => b.mode.holderId === actor)).toBe(false);
    }
  });

  it("lets simultaneous crossers pass and leaves a legal landing when another runner occupies it", () => {
    const { sim } = fixture(sport);
    const near = bank("yard-shed", 1);
    const far = bank("yard-shed", -1, 2);
    const landing = snowballTraversal(near, 0, 1)!.endY;
    place(sim, actor, near.x, near.y);
    place(sim, opponent, far.x, far.y);
    sim.stepParticipants({ [actor]: { moveY: 1, slide: true }, [opponent]: { moveY: -1, slide: true } });
    for (let i = 1; i < 24; i++) sim.stepParticipants();
    expect(player(sim.capture()).y).toBe(landing);
    expect(player(sim.capture(), opponent).y).toBe(snowballTraversal(far, 0, -1)!.endY);
    sim.restore(sim.capture());

    const busy = fixture(sport).sim;
    place(busy, actor, near.x, near.y);
    place(busy, opponent, near.x, landing);
    busy.stepParticipants({ [actor]: { moveY: 1, slide: true } });
    for (let i = 1; i < 35; i++) busy.stepParticipants();
    const a = player(busy.capture()), b = player(busy.capture(), opponent);
    expect(a.y).toBe(landing);
    expect(snowballCanStand(b)).toBe(true);
    if (sport === "snowball-teams") expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(14 * F - 2);
    busy.restore(busy.capture());
  });

  it.each([
    { shot: "near standing", x: 110, lead: 0, low: false },
    { shot: "far standing", x: 219, lead: 29, low: false },
    { shot: "low", x: 110, lead: 0, low: true },
  ])("uses ordinary flight cover and ground-plane contact for a $shot shot", ({ x, lead, low }) => {
    const { sim } = fixture(sport);
    const start = bank("yard-shed", 1);
    place(sim, actor, start.x, start.y);
    place(sim, opponent, x * F, -33 * F);
    place(sim, "player-5", 218 * F, 65 * F);
    const throwCommand = { aim: 128, strikePressed: true, strikeReleased: true, duckHeld: low };
    for (let i = 0; i < lead; i++) sim.stepParticipants(i ? {} : { [opponent]: throwCommand });
    sim.stepParticipants({
      [actor]: { moveY: 1, slide: true },
      ...(!lead && { [opponent]: throwCommand }),
    });
    const events = sim.drainEvents();
    const midTick = lead ? 17 : 13;
    for (let i = 1; i < midTick; i++) {
      sim.stepParticipants({ [actor]: { duckHeld: true } });
      events.push(...sim.drainEvents());
      sim.restore(sim.capture());
    }
    const mid = player(sim.capture());
    expect(mid.traverse?.id).toBe("yard-shed");
    expect(mid.staggerTicks > 0).toBe(!low);
    expect(mid.immunityTicks > 0).toBe(!low);
    if (low) expect(events.some(e => e.coverId === "yard-shed")).toBe(true);
    for (let i = midTick; i < 24; i++) sim.stepParticipants();
    const landed = player(sim.capture());
    expect(landed.y).toBe(snowballTraversal(start, 0, 1)!.endY);
    if (lead) expect(landed.staggerTicks).toBeGreaterThan(0);
  });

  it("clears eliminated crossers at the Royale exit or the Teams bench", () => {
    const { sim } = fixture(sport);
    const start = bank("yard-shed", 1);
    place(sim, actor, start.x, start.y);
    place(sim, opponent, 110 * F, -33 * F);
    const saved = sim.capture();
    if (saved.state.snowball) {
      saved.state.snowball.athletes[actor].health = 1;
      saved.state.snowball.athletes[opponent].hits = 2;
    } else saved.state.dodge!.athletes[actor].lives = 1;
    sim.restore(saved);
    sim.stepParticipants({
      [actor]: { moveY: 1, slide: true },
      [opponent]: { aim: 128, strikePressed: true, strikeReleased: true },
    });
    for (let i = 1; i < 14; i++) sim.stepParticipants();
    const p = player(sim.capture());
    expect(p).toMatchObject({ vx: 0, vy: 0, slideTicks: 0, slideRecovery: 0 });
    if (sport === "snowball-teams") expect(p).toMatchObject({ x: -158 * F, y: -75 * F });
    else expect(p).toMatchObject({ x: start.x, y: snowballTraversal(start, 0, 1)!.endY });
    expect(p.traverse).toBeUndefined();
    sim.restore(sim.capture());
  });

  it("finishes a traversal when the match or round stops", () => {
    const { sim } = fixture(sport, "match");
    const start = bank("yard-shed", -1);
    place(sim, actor, start.x, start.y);
    sim.stepParticipants({ [actor]: { moveY: -1, slide: true } });
    const saved = sim.capture();
    saved.state.remainingTicks = 1;
    if (saved.state.snowball) saved.state.snowball.clock = 1;
    else saved.state.dodge!.athletes[opponent].lives = 2;
    sim.restore(saved);
    sim.stepParticipants();
    const stopped = sim.capture();
    expect(stopped.state.phase).toBe(sport === "snowball" ? "results" : "goal");
    expect(player(stopped)).toMatchObject({ y: snowballTraversal(start, 0, -1)!.endY, slideTicks: 0, slideRecovery: 0 });
    expect(player(stopped).traverse).toBeUndefined();
    sim.restore(stopped);
    if (sport === "snowball-teams") {
      while (sim.getPhase() === "goal") sim.stepParticipants();
      expect(sim.observe().players.every(p => !p.traverse && !p.slideReady)).toBe(true);
    }
  });

  it("rejects forged traversal state atomically and keeps the path on controller takeover", () => {
    const { sim } = fixture(sport);
    const start = bank("yard-shed", 1);
    place(sim, actor, start.x, start.y);
    sim.stepParticipants({ [actor]: { moveY: 1, slide: true } });
    for (let i = 0; i < 8; i++) sim.stepParticipants();
    const saved = sim.capture();
    for (const mutate of [
      (p: ReturnType<typeof player>) => { p.y++; },
      (p: ReturnType<typeof player>) => { p.x += 8 * F; },
      (p: ReturnType<typeof player>) => { p.traverse!.id = "yard-mound"; },
      (p: ReturnType<typeof player>) => { p.traverse!.startY += F; },
      (p: ReturnType<typeof player>) => { p.slideTicks++; },
      (p: ReturnType<typeof player>) => { p.slideHeading = 192; },
      (p: ReturnType<typeof player>) => { delete p.traverse; },
      (p: ReturnType<typeof player>) => { p.charging = true; },
    ]) {
      const invalid = structuredClone(saved);
      mutate(player(invalid));
      expect(() => sim.restore(invalid)).toThrow();
      expect(sim.capture()).toEqual(saved);
    }
    expect(() => sim.restore({ ...saved, version: 25 })).toThrow("Incompatible Snowball clearing checkpoint");
    if (saved.state.dodge) {
      const invalid = structuredClone(saved);
      invalid.state.dodge!.balls.find(b => b.mode.holderId === actor)!.physical.y--;
      expect(() => sim.restore(invalid)).toThrow(/Invalid Snowball traversal socket/);
    }
    sim.setParticipantActive(actor, false);
    expect(player(sim.capture())).toEqual(player(saved));
    sim.restore(sim.capture());
    sim.stepParticipants();
    expect(player(sim.capture()).y).toBeGreaterThan(player(saved).y);
    sim.setParticipantActive(actor, true);
    sim.restore(sim.capture());
  });
});

it("still restores a version 25 checkpoint in another sport", () => {
  const sim = createCryptballSession({ sportId: "cryptball", mode: "practice" });
  const saved = sim.capture();
  sim.restore({ ...saved, version: 25 });
  expect(sim.capture()).toEqual(saved);
  player(saved).traverse = { id: "yard-mound", startY: 0 };
  expect(() => sim.restore(saved)).toThrow(/Invalid Snowball traversal/);
});

it("lets an empty-handed Teams bot escape over the platform before packing only under nearby pressure", () => {
  const sim = createCryptballSession({ sportId: "snowball-teams", mode: "practice" });
  const saved = sim.capture(), state = saved.state, team = state.dodge!;
  const bot = player(saved);
  Object.assign(bot, bank("yard-shed", -1));
  team.balls = team.balls.filter(b => b.mode.holderId !== bot.id);
  const humans = new Map(state.players.filter(p => p !== bot).map(p => [p.id, {}]));
  for (const rival of state.players.filter(p => p.team !== bot.team))
    Object.assign(rival, { x: -190 * F, y: 30 * F });
  expect(dodgeAI(state, humans).get(actor)).toMatchObject({ pack: true });
  Object.assign(player(saved, opponent), { x: 70 * F, y: 10 * F });
  expect(dodgeAI(state, humans).get(actor)).toEqual({ moveY: -1, slide: true });
  bot.slideReady = state.tick + 1;
  expect(dodgeAI(state, humans).get(actor)).toMatchObject({ pack: true });
});

it.each([["snowball", 3], ["snowball-teams", 47]] as const)(
  "%s bots find a crossing in normal play without looping on the same bank",
  (sportId, seed) => {
    const sim = createCryptballSession({ sportId, seed });
    const launches = new Map<string, number>();
    for (let tick = 0; tick < 1300 && sim.getPhase() !== "results"; tick++) {
      sim.stepParticipants();
      const state = sim.observe();
      for (const p of state.players) {
        if (!p.traverse || p.slideTicks !== snowballTraversalTicks(p.traverse.id) - 1) continue;
        const key = p.id + p.traverse.id;
        expect(state.tick - (launches.get(key) ?? -Infinity)).toBeGreaterThan(66);
        launches.set(key, state.tick);
        sim.restore(sim.capture());
      }
      sim.drainEvents();
    }
    expect(launches.size).toBeGreaterThan(0);
  },
);
