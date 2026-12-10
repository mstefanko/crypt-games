import { describe, expect, it } from "vitest";
import { createCryptballSession, sportPlayerCount, sportTeamSize } from "../sim";
import type { CommandFrame } from "../sim/contract";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { snowballCanStand } from "../sim/modes/snowball/geometry";

import { SNOWBALL_GATHER_TICKS } from "../sim/modes/snowball/spec";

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

  it("launches all eight together and restores during flight and manual packing", () => {
    const live = fixture();
    const aims = Object.fromEntries(live.observe().players.map(p => [p.id, p.team === 0 ? 128 : 0]));
    quickThrow(live, aims);
    const first = live.capture();
    expect(first.state.dodge!.balls.every(ball => ball.mode.state === "hostile-flight")).toBe(true);
    expect(new Set(first.state.dodge!.balls.map(ball => ball.mode.throwId)).size).toBe(8);
    expect(Object.values(first.state.dodge!.athletes).every(a => a.packUntil === 0)).toBe(true);

    advance(live, 2 * SNOWBALL_GATHER_TICKS);
    expect(heldBy(live)).toEqual([]);
    expect(live.observe().dodge!.balls).toEqual([]);
    live.stepParticipants(Object.fromEntries(Object.keys(aims).map(id => [id, { pack: true }])));
    advance(live, 4);
    const midPack = live.capture();
    const resumed = fixture();
    resumed.restore(JSON.parse(JSON.stringify(midPack)));
    live.drainEvents();
    for (const session of [live, resumed]) {
      advance(session, SNOWBALL_GATHER_TICKS - 5);
      expect(heldBy(session)).toEqual([]);
      session.stepParticipants();
      expect(heldBy(session)).toEqual(Object.keys(aims));
      quickThrow(session, { "player-0": 128 });
      expect(session.observe().dodge!.throwSerial).toBe(9);
      expect(heldBy(session)).toHaveLength(7);
    }
    expect(resumed.capture()).toEqual(live.capture());
    expect(resumed.drainEvents()).toEqual(live.drainEvents());
  });

  it("permits aim and stick drift while packing and waits for a new primary press to charge", () => {
    const session = fixture();
    quickThrow(session, { "player-0": 128 });
    const id = "player-0";
    const { x, y } = session.observe().players[0];
    const held = { strikeHeld: true, strikePressed: true, moveX: 0.12, aim: 192 };
    session.stepParticipants({ [id]: held });
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(session.getTick() + SNOWBALL_GATHER_TICKS);
    advance(session, SNOWBALL_GATHER_TICKS + 2, { [id]: held });
    expect(heldBy(session)).toContain(id);
    expect(session.observe().players[0]).toMatchObject({ x, y, heading: 192, charging: false });
    session.stepParticipants({ [id]: { strikeReleased: true } });
    expect(session.observe().dodge!.athletes[id].pendingThrow).toBeNull();
    session.stepParticipants({ [id]: held });
    expect(session.observe().players[0].charging).toBe(true);
  });

  it.each([{ moveY: 1 }, { dash: true }, { slide: true }])(
    "discards all progress on %j and requires a fresh press",
    interrupt => {
      const session = fixture();
      quickThrow(session, { "player-0": 128 });
      const held = { strikePressed: true, strikeHeld: true };
      session.stepParticipants({ "player-0": held });
      const y = session.observe().players[0].y;
      advance(session, SNOWBALL_GATHER_TICKS - 1, { "player-0": held });
      session.stepParticipants({ "player-0": { ...held, ...interrupt } });
      expect(session.observe().dodge!.athletes["player-0"].packUntil).toBe(0);
      if ("moveY" in interrupt) expect(session.observe().players[0].y).toBeGreaterThan(y);
      advance(session, SNOWBALL_GATHER_TICKS + DODGE.diveTicks + DODGE.diveRecovery, { "player-0": held });
      expect(heldBy(session)).not.toContain("player-0");
      session.stepParticipants();
      session.stepParticipants({ "player-0": held });
      advance(session, SNOWBALL_GATHER_TICKS);
      expect(heldBy(session)).toContain("player-0");
    },
  );

  it("continues packing when body separation pushes a stationary athlete", () => {
    const session = fixture();
    const id = "player-0";
    quickThrow(session, { [id]: 128 });
    session.stepParticipants({ [id]: { pack: true } });
    const checkpoint = session.capture();
    const [packer, teammate] = checkpoint.state.players;
    const until = checkpoint.state.dodge!.athletes[id].packUntil;
    Object.assign(teammate, { x: packer.x + 10 * F, y: packer.y });
    session.restore(checkpoint);
    session.stepParticipants();
    expect(session.observe().players[0].x).toBeLessThan(packer.x);
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(until);
    advance(session, SNOWBALL_GATHER_TICKS - 1);
    expect(heldBy(session)).toContain(id);
  });

  it.each([
    ["ready", "countdown"], ["play", "settling"], ["goal", "round-end"],
  ] as const)("ignores packing input in %s / %s", (phase, subphase) => {
    const session = fixture();
    const id = "player-0";
    quickThrow(session, { [id]: 128 });
    advance(session, 12);
    const checkpoint = session.capture();
    checkpoint.state.phase = phase;
    checkpoint.state.phaseTicks = 12;
    checkpoint.state.dodge!.subphase = subphase;
    session.restore(checkpoint);
    session.stepParticipants({ [id]: { pack: true, strikePressed: true } });
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(0);
    expect(heldBy(session)).not.toContain(id);
  });

  it("clears a pack on neutral cancellation, ownership change and disconnect", () => {
    const session = fixture();
    const id = "player-0";
    quickThrow(session, { [id]: 128 });
    session.stepParticipants({ [id]: { pack: true } });
    expect(session.observe().dodge!.athletes[id].packUntil).toBeGreaterThan(0);
    session.stepParticipants({ [id]: { cancel: true } });
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(0);
    session.stepParticipants({ [id]: { pack: true } });
    session.setParticipants([{ id: "new", playerId: id, team: 0 }]);
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(0);
    session.stepParticipants({ new: { pack: true } });
    expect(session.observe().dodge!.athletes[id].packUntil).toBeGreaterThan(0);
    session.setParticipantActive("new", false);
    expect(session.observe().dodge!.athletes[id].packUntil).toBe(0);
    session.restore(session.capture());
  });

  it("resolves a hit on the packing deadline before granting a ball", () => {
    const session = fixture();
    const id = "player-4";
    quickThrow(session, { [id]: 0 });
    session.stepParticipants({ [id]: { pack: true } });
    advance(session, SNOWBALL_GATHER_TICKS - 1);
    const checkpoint = session.capture();
    const d = checkpoint.state.dodge!;
    const shot = d.balls[0];
    const target = checkpoint.state.players[4];
    Object.assign(target, { x: -135 * F, y: 0 });
    Object.assign(shot.mode, {
      state: "hostile-flight", holderId: null, attackingTeam: 0, receivingTeam: 1,
      passerId: "player-0", throwId: ++d.throwSerial!, releaseTick: checkpoint.state.tick,
    });
    Object.assign(shot.physical, {
      x: -147 * F - 1, y: 0, z: 12 * F, vx: DODGE.quickSpeed, vy: 0, vz: 38 * F,
      passTick: checkpoint.state.tick,
    });
    checkpoint.state.possessionId = null;
    session.restore(checkpoint);
    session.stepParticipants();
    expect(session.observe().dodge!.athletes[id]).toMatchObject({ lives: 2, packUntil: 0 });
    expect(heldBy(session)).not.toContain(id);
    expect(session.drainEvents().some(e => e.type === "snowball-ready")).toBe(false);
  });

  it("charges ordinary throws and resolves a close shot without a standing or diving catch", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const attacker = checkpoint.state.players[0];
    const target = checkpoint.state.players[4];
    Object.assign(attacker, { x: -170 * F, y: 0, heading: 0 });
    Object.assign(target, { x: -135 * F, y: 0, heading: 128 });
    session.restore(checkpoint);
    quickThrow(session, { [target.id]: 0 });
    session.stepParticipants({ [attacker.id]: { aim: 0, strikePressed: true, strikeHeld: true } });
    advance(session, DODGE.chargeTicks, { [attacker.id]: { strikeHeld: true } });
    session.stepParticipants({ [attacker.id]: { strikeReleased: true }, [target.id]: { strikePressed: true } });
    advance(session, DODGE.throwTell + 1);
    const shot = session.observe().dodge!.balls.find(b => b.mode.passerId === attacker.id);
    expect(shot?.mode).toMatchObject({ powered: false, fireReturn: false });
    expect(shot?.physical.vx).toBe(DODGE.chargedSpeed);
    advance(session, 8);
    expect(session.observe().dodge!.athletes[target.id])
      .toMatchObject({ lives: 2, packUntil: 0, fireReturnUntil: 0, downUntil: 0, catchKind: null });
    const events = session.drainEvents();
    expect(events.some(e => e.type === "dodge-catch-ready" || e.type === "dodge-catch")).toBe(false);
    advance(session, 12);
    session.stepParticipants({ [target.id]: { slide: true, aim: 128 } });
    expect(session.observe().players[4].slideTicks).toBeGreaterThan(0);
    expect(session.observe().dodge!.athletes[target.id].catchKind).toBeNull();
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
    expect(Object.values(session.observe().dodge!.athletes).every(a => a.lives === 3 && a.packUntil === 0)).toBe(true);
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
    for (const athlete of Object.values(legacy.state.dodge!.athletes)) delete athlete.packUntil;
    expect(() => session.restore({ ...legacy, version: 20 })).toThrow(/team Snowball checkpoint/);
    expect(session.capture()).toEqual(current);
  });

  it("migrates older automatic refill, catches and powered or fire throws", () => {
    const session = fixture();
    quickThrow(session, { "player-0": 128 });
    const legacy = session.capture();
    const dodge = legacy.state.dodge!;
    for (const athlete of Object.values(dodge.athletes)) {
      delete athlete.packUntil;
      Object.assign(athlete, { refillAt: 0 });
    }
    Object.assign(dodge.athletes["player-0"], {
      refillAt: legacy.state.tick + 30, catchStart: legacy.state.tick, catchKind: "standing",
      catchReady: legacy.state.tick + 35, downUntil: legacy.state.tick + 24, downHeading: 128,
    });
    const flight = dodge.balls[0];
    flight.mode.powered = flight.mode.fireReturn = true;
    flight.physical.vx = -Math.round(DODGE.chargedSpeed * DODGE.fireSpeedMultiplier);
    const caught = dodge.balls[1];
    Object.assign(caught.mode, {
      throwId: ++dodge.throwSerial!, releaseTick: 1, passerId: "player-4",
      hitClaim: caught.mode.holderId, powered: true,
    });
    caught.physical.passTick = 1;
    Object.assign(dodge.athletes["player-1"], { fireReturnUntil: legacy.state.tick + 200, needsRelease: true });
    session.restore({ ...legacy, version: 21 });
    const migrated = session.capture();
    expect(migrated.version).toBe(22);
    expect(migrated.state.dodge!.balls[0].mode).toMatchObject({ powered: false, fireReturn: false });
    expect(migrated.state.dodge!.balls[0].physical.vx).toBe(-DODGE.chargedSpeed);
    expect(migrated.state.dodge!.balls[1].mode).toMatchObject({ throwId: 0, powered: false, hitClaim: null });
    expect(migrated.state.dodge!.athletes["player-0"]).toMatchObject({ packUntil: 0, catchKind: null, downUntil: 0 });
    expect(migrated.state.dodge!.athletes["player-1"]).toMatchObject({ fireReturnUntil: 0, needsRelease: false });
    expect(heldBy(session)).toContain("player-1");
    expect(heldBy(session)).not.toContain("player-0");
    session.restore(migrated);
  });

  it("rejects conflicting possession and packing without replacing the live checkpoint", () => {
    const session = fixture();
    const current = session.capture();
    const invalid = session.capture();
    invalid.state.dodge!.athletes["player-0"].packUntil = invalid.state.tick + SNOWBALL_GATHER_TICKS;
    expect(() => session.restore(invalid)).toThrow(/Snowball/);
    expect(session.capture()).toEqual(current);
  });

  it("validates the full ordinary flight speed, including diagonal rounding", () => {
    const session = fixture();
    const id = "player-0";
    session.stepParticipants({ [id]: { aim: 160, strikePressed: true, strikeHeld: true } });
    advance(session, DODGE.chargeTicks, { [id]: { strikeHeld: true } });
    session.stepParticipants({ [id]: { strikeReleased: true } });
    advance(session, DODGE.throwTell);
    const checkpoint = session.capture();
    session.restore(checkpoint);
    const shot = checkpoint.state.dodge!.balls.find(ball => ball.mode.state === "hostile-flight")!;
    expect(Math.hypot(shot.physical.vx, shot.physical.vy)).toBeCloseTo(DODGE.chargedSpeed, -1);
    shot.physical.vx = shot.physical.vy = DODGE.chargedSpeed;
    expect(() => session.restore(checkpoint)).toThrow(/Invalid Snowball physics/);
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
