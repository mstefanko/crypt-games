import { describe, expect, it } from "vitest";
import { createCryptballSession, sportPlayerCount, sportTeamSize } from "../sim";
import type { CommandFrame } from "../sim/contract";
import { DODGE, SNOW_TEAM_REFILL_TICKS } from "../sim/modes/crypt-dodge/spec";
import { snowballCanStand } from "../sim/modes/snowball/geometry";

const F = 256;

function fixture() {
  const session = createCryptballSession({ sportId: "snowball-teams", mode: "practice" });
  session.setParticipants(session.observe().players.map(p => ({
    id: p.id, playerId: p.id, team: p.team,
  })));
  return session;
}

function formation(session: ReturnType<typeof fixture>) {
  return session.observe().players.map(({ id, team, x, y, heading }) => ({ id, team, x, y, heading }));
}

function heldBy(session: ReturnType<typeof fixture>) {
  return session.observe().dodge!.balls.flatMap(({ mode }) =>
    mode.state === "held" ? [mode.holderId] : [],
  ).sort();
}

function advance(session: ReturnType<typeof fixture>, ticks: number, commands: Record<string, CommandFrame> = {}) {
  for (let i = 0; i < ticks; i++) session.stepParticipants(commands);
}

function quickThrow(session: ReturnType<typeof fixture>, aims: Record<string, number>) {
  session.stepParticipants(Object.fromEntries(Object.entries(aims).map(([id, aim]) =>
    [id, { aim, strikePressed: true, strikeHeld: true }],
  )));
  advance(session, DODGE.throwTell + 1);
}

