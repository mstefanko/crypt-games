import { describe, expect, it } from "vitest";
import { createCryptballSession, sportPlayerCount, sportTeamSize } from "../sim";
import { CHECKPOINT_VERSION, type CommandFrame } from "../sim/contract";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { snowballCanStand } from "../sim/modes/snowball/geometry";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { RULES } from "../sim/rules";

import {
  SNOWBALL_DIVE_RECOVERY_TICKS, SNOWBALL_DIVE_TICKS, SNOWBALL_DUCK_HEIGHT,
  SNOWBALL_FLIGHT_TICKS, SNOWBALL_GATHER_TICKS, SNOWBALL_IMMUNITY_TICKS, SNOWBALL_LOW_FLIGHT_TICKS, SNOWBALL_RECOVERY_TICKS,
  SNOWBALL_STANDING_HEIGHT,
} from "../sim/modes/snowball/spec";

const F = 256;

function fixture() {
  const session = createCryptballSession({ sportId: "snowball-teams", mode: "practice" });
  session.setParticipants(session.observe().players.map(p => ({
    id: p.id, playerId: p.id, team: p.team,
  })));
  return session;
}

function humanMatch(snowballActiveIds: string[]) {
  const session = createCryptballSession({ sportId: "snowball-teams", snowballActiveIds });
  const participants = session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
  session.setParticipants(participants);
  return { session, participants };
}

describe("Lodge stock Teams pursuit", () => {
  it("moves and throws when the opponent is in the narrow passage beside the stove", () => {
    const session = createCryptballSession({
      sportId: "snowball-teams",
      seed: 4126,
      snowballMap: getSnowballMap("lantern-lodge"),
    });
    const participants = session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
    session.setParticipants(participants);
    advance(session, DODGE.countdown);
    const botId = "player-4";
    expect(heldBy(session)).toContain(botId);
    session.setParticipants(participants.filter(p => p.id !== botId));

    const checkpoint = session.capture();
    // Use the two positions at the first successful route in the recovered Teams replay.
    const start = { x: -14018, y: 9127 };
    Object.assign(checkpoint.state.players.find(p => p.id === botId)!, start);
    Object.assign(checkpoint.state.players.find(p => p.id === "player-0")!, { x: -31999, y: -2523 });
    session.restore(checkpoint);
    session.drainEvents();

    session.stepParticipants();
    expect(session.observe().players.find(p => p.id === botId)).not.toMatchObject(start);
    let threw = false;
    for (let i = 0; i < 120 && !threw; i++) {
      session.stepParticipants();
      threw = session.drainEvents().some(e => e.type === "dodge-throw" && e.playerId === botId);
    }
    expect(threw).toBe(true);
  });
});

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
  session.stepParticipants(Object.fromEntries(Object.keys(aims).map(id =>
    [id, { strikeReleased: true }],
  )));
  advance(session, DODGE.throwTell);
}

function incoming(session: ReturnType<typeof fixture>, count = 1, offset = 0) {
  const checkpoint = session.capture();
  const d = checkpoint.state.dodge!;
  const target = checkpoint.state.players.find(p => p.team === 1)!;
  for (const shot of d.balls.slice(0, count)) {
    const passerId = shot.mode.holderId;
    Object.assign(shot.mode, {
      state: "hostile-flight", holderId: null, attackingTeam: 0, receivingTeam: 1,
      passerId, throwId: ++d.throwSerial!, releaseTick: checkpoint.state.tick,
      lastX: target.x - 10 * F + 1, lastY: target.y + offset,
    });
    Object.assign(shot.physical, {
      x: target.x - 10 * F + 1, y: target.y + offset, z: SNOWBALL_STANDING_HEIGHT,
      vx: DODGE.quickSpeed, vy: 0, vz: 0, passTick: checkpoint.state.tick,
    });
  }
  checkpoint.state.possessionId = null;
  session.restore(checkpoint);
}