describe("4v4 Snowball authority", () => {
  it("starts both sides in compact cover-safe formations with eight held snowballs", () => {
    expect(sportPlayerCount("snowball-teams")).toBe(8);
    expect(sportTeamSize("snowball-teams")).toBe(4);
    const session = createCryptballSession({ sportId: "snowball-teams", snowballTeam: 1 });
    const s = session.observe();
    expect(s.players.map(p => p.team)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(s.players.every(snowballCanStand)).toBe(true);
    expect(s.controlledId).toBe("player-4");
    expect(session.getControllerTransfer("local")?.canSwitch).toBe(false);
    expect(heldBy(session)).toEqual(s.players.map(p => p.id));
    for (const p of s.players) {
      expect(p.heading).toBe(p.team === 0 ? 0 : 128);
      for (const q of s.players.filter(q => q.id !== p.id))
        expect(Math.hypot(p.x - q.x, p.y - q.y) / F).toBeGreaterThanOrEqual(p.team === q.team ? 22 : 250);
    }
    expect(s.snowball).toBeNull();
    session.restore(session.capture());
  });

  it("lets athletes cross midfield with their own snowballs and disables passing", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[0], { x: -23 * F, y: -10 * F });
    session.restore(checkpoint);
    advance(session, 49, { "player-0": { moveX: 1, pass: true } });
    expect(session.observe().players[0].x).toBeGreaterThan(55 * F);
    expect(heldBy(session)).toHaveLength(8);
    expect(session.drainEvents().some(e => e.type === "dodge-pass")).toBe(false);
    session.restore(session.capture());
  });

  it("keeps overlapping opponents separate and confines them to the yard", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[0], { x: 205 * F, y: 0 });
    Object.assign(checkpoint.state.players[4], { x: 205 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants();
    const [a, , , , b] = session.observe().players;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * DODGE.bodyRadius - 2);
    advance(session, 50, { "player-0": { moveX: 1 } });
    expect(session.observe().players[0].x).toBe(233 * F);
    session.restore(session.capture());
  });

  it("spends a snowball on cover without creating a shared pickup", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[4], { x: 56 * F, y: -43 * F });
    session.restore(checkpoint);
    quickThrow(session, { "player-4": 128 });
    advance(session, 6);
    expect(session.drainEvents()).toContainEqual(expect.objectContaining({
      type: "snow-splat", coverId: "yard-cabin", x: expect.any(Number), y: expect.any(Number),
    }));
    expect(session.observe().dodge!.balls.every(b => b.mode.state === "held")).toBe(true);
    expect(heldBy(session)).not.toContain("player-4");
    session.restore(session.capture());
  });

  it("launches all eight together and continues identically after restoring during flight and refill", () => {
    const live = fixture();
    const aims = Object.fromEntries(live.observe().players.map(p => [p.id, p.team === 0 ? 128 : 0]));
    quickThrow(live, aims);
    const checkpoint = live.capture();
    const dodge = checkpoint.state.dodge!;
    const firstIds = dodge.balls.map(ball => ball.mode.throwId);
    expect(dodge.balls.every(ball => ball.mode.state === "hostile-flight")).toBe(true);
    expect(new Set(firstIds).size).toBe(8);
    const deadlines = Object.values(dodge.athletes).map(a => a.refillAt);
    expect(deadlines).toEqual(Array(8).fill(checkpoint.state.tick + SNOW_TEAM_REFILL_TICKS));

    const resumed = fixture();
    resumed.restore(JSON.parse(JSON.stringify(checkpoint)));
    live.drainEvents();
    const moving = { "player-0": { moveY: 1 }, "player-4": { moveY: -1, slide: true } };
    for (const session of [live, resumed]) {
      advance(session, SNOW_TEAM_REFILL_TICKS - 1, moving);
      expect(heldBy(session)).toEqual([]);
      expect(session.observe().dodge!.balls).toEqual([]);
      session.restore(session.capture());
      session.stepParticipants(moving);
      expect(heldBy(session)).toEqual(Object.keys(aims));
      expect(session.observe().players[0].y).not.toBe(checkpoint.state.players[0].y);
      quickThrow(session, { "player-0": 128 });
      advance(session, 6);
      quickThrow(session, { "player-1": 128 });
      const { athletes, throwSerial } = session.observe().dodge!;
      expect(throwSerial).toBeGreaterThan(Math.max(...firstIds));
      expect(athletes["player-0"].refillAt).toBeLessThan(athletes["player-1"].refillAt!);
      expect(heldBy(session)).toHaveLength(6);
    }
    expect(resumed.capture()).toEqual(live.capture());
    expect(resumed.drainEvents()).toEqual(live.drainEvents());
  });

  it.each([true, false])("resolves a close shot against an empty athlete (catch=%s)", caught => {
    const session = fixture();
    const checkpoint = session.capture();
    const state = checkpoint.state;
    const attacker = state.players[0];
    const target = state.players[4];
    Object.assign(attacker, { x: -170 * F, y: 0, heading: 0 });
    Object.assign(target, { x: -135 * F, y: 0, heading: 128 });
    state.dodge!.athletes[target.id].lives = 1;
    // Spend the defender's ball away from the attacker, then launch from the other side.
    session.restore(checkpoint);
    quickThrow(session, { [target.id]: 0 });
    quickThrow(session, { [attacker.id]: 0 });
    const defense = caught ? { strikePressed: true, strikeHeld: true, aim: 128 } : {};
    session.stepParticipants({ [target.id]: defense });
    advance(session, 7, { [target.id]: caught ? { strikeHeld: true, aim: 128 } : {} });
    const after = session.observe();
    const athlete = after.dodge!.athletes[target.id];
    const events = session.drainEvents();
    expect(athlete.lives).toBe(caught ? 1 : 0);
    expect(athlete.refillAt).toBe(0);
    expect(heldBy(session).includes(target.id)).toBe(caught);
    if (caught) {
      expect(events.filter(e => e.type === "dodge-catch" && e.playerId === target.id)).toHaveLength(1);
      advance(session, 35, { [target.id]: { strikePressed: true, strikeHeld: true } });
      expect(heldBy(session).filter(id => id === target.id)).toHaveLength(1);
      expect(session.observe().players[4].charging).toBe(false);
      session.stepParticipants();
      quickThrow(session, { [target.id]: 128 });
      expect(session.drainEvents()).toContainEqual(expect.objectContaining({
        type: "dodge-throw", playerId: target.id, fireReturn: true,
      }));
    } else {
      expect(snowballCanStand(after.players[4])).toBe(true);
      advance(session, 35);
      expect(heldBy(session)).not.toContain(target.id);
    }
    session.restore(session.capture());
  });

  it("finishes a standing catch when packing comes due before the shot arrives", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[0], { x: -170 * F, y: 0 });
    Object.assign(checkpoint.state.players[4], { x: -122 * F, y: 0 });
    session.restore(checkpoint);
    quickThrow(session, { "player-4": 0 });
    advance(session, SNOW_TEAM_REFILL_TICKS - 12);
    quickThrow(session, { "player-0": 0 });
    session.stepParticipants({ "player-4": { strikePressed: true, aim: 128 } });
    advance(session, 3);
    expect(heldBy(session)).not.toContain("player-4");
    session.restore(session.capture());
    advance(session, 5);
    expect(session.drainEvents()).toContainEqual(expect.objectContaining({ type: "dodge-catch", playerId: "player-4" }));
    expect(session.observe().dodge!.athletes["player-4"]).toMatchObject({ lives: 3, refillAt: 0 });
    expect(heldBy(session).filter(id => id === "player-4")).toHaveLength(1);
  });

  it.each(["standing", "dive"])("packs immediately after a missed %s catch window", kind => {
    const session = fixture();
    quickThrow(session, { "player-0": 128 });
    advance(session, SNOW_TEAM_REFILL_TICKS - 4);
    session.stepParticipants({ "player-0": kind === "standing" ? { strikePressed: true } : { slide: true } });
    advance(session, 10);
    expect(heldBy(session)).not.toContain("player-0");
    session.stepParticipants();
    expect(heldBy(session)).toContain("player-0");
  });

  it("recreates the opening formation and supplies after a round, then ends at two wins", () => {
    const session = createCryptballSession({ sportId: "snowball-teams" });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })));
    const opening = formation(session);
    const winRound = () => {
      const checkpoint = session.capture();
      checkpoint.state.phase = "play";
      checkpoint.state.dodge!.subphase = "live";
      checkpoint.state.remainingTicks = 1;
      checkpoint.state.dodge!.athletes["player-0"].lives = 2;
      session.restore(checkpoint);
      session.stepParticipants();
    };
    advance(session, DODGE.countdown);
    quickThrow(session, { "player-0": 128 });
    expect(session.observe().dodge!.balls.some(b => b.mode.state === "hostile-flight")).toBe(true);
    winRound();
    for (let i = 0; i <= DODGE.settleTicks && session.getPhase() === "play"; i++) session.stepParticipants();
    expect(session.observe().score).toEqual([0, 1]);
    while (session.getPhase() === "goal") session.stepParticipants();
    expect(session.observe().dodge!.round).toBe(2);
    expect(formation(session)).toEqual(opening);
    expect(Object.values(session.observe().dodge!.athletes).every(a => a.lives === 3 && a.refillAt === 0)).toBe(true);
    expect(heldBy(session)).toEqual(opening.map(p => p.id));
    winRound();
    expect(session.observe().score).toEqual([0, 2]);
    expect(session.observe().winner).toBe(1);
    expect(session.getPhase()).toBe("results");
    session.restore(session.capture());
  });

  it("rejects the v20 shared-ball schema and preserves the live match on failure", () => {
    const session = fixture();
    const current = session.capture();
    const legacy = structuredClone(current);
    delete legacy.state.dodge!.throwSerial;
    legacy.state.dodge!.balls.length = 2;
    for (const athlete of Object.values(legacy.state.dodge!.athletes)) delete athlete.refillAt;
    expect(() => session.restore({ ...legacy, version: 20 })).toThrow(/team Snowball checkpoint/);
    expect(session.capture()).toEqual(current);
  });

  it("rejects conflicting possession and refill without replacing the live checkpoint", () => {
    const session = fixture();
    const current = session.capture();
    const invalid = session.capture();
    invalid.state.dodge!.athletes["player-0"].refillAt = invalid.state.tick + SNOW_TEAM_REFILL_TICKS;
    expect(() => session.restore(invalid)).toThrow(/Snowball/);
    expect(session.capture()).toEqual(current);
  });

  it("continues identically from a checkpoint through the end of a bot match", () => {
    const first = createCryptballSession({ sportId: "snowball-teams", seed: 123 });
    first.setParticipants([]);
    while (first.getTick() < 720) first.step();
    expect(first.capture().state.teamStats.some(s => s.shots > 0)).toBe(true);
    const second = createCryptballSession({ sportId: "snowball-teams" });
    second.restore(first.capture());
    first.drainEvents();
    while (first.getTick() < 22_000 && first.getPhase() !== "results") {
      first.step();
      second.step();
      if (first.getTick() % 300 === 0) {
        const checkpoint = first.capture();
        expect(second.capture()).toEqual(checkpoint);
        expect(second.drainEvents()).toEqual(first.drainEvents());
        second.restore(checkpoint);
      }
    }
    expect(first.getPhase()).toBe("results");
    expect(Math.max(...first.observe().score)).toBe(2);
    expect(second.capture()).toEqual(first.capture());
    expect(second.drainEvents()).toEqual(first.drainEvents());
    second.restore(second.capture());
  }, 45_000);
});