describe("online human Snowball teams", () => {
  it("settles a tied round with a sudden-death throw along the new foreground route", () => {
    const { session } = humanMatch(["player-0", "player-1", "player-4", "player-5"]);
    advance(session, DODGE.countdown);
    const lastTick = session.capture();
    lastTick.state.remainingTicks = 1;
    const y = 78_873 - 225 * F;
    const players = lastTick.state.players;
    Object.assign(players.find(p => p.id === "player-0")!, { x: -225 * F, y });
    Object.assign(players.find(p => p.id === "player-4")!, { x: -170 * F, y });
    session.restore(lastTick);
    session.stepParticipants({});
    expect(session.observe().dodge!.subphase).toBe("sudden-death");
    session.restore(session.capture());
    quickThrow(session, { "player-0": 0 });
    advance(session, 20);
    expect(session.observe()).toMatchObject({ score: [1, 0], phase: "goal" });
    session.restore(session.capture());
  });

  it.each([
    { roster: ["player-1", "player-3", "player-4", "player-7"] },
    { roster: ["player-0", "player-2", "player-3", "player-4", "player-5", "player-7"] },
    { roster: Array.from({ length: 8 }, (_, i) => `player-${i}`) },
  ])("spawns only occupied seats in mirrored formations for $roster", ({ roster }) => {
    const { session } = humanMatch([...roster].reverse());
    const initial = session.capture();
    const count = roster.length / 2;
    expect(initial.state.players.map(p => p.id)).toEqual(roster);
    expect(initial.state.players.every(snowballCanStand)).toBe(true);
    expect(Object.keys(initial.state.dodge!.athletes)).toEqual(roster);
    expect(heldBy(session)).toEqual(roster);
    expect(initial.state.dodge!.humanOnly).toBe(true);
    for (let i = 0; i < count; i++) {
      const west = initial.state.players[i];
      const east = initial.state.players[i + count];
      expect(west.heading).toBe(0);
      expect(east).toMatchObject({ x: -west.x, y: 0 - west.y, heading: 128 });
    }
    const resumed = createCryptballSession({ sportId: "snowball-teams" });
    resumed.restore(JSON.parse(JSON.stringify(initial)));
    expect(resumed.capture()).toEqual(initial);
  });

  it("rejects invalid seat lists and sparse checkpoints without human-only rules", () => {
    for (const roster of [
      ["player-0", "player-4"],
      ["player-0", "player-1", "player-2", "player-4"],
      ["player-0", "player-1", "player-4", "player-4"],
      ["player-0", "player-1", "player-4", "player-8"],
    ]) expect(() => humanMatch(roster)).toThrow(/Invalid Snowball roster/);

    const { session } = humanMatch(["player-1", "player-3", "player-5", "player-7"]);
    const invalid = session.capture();
    delete invalid.state.dodge!.humanOnly;
    expect(() => session.restore(invalid)).toThrow(/Invalid checkpoint state/);
    expect(session.capture().state.dodge!.humanOnly).toBe(true);
  });

  it("retains movement remainders on action cancel and clears them on seat removal", () => {
    const roster = ["player-1", "player-3", "player-5", "player-7"];
    const { session } = humanMatch(roster);
    advance(session, DODGE.countdown);
    const id = roster[0];
    session.stepParticipants({ [id]: { moveY: 1 } });
    const moving = session.capture();
    const reference = humanMatch(roster).session;
    reference.restore(moving);
    reference.stepParticipants({});
    session.stepParticipants({ [id]: { cancel: true } });
    const pose = (s: typeof session) => s.observe().players.find(p => p.id === id)!;
    const { x, y, vy, ry } = pose(reference);
    expect(pose(session)).toMatchObject({ x, y, vy, ry });
    session.setParticipants([]);
    expect(pose(session)).toMatchObject({ vx: 0, vy: 0, rx: 0, ry: 0 });
  });

  it("clears held input, takes hits while idle, and rejoins the same athlete", () => {
    const { session } = humanMatch(["player-1", "player-3", "player-5", "player-7"]);
    const id = "player-5";
    const origin = { epoch: 1, generation: 1, participantId: id, seq: 1 };
    advance(session, DODGE.countdown);
    session.stepParticipants({ [id]: { origin, strikePressed: true, strikeHeld: true, duckHeld: true } });
    session.stepParticipants({ [id]: { moveX: 1, strikeReleased: true, duckHeld: true } });
    expect(session.observe().dodge!.athletes[id].pendingThrow).toMatchObject({ origin });
    session.setParticipantActive(id, false);
    const inactive = session.observe();
    const pose = inactive.players.find(p => p.id === id)!;
    expect(pose).toMatchObject({ vx: 0, vy: 0, rx: 0, ry: 0, charging: false, chargeTicks: 0 });
    expect(pose.chargeOrigin).toBeUndefined();
    expect(inactive.dodge!.athletes[id]).toMatchObject({ pendingThrow: null, primaryHeld: false, ducking: false });

    incoming(session);
    session.stepParticipants({ [id]: { moveY: -1, duckHeld: true, slide: true, strikePressed: true } });
    expect(session.observe().dodge!.athletes[id].lives).toBe(DODGE.lives - 1);
    expect(session.observe().players.find(p => p.id === id)).toMatchObject({ x: pose.x, y: pose.y });
    expect(session.drainEvents()).toContainEqual(expect.objectContaining({ type: "dodge-ding", playerId: id }));

    const rejoined = createCryptballSession({ sportId: "snowball-teams" });
    rejoined.restore(session.capture());
    for (const instance of [session, rejoined]) {
      instance.setParticipantActive(id, true);
      expect(instance.getControllerRevision(id)).toBe(2);
      advance(instance, SNOWBALL_RECOVERY_TICKS, { [id]: { strikeHeld: true } });
      expect(instance.observe().dodge!.athletes[id].lives).toBe(DODGE.lives - 1);
      expect(instance.observe().players.find(p => p.id === id)!.charging).toBe(false);
      instance.stepParticipants({ [id]: { strikeReleased: true } });
      instance.stepParticipants({ [id]: { strikePressed: true, strikeHeld: true } });
      expect(instance.observe().players.find(p => p.id === id)!.charging).toBe(true);
    }
    expect(rejoined.capture()).toEqual(session.capture());
  });

  it("gives no inputs to vacant controllers and keeps kickoff IDs through scoring and round reset", () => {
    const roster = ["player-1", "player-3", "player-5", "player-7"];
    const { session } = humanMatch(roster);
    const startingFormation = formation(session);
    session.setParticipants([]);
    advance(session, DODGE.countdown + 240);
    expect(formation(session)).toEqual(startingFormation);
    expect(heldBy(session)).toEqual(roster);
    expect(session.drainEvents().map(e => e.type)).toEqual(["whistle"]);

    const lateRound = session.capture();
    lateRound.state.remainingTicks = 1;
    lateRound.state.dodge!.athletes["player-5"].lives--;
    session.restore(lateRound);
    session.stepParticipants();
    expect(session.observe()).toMatchObject({ score: [1, 0], phase: "goal" });
    advance(session, DODGE.roundPause + DODGE.countdown + 120);
    expect(formation(session)).toEqual(startingFormation);
    expect(heldBy(session)).toEqual(roster);
    expect(session.observe().dodge).toMatchObject({ round: 2, humanOnly: true, throwSerial: 0 });
    expect(Object.values(session.observe().dodge!.athletes).map(a => a.lives)).toEqual(roster.map(() => DODGE.lives));
    session.restore(session.capture());
  });

  it("continues a legacy v23 kickoff and rejects active legacy clearing rules", () => {
    const original = createCryptballSession({ sportId: "snowball-teams", seed: 123 });
    original.setParticipants([]);
    const legacy = { ...original.capture(), version: 23 };
    const resumed = createCryptballSession({ sportId: "snowball-teams" });
    resumed.restore(legacy);
    expect(resumed.capture().version).toBe(CHECKPOINT_VERSION);
    for (const instance of [original, resumed]) advance(instance, 300);
    expect(resumed.capture()).toEqual(original.capture());
    expect(resumed.drainEvents()).toEqual(original.drainEvents());
    expect(resumed.observe().dodge!.throwSerial).toBeGreaterThan(0);
    const current = resumed.capture();
    for (const version of [23, 24, 27])
      expect(() => resumed.restore({ ...current, version })).toThrow("Incompatible Snowball clearing checkpoint");
    expect(resumed.capture()).toEqual(current);
  });
});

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
    expect(session.observe().players[0].x).toBe(245 * F);
    session.restore(session.capture());
  });

  it("keeps the held ball in the cut and rejects one-unit overhangs on either alias", () => {
    const session = fixture();
    const setup = session.capture();
    const holder = setup.state.players[0];
    Object.assign(holder, { x: 78873 - 76 * F, y: 76 * F, heading: 32 });
    session.restore(setup);
    session.stepParticipants({ [holder.id]: { aim: 32 } });
    const saved = session.capture();
    const ball = saved.state.dodge!.balls[0].physical;
    expect(ball.x + ball.y).toBe(80321);
    expect(ball.x).toBeGreaterThan(holder.x);
    expect(ball.y).toBeGreaterThan(holder.y);
    session.restore(saved);
    for (const perturb of ["primary", "pool", "both"]) {
      const invalid = JSON.parse(JSON.stringify(saved)) as typeof saved;
      if (perturb !== "pool") invalid.state.ball.x++;
      if (perturb !== "primary") invalid.state.dodge!.balls[0].physical.x++;
      expect(() => session.restore(invalid)).toThrow(/Invalid Snowball/);
      expect(session.capture()).toEqual(saved);
    }
  });

  it("spends a snowball on cover without creating a shared pickup", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[4], { x: 48 * F, y: -43 * F });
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

  it.each([{ moveY: 1 }, { duckHeld: true }, { slide: true }])(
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
      lastX: -145 * F - 1, lastY: 0,
    });
    Object.assign(shot.physical, {
      x: -145 * F - 1, y: 0, z: SNOWBALL_STANDING_HEIGHT, vx: DODGE.quickSpeed, vy: 0, vz: 0,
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
    const between = { ...session.capture(), version: 27 };
    expect(between.state.phase).toBe("goal");
    const held = between.state.dodge!.balls[0];
    const athlete = between.state.players.find(p => p.id === held.mode.holderId)!;
    Object.assign(athlete, { x: -233 * F, y: 75 * F, heading: 96 });
    Object.assign(held.physical, { x: -237 * F, y: 79 * F });
    Object.assign(between.state.ball, held.physical);
    session.restore(JSON.parse(JSON.stringify(between)));
    const upgraded = session.capture();
    expect(upgraded.state.ball.y - upgraded.state.ball.x).toBe(80321);
    expect(upgraded.state.ball).toEqual(upgraded.state.dodge!.balls[0].physical);
    session.restore(upgraded);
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
    const legacy = { ...session.capture(), version: 27 };
    const record = legacy.state.dodge!.balls[0];
    const holder = legacy.state.players.find(p => p.id === record.mode.holderId)!;
    Object.assign(holder, { x: 233 * F, y: 75 * F, heading: 32 });
    Object.assign(record.physical, { x: 237 * F, y: 79 * F });
    Object.assign(legacy.state.ball, record.physical);
    session.restore(legacy);
    const restored = session.capture();
    expect(restored.version).toBe(CHECKPOINT_VERSION);
    expect(restored.state.ball.x + restored.state.ball.y).toBe(80321);
    expect(restored.state.ball).toEqual(restored.state.dodge!.balls[0].physical);
    expect(restored.state.phase).toBe("results");
    session.restore(restored);
  });

  it.each([20, 21, 22])("rejects v%i team Snowball checkpoints without replacing the live match", version => {
    const session = fixture();
    const current = session.capture();
    expect(() => session.restore({ ...structuredClone(current), version })).toThrow("Incompatible Snowball clearing checkpoint");
    expect(session.capture()).toEqual(current);
  });

  it.each([1, 9, SNOWBALL_DIVE_TICKS])("damages and interrupts a dive on travel tick %i", travelTick => {
    const session = fixture();
    const checkpoint = session.capture();
    const id = "player-4";
    Object.assign(checkpoint.state.players[4], { x: -135 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants();
    if (travelTick > 1) {
      session.stepParticipants({ [id]: { moveX: 1, aim: 128, slide: true } });
      advance(session, travelTick - 2);
      session.restore(JSON.parse(JSON.stringify(session.capture())));
      expect(session.observe().players[4].slideHeading).toBe(0);
    }
    incoming(session);
    session.stepParticipants(travelTick === 1 ? { [id]: { moveX: 1, aim: 128, slide: true } } : {});
    expect(session.observe().players[4]).toMatchObject({
      slideTicks: 0, slideRecovery: 0, immunityTicks: SNOWBALL_IMMUNITY_TICKS, vx: 0, vy: 0,
    });
    expect(session.observe().dodge!.athletes[id].lives).toBe(2);
    expect(session.drainEvents().filter(e => e.type === "dodge-ding")).toHaveLength(1);
    expect(heldBy(session)).toContain(id);
  });

  it("can avoid a crossing shot by moving sideways and restores during dive recovery", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[4], { x: -124 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants();
    incoming(session, 1, -9 * F);
    const still = fixture();
    still.restore(session.capture());
    advance(still, 8);
    expect(still.observe().dodge!.athletes["player-4"].lives).toBe(2);
    session.stepParticipants({ "player-4": { moveY: 1, aim: 128, slide: true } });
    expect(session.observe().players[4].y).toBeGreaterThan(0);
    expect(session.observe().dodge!.athletes["player-4"].lives).toBe(3);
    advance(session, SNOWBALL_DIVE_TICKS - 1);
    const saved = session.capture();
    expect(saved.state.players[4].slideRecovery).toBe(SNOWBALL_DIVE_RECOVERY_TICKS);
    const resumed = fixture();
    resumed.restore(JSON.parse(JSON.stringify(saved)));
    for (const match of [session, resumed]) {
      advance(match, SNOWBALL_DIVE_RECOVERY_TICKS, { "player-4": { strikePressed: true, strikeHeld: true } });
      expect(match.observe().players[4]).toMatchObject({ slideRecovery: 0, charging: false });
    }
    expect(resumed.capture()).toEqual(session.capture());
  });

  it("restores each dive tick and rejects a spent cooldown during travel or recovery", () => {
    const session = fixture();
    const resumed = fixture();
    session.stepParticipants({ "player-4": { moveY: 1, slide: true } });
    for (let i = 0; i < SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS - 1; i++) {
      const saved = session.capture();
      resumed.restore(saved);
      const invalid = structuredClone(saved);
      invalid.state.players[4].slideReady = saved.state.tick;
      expect(() => resumed.restore(invalid)).toThrow(/Invalid Snowball athlete/);
      expect(resumed.capture()).toEqual(saved);
      session.stepParticipants();
    }
  });

  it("brakes after launch and restores jog pace during the landing lock", () => {
    const session = fixture();
    const saved = session.capture();
    const id = "player-4", startY = -65 * F;
    Object.assign(saved.state.players[4], { x: 108 * F, y: startY });
    session.restore(saved);
    session.stepParticipants({ [id]: { slide: true, moveY: 1, aim: 128 } });
    const player = () => session.observe().players[4];
    expect(player().slideHeading).toBe(64);
    expect((player().y - startY) / F).toBeGreaterThan(6);
    advance(session, SNOWBALL_DIVE_TICKS - 1);
    expect((player().y - startY) / F).toBeCloseTo(43, 1);
    expect(player().vy).toBeLessThan(RULES.runSpeed / 3);
    advance(session, 9, { [id]: { moveY: 1 } });
    expect(player()).toMatchObject({ vy: RULES.runSpeed, slideRecovery: SNOWBALL_DIVE_RECOVERY_TICKS - 9 });
    advance(session, SNOWBALL_DIVE_RECOVERY_TICKS - 9, { [id]: { moveY: 1 } });
    expect(player().slideRecovery).toBe(0);
    expect(heldBy(session)).toContain(id);
  });

  it("consumes simultaneous contacts and the last protected tick, then damages on hit tick plus 120", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const target = checkpoint.state.players[4];
    Object.assign(target, { x: -135 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants();
    incoming(session, 2);
    session.stepParticipants();
    const hitTick = session.getTick();
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(2);
    expect(session.observe().dodge!.balls.filter(b => b.mode.state === "hostile-flight")).toHaveLength(0);
    expect(session.drainEvents().filter(e => e.type === "dodge-ding")).toHaveLength(1);
    advance(session, SNOWBALL_IMMUNITY_TICKS - 2);
    incoming(session);
    session.stepParticipants({ [target.id]: { strikePressed: true, strikeHeld: true } });
    expect(session.getTick()).toBe(hitTick + SNOWBALL_IMMUNITY_TICKS - 1);
    expect(session.observe().players[4]).toMatchObject({ immunityTicks: 1, staggerTicks: 0, charging: true });
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(2);
    expect(session.drainEvents().filter(e => e.type === "dodge-ding")).toHaveLength(0);
    incoming(session);
    session.stepParticipants();
    expect(session.getTick()).toBe(hitTick + SNOWBALL_IMMUNITY_TICKS);
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(1);
    expect(session.observe().players[4]).toMatchObject({ immunityTicks: SNOWBALL_IMMUNITY_TICKS, charging: false });
  });

  it("completes a committed standing windup when a dive is pressed", () => {
    const session = fixture();
    const id = "player-0";
    session.stepParticipants({ [id]: { aim: 128, strikePressed: true, strikeHeld: true } });
    session.stepParticipants({ [id]: { strikeReleased: true } });
    expect(session.observe().dodge!.athletes[id].pendingThrow).not.toBeNull();
    session.stepParticipants({ [id]: { slide: true, aim: 0 } });
    expect(session.observe().players[0]).toMatchObject({ slideTicks: 0, charging: false });
    expect(session.observe().dodge!.athletes[id].pendingThrow).toMatchObject({
      heading: 128, height: SNOWBALL_STANDING_HEIGHT,
    });
    advance(session, DODGE.throwTell - 1);
    expect(heldBy(session)).not.toContain(id);
    expect(session.drainEvents().filter(e => e.type === "dodge-throw" && e.playerId === id)).toHaveLength(1);
  });

  it.each([
    { y: 39, duckHeld: true, low: false, lives: 3, cover: "yard-mound" },
    { y: 39, duckHeld: false, low: false, lives: 2, cover: undefined },
    { y: 64, duckHeld: true, low: false, lives: 2, cover: undefined },
    { y: 39, duckHeld: false, low: true, lives: 3, cover: "yard-mound" },
  ])("resolves cover by alignment, crouch, and release height %j", ({ y, duckHeld, low, lives, cover }) => {
    const session = fixture();
    const checkpoint = session.capture();
    const [shooter, , , , target] = checkpoint.state.players;
    Object.assign(shooter, { x: -179 * F, y: y * F });
    Object.assign(target, { x: -89 * F, y: y * F });
    session.restore(checkpoint);
    session.stepParticipants({ [shooter.id]: { aim: 0, duckHeld: low, strikePressed: true, strikeReleased: true } });
    advance(session, 35, { [target.id]: { duckHeld } });
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(lives);
    const splat = session.drainEvents().find(e => e.type === "snow-splat");
    expect(splat?.coverId).toBe(cover);
  });

  it.each([false, true])("tall cover blocks throws with crouched release %s", duckHeld => {
    const session = fixture();
    const checkpoint = session.capture();
    const [shooter, , , , target] = checkpoint.state.players;
    Object.assign(shooter, { x: -170 * F, y: -24 * F });
    Object.assign(target, { x: -122 * F, y: -24 * F });
    session.restore(checkpoint);
    session.stepParticipants({ [shooter.id]: { aim: 0, duckHeld, strikePressed: true, strikeReleased: true } });
    advance(session, 24);
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(3);
    expect(session.drainEvents()).toContainEqual(expect.objectContaining({
      type: "snow-splat", coverId: "yard-spruce",
    }));
  });

  it("spends an obstructed low throw at the muzzle on the launch tick", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const id = "player-0";
    Object.assign(checkpoint.state.players[0], { x: -161 * F, y: 39 * F });
    session.restore(checkpoint);
    session.stepParticipants({ [id]: { aim: 0, duckHeld: true, strikePressed: true, strikeReleased: true } });
    advance(session, DODGE.throwTell);
    expect(heldBy(session)).not.toContain(id);
    expect(session.observe().dodge!.balls.some(b => b.mode.passerId === id)).toBe(false);
    expect(session.drainEvents()).toContainEqual(expect.objectContaining({
      type: "snow-splat", contact: "cover", coverId: "yard-mound", tick: session.getTick(),
    }));
    session.restore(session.capture());
  });

  it("sweeps across a close target on the first substep using the windup heading", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const [shooter, , , , target] = checkpoint.state.players;
    Object.assign(shooter, { x: -135 * F, y: 0 });
    Object.assign(target, { x: -121 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants({ [shooter.id]: { aim: 0, strikePressed: true, strikeReleased: true } });
    advance(session, DODGE.throwTell, { [shooter.id]: { aim: 128 } });
    const shot = session.observe().dodge!.balls.find(b => b.mode.passerId === shooter.id);
    expect(shot?.physical).toMatchObject({ x: -124 * F, y: 0, vx: DODGE.quickSpeed });
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(3);
    session.restore(JSON.parse(JSON.stringify(session.capture())));
    session.stepParticipants();
    expect(session.observe().dodge!.athletes[target.id].lives).toBe(2);
  });

  it("interrupts a windup if a shot hits on its launch deadline", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const target = checkpoint.state.players[4];
    Object.assign(target, { x: -135 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants({ [target.id]: { aim: 0, strikePressed: true, strikeReleased: true } });
    advance(session, DODGE.throwTell - 1);
    incoming(session);
    session.stepParticipants();
    expect(session.observe().dodge!.athletes[target.id]).toMatchObject({ lives: 2, pendingThrow: null });
    expect(heldBy(session)).toContain(target.id);
    expect(session.drainEvents()).not.toContainEqual(expect.objectContaining({ type: "dodge-throw" }));
  });

  it("gives a hit precedence over a fake while keeping the surviving athlete's ball", () => {
    const session = fixture();
    const id = "player-4";
    session.stepParticipants({ [id]: { strikePressed: true, strikeHeld: true } });
    incoming(session);
    session.stepParticipants({ [id]: { fake: true } });
    expect(session.observe().dodge!.athletes[id]).toMatchObject({ lives: 2, pendingThrow: null });
    expect(heldBy(session)).toContain(id);
    expect(session.observe().players.find(p => p.id === id)).toMatchObject({
      charging: false, actionReady: 0,
    });
    const events = session.drainEvents().map(e => e.type);
    expect(events).toContain("dodge-ding");
    expect(events).not.toContain("snowball-fake");
    expect(events).not.toContain("dodge-throw");
  });

  it.each([
    [false, SNOWBALL_STANDING_HEIGHT, SNOWBALL_FLIGHT_TICKS],
    [true, SNOWBALL_DUCK_HEIGHT, SNOWBALL_LOW_FLIGHT_TICKS],
  ])("latches crouched release %s and applies its full flight lifetime", (duckHeld, z, lifetime) => {
    const session = fixture();
    const checkpoint = session.capture();
    const shooter = checkpoint.state.players[0];
    Object.assign(shooter, { x: -220 * F, y: -71 * F });
    session.restore(checkpoint);
    session.stepParticipants({ [shooter.id]: { aim: 0, duckHeld, strikePressed: true, strikeReleased: true } });
    advance(session, DODGE.throwTell);
    const flight = () => session.observe().dodge!.balls.find(b => b.mode.state === "hostile-flight");
    expect(flight()?.physical).toMatchObject({ z, vz: 0 });
    const saved = session.capture();
    session.restore(JSON.parse(JSON.stringify(saved)));
    advance(session, lifetime - 1);
    expect(flight()).toBeDefined();
    session.stepParticipants();
    expect(flight()).toBeUndefined();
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
