import { describe, expect, it } from "vitest";
import { DeterministicRandom } from "@onepage/game-simulation/random";
import { createCryptballSession, createInitialState, stepState } from "../sim/session";
import type { CommandFrame, State } from "../sim/contract";
import { snowballHideGoal } from "../sim/modes/snowball/ai";
import { coverContact, coverTime, routeSnowball, snowballCanStand } from "../sim/modes/snowball/geometry";
import {
  SNOW_BODY_RADIUS, SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH,
  SNOWBALL_DIVE_TICKS, SNOWBALL_DIVE_RECOVERY_TICKS, SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_DUCK_HEIGHT,
  SNOWBALL_IMMUNITY_TICKS, snowballFlightTicks,
  SNOWBALL_FLIGHT_TICKS, SNOWBALL_GATHER_TICKS, SNOWBALL_LOW_FLIGHT_TICKS,
  SNOWBALL_MAX_SHOTS, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS, snowballDodgePhase, snowballSpawnMarks,
} from "../sim/modes/snowball/spec";
import { aimHeading, FIXED as F, RULES } from "../sim/rules";

const ids = ["player-2", "player-7"];
const fullRoster = Array.from({ length: 8 }, (_, index) => `player-${index}`);
const options = { mode: "practice", sportId: "snowball", snowballActiveIds: ids } as const;

function fixture(activeIds = ids) {
  const s = createInitialState("practice", {}, "snowball", undefined, 7, activeIds);
  s.controllers = s.players.map((p) => ({
    id: p.id, team: 0, playerId: p.id, active: true, canSwitch: false,
    pendingSwitch: null, switchReady: 0, revision: 0,
  }));
  const random = new DeterministicRandom([{ owner: "cryptball", name: "ai", seed: 7 }]);
  const tick = (commands: Record<string, CommandFrame> = {}) => stepState(s, {}, random, commands);
  return { s, tick, snow: s.snowball!, a: s.players[0], b: s.players[1] };
}

function fire(s: State, ownerId: string, x: number, y: number, z: number, reverse = false) {
  const snow = s.snowball!;
  snow.shots.push({
    ownerId, sequence: ++snow.athletes[ownerId].sequence, x: x * F, y: y * F,
    z, vx: (reverse ? -5 : 5) * F, vy: 0,
    spawnTick: s.tick, expiresTick: s.tick + snowballFlightTicks(z),
  });
}

describe("Snowball free-for-all", () => {
  it("keeps sparse seats, team zero ownership, and separate duel marks", () => {
    const session = createCryptballSession({ ...options, snowballActiveIds: [...ids].reverse() });
    const { state } = session.capture();
    expect(state.players.map((p) => [p.id, p.team])).toEqual(ids.map((id) => [id, 0]));
    expect(Math.abs(state.players[0].x - state.players[1].x)).toBe(410 * F);
    expect(state.dodge).toBeNull();
    session.restore(session.capture());
    expect(() => createCryptballSession({ ...options, snowballActiveIds: [ids[0], ids[0]] })).toThrow();
  });

  it.each([
    { count: 2, marks: [[-205, 0], [205, 0]], tie: [1, 0] },
    { count: 3, marks: [[205, 0], [-205, 0], [10, 67]], tie: [1, 2, 0] },
    { count: 4, marks: [[10, 67], [-205, 0], [205, 0], [116, -66]], tie: [3, 1, 2, 0] },
    { count: 5, marks: [[116, -66], [10, 67], [-205, 0], [205, 0], [-116, 66]], tie: [2, 0, 1, 3, 4] },
    { count: 6, marks: [[10, 67], [-116, 66], [116, -66], [-205, 0], [205, 0], [116, 66]], tie: [0, 4, 3, 1, 2, 5] },
    { count: 7, marks: [[116, -66], [205, 0], [-223, -66], [-116, 66], [-205, 0], [10, 67], [116, 66]], tie: [0, 1, 6, 4, 5, 2, 3] },
  ])("preserves legacy seed-7 marks and tie order for $count players", ({ count, marks, tie }) => {
    const { s, snow } = fixture(fullRoster.slice(0, count));
    expect(s.players.map(({ x, y }) => [x / F, y / F])).toEqual(marks);
    expect(snow.tieOrder).toEqual(tie.map((index) => fullRoster[index]));
  });

  it("assigns the eight-player marks reproducibly and preserves the seeded tie order", () => {
    const setup = { ...options, seed: 7, snowballActiveIds: fullRoster };
    const start = createCryptballSession(setup).capture();
    const marks = start.state.players.map(({ x, y }) => [x / F, y / F]);
    expect(marks).toHaveLength(8);
    expect(marks).toEqual(expect.arrayContaining([
      [-220, 42], [220, 42], [-220, -66], [112, 69], [-112, 69], [88, -66], [220, -66], [0, 69],
    ]));
    expect(start.state.snowball!.tieOrder).toEqual([2, 0, 1, 4, 5, 6, 7, 3].map((index) => fullRoster[index]));
    expect(createCryptballSession({ ...setup, snowballActiveIds: [...fullRoster].reverse() }).capture()).toEqual(start);
    const replica = createCryptballSession({ ...setup, seed: 71337 });
    expect(replica.capture().state.players.map(({ x, y }) => [x / F, y / F])).not.toEqual(marks);
    replica.restore(JSON.parse(JSON.stringify(start)));
    expect(replica.capture()).toEqual(start);
  });

  it("allows 25 of 56 opening quick throws against still targets, with first contact after 31 ticks", () => {
    const contactTicks: number[] = [];
    let trials = 0;
    for (const shooter of fullRoster) {
      for (const target of fullRoster) {
        if (shooter === target) continue;
        trials++;
        const { s, snow, tick } = fixture(fullRoster);
        const from = s.players.find(({ id }) => id === shooter)!;
        const to = s.players.find(({ id }) => id === target)!;
        const aim = aimHeading(to.x - from.x, to.y - from.y);
        tick({ [shooter]: { strikePressed: true, strikeReleased: true, aim } });
        const releaseTick = s.tick;
        for (let i = 0; i < SNOWBALL_THROW_TICKS + SNOWBALL_FLIGHT_TICKS; i++) {
          tick();
          if (snow.athletes[target].health === 2) {
            contactTicks.push(s.tick - releaseTick);
            break;
          }
        }
      }
    }
    expect(trials).toBe(56);
    expect(contactTicks).toHaveLength(25);
    expect(Math.min(...contactTicks)).toBe(31);
  });

  it("gathers once, cancels movement on the completion tick, and requires a fresh press", () => {
    const { tick, snow, a } = fixture();
    const athlete = snow.athletes[a.id];
    athlete.phase = "empty";
    const press = () => tick({ [a.id]: { strikePressed: true, strikeHeld: true } });
    press();
    for (let i = 1; i < SNOWBALL_GATHER_TICKS; i++) tick();
    tick({ [a.id]: { moveX: 0.2 } });
    expect(athlete.phase).toBe("empty");
    press();
    for (let i = 0; i < SNOWBALL_GATHER_TICKS + 1; i++)
      tick({ [a.id]: { strikeHeld: true, moveX: 0.1 } });
    expect(athlete.phase).toBe("ready");
    tick({ [a.id]: { strikeReleased: true } });
    expect(athlete.phase).toBe("ready");
    press();
    tick({ [a.id]: { strikeReleased: true, aim: 0 } });
    expect(athlete.phase).toBe("throw");
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) tick({ [a.id]: { cancel: true } });
    expect(snow.shots).toHaveLength(1);
    expect(athlete.phase).toBe("empty");
  });

  it("discards the pack when a snowball hits on the completion tick", () => {
    const { s, tick, snow, a, b } = fixture();
    a.x = -180 * F;
    a.y = -65 * F;
    const athlete = snow.athletes[a.id];
    athlete.phase = "empty";
    tick({ [a.id]: { pack: true } });
    for (let i = 1; i < SNOWBALL_GATHER_TICKS; i++) tick();
    expect(athlete.phase).toBe("gather");
    fire(s, b.id, -192, -65, SNOWBALL_STANDING_HEIGHT);
    tick();
    expect(athlete).toMatchObject({ health: 2, phase: "empty" });
    for (let i = 0; i < SNOWBALL_GATHER_TICKS; i++) tick();
    expect(athlete.phase).toBe("empty");
  });

  it("gives a hit precedence over a fake while keeping the surviving athlete's ball", () => {
    const { s, tick, snow, a, b } = fixture();
    a.x = -180 * F;
    a.y = -65 * F;
    tick({ [a.id]: { strikePressed: true, strikeHeld: true } });
    fire(s, b.id, -192, -65, SNOWBALL_STANDING_HEIGHT);
    tick({ [a.id]: { fake: true } });
    expect(snow.athletes[a.id]).toMatchObject({ health: 2, phase: "ready", sequence: 0 });
    expect(a.actionReady).toBe(0);
    expect(s.events.map(e => e.type)).toEqual(["snowball-splat", "snowball-hit"]);
  });

  it("packs again while the first volley remains airborne", () => {
    const { tick, snow, a } = fixture();
    a.x = -180 * F;
    a.y = -65 * F;
    const release = () => tick({ [a.id]: { strikePressed: true, strikeReleased: true, aim: 0 } });
    release();
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) tick();
    tick({ [a.id]: { strikePressed: true } });
    for (let i = 0; i < SNOWBALL_GATHER_TICKS; i++) tick();
    release();
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) tick();
    expect(snow.shots.map((shot) => shot.sequence)).toEqual([1, 2]);
    expect(SNOWBALL_MAX_SHOTS).toBe(24);
  });

  it("packs only while empty and standing, without queuing a moving press", () => {
    const { tick, snow, a } = fixture();
    const command = (frame: CommandFrame) => tick({ [a.id]: frame });
    const athlete = snow.athletes[a.id];
    command({ pack: true });
    expect(athlete.phase).toBe("ready");
    athlete.phase = "empty";
    command({ pack: true, moveX: 1 });
    command({});
    expect(athlete.phase).toBe("empty");
    command({ pack: true, duckHeld: true });
    command({ pack: true, cancel: true });
    expect(athlete.phase).toBe("empty");
    command({ pack: true });
    expect(athlete.phase).toBe("gather");
    for (let i = 1; i < SNOWBALL_GATHER_TICKS; i++) command({});
    expect(athlete.phase).toBe("gather");
    command({});
    expect(athlete.phase).toBe("ready");
  });

  it("locks dive travel to movement, lets a held charge release and suppresses crouching and packing", () => {
    const { tick, snow, a, s } = fixture();
    const command = (frame: CommandFrame) => tick({ [a.id]: frame });
    const athlete = snow.athletes[a.id];
    Object.assign(a, { x: 108 * F, y: -65 * F, heading: 0 });
    command({ strikePressed: true, strikeHeld: true });
    expect(athlete.phase).toBe("charge");
    command({ slide: true, duckHeld: true, pack: true, strikeReleased: true, moveY: 1, aim: 0 });
    expect(athlete).toMatchObject({ phase: "throw", ducking: false, releaseHeight: SNOWBALL_DUCK_HEIGHT });
    expect(a.heading).toBe(0);
    expect(a.slideHeading).toBe(64);
    expect((a.y + 65 * F) / F).toBeGreaterThan(6);
    let lastSpeed = a.vy;
    for (let i = 1; i < SNOWBALL_DIVE_TICKS; i++) {
      expect(snowballDodgePhase(a)).toBe("travel");
      command({ moveX: 1, aim: 128, duckHeld: true, strikePressed: true });
      expect(a.vy).toBeLessThan(lastSpeed);
      lastSpeed = a.vy;
    }
    expect(a.x).toBe(108 * F);
    const travel = (a.y + 65 * F) / F;
    expect(travel).toBeCloseTo(43, 1);
    for (let i = 0; i < SNOWBALL_DIVE_RECOVERY_TICKS; i++) {
      expect(snowballDodgePhase(a)).toBe("recover");
      command({ moveX: 1, duckHeld: true, pack: true, slide: true, strikePressed: true });
      expect(a.vx).toBeLessThan(RULES.runSpeed);
      expect(athlete).toMatchObject({ phase: "empty", ducking: false });
    }
    const recovery = (a.x - 108 * F) / F;
    expect(travel + recovery).toBeLessThan(RULES.runSpeed * (SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS) / (F * RULES.hz));
    command({ duckHeld: true });
    expect(snowballDodgePhase(a)).toBeNull();
    expect(athlete.ducking).toBe(true);
    for (let i = SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS + 1; i < SNOWBALL_DIVE_REUSE_TICKS; i++)
      command({ slide: true });
    expect(a.slideReady - s.tick).toBe(1);
    expect(s.events.filter((e) => e.type === "slide")).toHaveLength(1);
    command({ slide: true, aim: 128 });
    expect(a.slideHeading).toBe(128);
    expect(a.slideReady - s.tick).toBe(SNOWBALL_DIVE_REUSE_TICKS);
  });

  it("does not pack on dodge entry or the last recovery tick while empty", () => {
    const { tick, snow, a } = fixture();
    const athlete = snow.athletes[a.id];
    athlete.phase = "empty";
    tick({ [a.id]: { pack: true, slide: true } });
    expect(athlete.phase).toBe("empty");
    for (let i = 1; i < SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS - 1; i++) tick();
    tick({ [a.id]: { pack: true } });
    expect(athlete.phase).toBe("empty");
    expect(snowballDodgePhase(a)).toBeNull();
    tick({ [a.id]: { pack: true } });
    expect(athlete.phase).toBe("gather");
  });

  it("lets a high shot miss a lateral dive and hit a farther athlete", () => {
    const { s, tick, snow, a, b } = fixture([...ids, "player-6"].sort());
    const farther = s.players[2];
    Object.assign(b, { x: 99 * F, y: 65 * F });
    Object.assign(farther, { x: 113 * F, y: 65 * F });
    fire(s, a.id, 76, 65, SNOWBALL_STANDING_HEIGHT);
    tick({ [b.id]: { slide: true, moveY: -1 } });
    expect(snow.shots).toHaveLength(1);
    expect(s.events.every((event) => event.type !== "snowball-splat")).toBe(true);
    for (let i = 0; i < 6; i++) tick();
    expect(snow.athletes[b.id].health).toBe(3);
    expect(snow.athletes[farther.id].health).toBe(2);
  });

  it.each([1, 9, SNOWBALL_DIVE_TICKS].flatMap((hitTick) =>
    [SNOWBALL_STANDING_HEIGHT, SNOWBALL_DUCK_HEIGHT].map((height) => ({ hitTick, height })),
  ))("hits on dive tick $hitTick at height $height", ({ height, hitTick }) => {
    const { s, tick, snow, a, b } = fixture();
    Object.assign(b, { x: 0, y: -65 * F });
    const dive = { [b.id]: { slide: true, moveX: -1 } };
    for (let i = 1; i < hitTick; i++) tick(i === 1 ? dive : {});
    fire(s, a.id, b.x / F - 11, -65, height);
    tick(hitTick === 1 ? dive : {});
    expect(snow.athletes[b.id]).toMatchObject({ health: 2, phase: "ready" });
    expect(snowballDodgePhase(b)).toBeNull();
    expect(b.staggerTicks).toBeGreaterThan(0);
    expect(b.slideReady - s.tick).toBe(SNOWBALL_DIVE_REUSE_TICKS - hitTick + 1);
    expect(s.events.filter((event) => event.type === "slide-recover")).toHaveLength(0);
  });

  it("consumes a protected contact without damage or stagger through tick 119", () => {
    const { s, tick, snow, a, b } = fixture();
    Object.assign(b, { x: 0, y: -65 * F });
    fire(s, a.id, -11, -65, SNOWBALL_STANDING_HEIGHT);
    tick();
    const hitTick = s.tick;
    const athlete = snow.athletes[b.id];
    expect(athlete.invulnerableUntil).toBe(hitTick + SNOWBALL_IMMUNITY_TICKS);
    expect(b.immunityTicks).toBe(SNOWBALL_IMMUNITY_TICKS);
    for (let i = 1; i < SNOWBALL_IMMUNITY_TICKS - 1; i++) tick();
    fire(s, a.id, -11, -65, SNOWBALL_STANDING_HEIGHT);
    tick({ [b.id]: { slide: true, moveX: -1 } });
    expect(athlete.invulnerableUntil).toBe(hitTick + SNOWBALL_IMMUNITY_TICKS);
    expect(athlete.health).toBe(2);
    expect(b.immunityTicks).toBe(1);
    expect(b.staggerTicks).toBe(0);
    expect(snowballDodgePhase(b)).toBe("travel");
    expect(snow.athletes[a.id].hits).toBe(1);
    expect(snow.shots).toHaveLength(0);
    fire(s, a.id, b.x / F - 11, -65, SNOWBALL_DUCK_HEIGHT);
    tick();
    expect(s.tick).toBe(hitTick + SNOWBALL_IMMUNITY_TICKS);
    expect(athlete.health).toBe(1);
    expect(b.immunityTicks).toBe(SNOWBALL_IMMUNITY_TICKS);
    expect(snowballDodgePhase(b)).toBeNull();
    expect(snow.athletes[a.id].hits).toBe(2);
  });

  it("completes a committed standing windup when a dive is pressed", () => {
    const { a, snow, tick } = fixture();
    tick({ [a.id]: { strikePressed: true, strikeReleased: true, aim: 0 } });
    expect(snow.athletes[a.id].phase).toBe("throw");
    tick({ [a.id]: { slide: true, aim: 128 } });
    expect(a.slideTicks).toBe(0);
    expect(snow.athletes[a.id].phase).toBe("throw");
    for (let i = 1; i < SNOWBALL_THROW_TICKS; i++) tick();
    expect(snow.athletes[a.id]).toMatchObject({ phase: "empty", sequence: 1, releaseHeight: SNOWBALL_STANDING_HEIGHT });
  });

  it("keeps low throws committed and caps their flight at half the standing-shot lifetime", () => {
    const { a, snow, tick } = fixture();
    Object.assign(a, { x: -180 * F, y: -65 * F });
    tick({ [a.id]: { strikePressed: true, strikeReleased: true, duckHeld: true, aim: 0 } });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++)
      tick({ [a.id]: { slide: true, cancel: true, aim: 128 } });
    const [shot] = snow.shots;
    expect(shot.z).toBe(SNOWBALL_DUCK_HEIGHT);
    expect(shot.vx).toBeGreaterThan(0);
    expect(a.slideReady).toBe(0);
    expect(shot.expiresTick - shot.spawnTick).toBe(SNOWBALL_LOW_FLIGHT_TICKS);
    for (let i = 1; i < SNOWBALL_LOW_FLIGHT_TICKS; i++) tick();
    expect(snow.shots).toHaveLength(1);
    tick();
    expect(snow.shots).toHaveLength(0);
  });

  it.each([
    { low: false, initialHealth: 3, damage: 1 },
    { low: true, initialHealth: 3, damage: 1 },
    { low: true, initialHealth: 1, damage: 1 },
  ])("replays a throw from 110 units against a dodger (low=$low, health=$initialHealth)", ({ low, initialHealth, damage }) => {
    const session = createCryptballSession({ ...options, snowballActiveIds: ["player-0", ...ids] });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, team: 0, playerId: p.id, active: true })));
    const setup = session.capture();
    const [attacker, defender] = setup.state.players;
    Object.assign(attacker, { x: -150 * F, y: -65 * F });
    Object.assign(defender, { x: -40 * F, y: -65 * F });
    const athletes = setup.state.snowball!.athletes;
    athletes[defender.id].health = initialHealth;
    athletes[attacker.id].hits = 3 - initialHealth;
    session.restore(setup);

    session.stepParticipants({ [attacker.id]: { aim: 0, strikePressed: true, strikeHeld: true } });
    session.stepParticipants({ [attacker.id]: { aim: 0, duckHeld: low, strikeReleased: true } });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) session.stepParticipants({});
    let dodged = false;
    for (let i = 0; i < SNOWBALL_FLIGHT_TICKS; i++) {
      const [shot] = session.observe().snowball!.shots;
      if (!shot) break;
      if (!dodged && defender.x - shot.x <= 22 * F) {
        dodged = true;
        session.stepParticipants({ [defender.id]: { slide: true, moveX: -1 } });
      } else session.stepParticipants({});
      if (session.observe().snowball!.athletes[defender.id].health < initialHealth) break;
    }
    expect(dodged).toBe(true);
    const checkpoint = session.capture();
    const target = checkpoint.state.snowball!.athletes[defender.id];
    expect(target.health).toBe(initialHealth - damage);
    expect(target.eliminatedTick !== null).toBe(target.health === 0);
    expect(target.eliminatedBy).toBe(target.health === 0 ? attacker.id : undefined);
    if (damage) {
      const player = checkpoint.state.players.find(p => p.id === defender.id)!;
      expect(snowballDodgePhase(player)).toBeNull();
      expect(player.slideReady).toBeGreaterThan(0);
    }
    const replica = createCryptballSession(options);
    replica.restore(checkpoint);
    if (target.health === 0) {
      const legacy = structuredClone(checkpoint);
      delete legacy.state.snowball!.athletes[defender.id].eliminatedBy;
      replica.restore(legacy);
      expect(replica.capture()).toEqual(legacy);
      for (const eliminatedBy of [defender.id, "player-99", undefined]) {
        const corrupt = structuredClone(checkpoint);
        if (eliminatedBy === undefined) corrupt.state.snowball!.athletes[attacker.id].eliminatedBy = defender.id;
        else corrupt.state.snowball!.athletes[defender.id].eliminatedBy = eliminatedBy;
        expect(() => replica.restore(corrupt)).toThrow(/Invalid Snowball checkpoint/);
        expect(replica.capture()).toEqual(legacy);
      }
      replica.restore(checkpoint);
    }
    for (let i = 0; i < SNOWBALL_DIVE_REUSE_TICKS; i++) {
      session.stepParticipants({});
      replica.stepParticipants({});
    }
    expect(replica.capture()).toEqual(session.capture());
  });

  it.each([
    { obstacle: "cabin", x: -109, y: -44, limit: -97.5 },
    { obstacle: "firewood crib", x: 106, y: -37, limit: 115.5 },
    { obstacle: "yard edge", x: 220, y: 65, limit: SNOW_HALF_LENGTH - SNOW_BODY_RADIUS / F },
  ])("keeps a human dodge inside the $obstacle boundary for its full travel", ({ x, y, limit }) => {
    const { a, tick } = fixture();
    Object.assign(a, { x: x * F, y: y * F });
    for (let frame = 0; frame < SNOWBALL_DIVE_TICKS; frame++) {
      tick({ [a.id]: { slide: frame === 0, moveX: 1 } });
      expect(a.x).toBeLessThanOrEqual(limit * F);
      expect(a.y).toBe(y * F);
    }
    expect(a.x).toBeGreaterThanOrEqual(limit * F - 2);
    tick();
    expect(snowballDodgePhase(a)).toBe("recover");
  });

  it("restores current low throws and rejects an invalid flight duration", () => {
    const session = createCryptballSession(options);
    session.step({ strikePressed: true, strikeReleased: true, duckHeld: true, aim: 0 });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) session.step({});
    const checkpoint = session.capture();
    const low = checkpoint.state.snowball!.shots.find((shot) => shot.z === SNOWBALL_DUCK_HEIGHT)!;
    expect(low.expiresTick - low.spawnTick).toBe(SNOWBALL_LOW_FLIGHT_TICKS);
    session.restore(checkpoint);
    low.expiresTick = low.spawnTick + SNOWBALL_FLIGHT_TICKS;
    expect(() => session.restore(checkpoint)).toThrow(/Invalid Snowball checkpoint/);
  });

  it("credits one damaging projectile and cancels a same-tick release", () => {
    const { s, tick, snow, a, b } = fixture([...ids, "player-6"].sort());
    const target = s.players[2];
    target.x = 0;
    target.y = -65 * F;
    const athlete = snow.athletes[target.id];
    Object.assign(athlete, { phase: "throw", actionEnd: 1 });
    fire(s, a.id, -13, -65, SNOWBALL_STANDING_HEIGHT);
    fire(s, b.id, -13, -65, SNOWBALL_STANDING_HEIGHT);
    tick();
    expect(athlete.health).toBe(2);
    expect(athlete.phase).toBe("empty");
    expect(snow.athletes[a.id].hits + snow.athletes[b.id].hits).toBe(1);
    expect(snow.shots).toHaveLength(0);
  });

  it("settles simultaneous final hits by kickoff order and freezes the match", () => {
    const { s, tick, snow, a, b } = fixture();
    for (const p of [a, b]) snow.athletes[p.id].health = 1;
    a.x = -20 * F; b.x = 20 * F;
    a.y = b.y = -65 * F;
    fire(s, a.id, 7, -65, SNOWBALL_STANDING_HEIGHT);
    fire(s, b.id, -7, -65, SNOWBALL_STANDING_HEIGHT, true);
    tick();
    expect(s.phase).toBe("results");
    expect(snow.winnerId).toBe(snow.tieOrder[0]);
    expect(snow.finishReason).toBe("simultaneous");
    expect(snow.athletes[a.id].eliminatedBy).toBe(b.id);
    expect(snow.athletes[b.id].eliminatedBy).toBe(a.id);
    expect(snow.tiebreakReason).toBe("seed");
    expect(snow.placements.map((p) => [p.place, p.health, p.hits])).toEqual([[1, 0, 1], [2, 0, 1]]);
    tick({ [a.id]: { strikePressed: true, moveX: 1 } });
    expect(a.x).toBe(-20 * F);
  });

  it("credits an airborne final hit after its thrower is eliminated", () => {
    const { s, tick, snow, a, b } = fixture(["player-0", ...ids]);
    const c = s.players[2]!;
    Object.assign(a, { x: -20 * F, y: -65 * F });
    Object.assign(b, { x: 20 * F, y: -65 * F });
    Object.assign(c, { x: 70 * F, y: -65 * F });
    snow.athletes[b.id].health = snow.athletes[c.id].health = 1;
    fire(s, a.id, 7, -65, SNOWBALL_STANDING_HEIGHT);
    fire(s, b.id, 52, -65, SNOWBALL_STANDING_HEIGHT);
    tick();
    expect(snow.athletes[b.id].eliminatedBy).toBe(a.id);
    expect(snow.athletes[c.id].health).toBe(1);
    for (let i = 0; i < 5 && s.phase !== "results"; i++) tick();
    expect(snow.winnerId).toBe(a.id);
    expect(snow.athletes[c.id].eliminatedBy).toBe(b.id);
    expect(snow.placements.find(p => p.place === 2)?.playerId).toBe(c.id);
  });

  it("ranks survivors by health at timeout", () => {
    const { s, tick, snow, a, b } = fixture();
    snow.clock = 1;
    snow.athletes[a.id].health = 2;
    tick();
    expect(s.phase).toBe("results");
    expect(snow.winnerId).toBe(b.id);
    expect(snow.tiebreakReason).toBe("health");
  });

  it.each([
    { name: "standing shot clears low cover", x: 115, y: -37, target: 176, z: SNOWBALL_STANDING_HEIGHT, duckHeld: false, damage: 1 },
    { name: "low cover blocks a low shot before a crouched target", x: 115, y: -37, target: 176, z: SNOWBALL_DUCK_HEIGHT, duckHeld: true, damage: 0, coverId: "yard-crib" },
    { name: "an exposed crouched target can be hit by a low shot", x: 115, y: -65, target: 171, z: SNOWBALL_DUCK_HEIGHT, duckHeld: true, damage: 1 },
    { name: "a high shot hits an exposed crouched target", x: 115, y: -65, target: 171, z: SNOWBALL_STANDING_HEIGHT, duckHeld: true, damage: 1 },
    { name: "crouching behind the firewood crib shelters against a high shot", x: 115, y: -37, target: 176, z: SNOWBALL_STANDING_HEIGHT, duckHeld: true, damage: 0, coverId: "yard-crib" },
    { name: "a trunk blocks a high flight", x: 63, y: 31, target: 99, z: SNOWBALL_STANDING_HEIGHT, duckHeld: false, damage: 0, coverId: "yard-birch" },
  ])("$name", ({ x, y, target, z, duckHeld, damage, coverId }) => {
    const { s, tick, snow, a, b } = fixture();
    a.x = -180 * F; a.y = 65 * F;
    b.x = target * F; b.y = y * F;
    fire(s, a.id, x, y, z);
    for (let i = 0; i < 12; i++) tick({ [b.id]: { duckHeld } });
    expect(snow.athletes[b.id].health).toBe(3 - damage);
    const splat = s.events.find((e) => e.type === "snowball-splat");
    expect(splat).toBeDefined();
    expect(splat?.coverId).toBe(coverId);
    if (coverId === "yard-crib" && z === SNOWBALL_STANDING_HEIGHT) {
      expect(splat?.z).toBe(SNOWBALL_DUCK_HEIGHT);
    } else {
      expect(splat?.z).toBeGreaterThan(z);
      expect(splat?.z).toBeLessThan((z === SNOWBALL_DUCK_HEIGHT ? 11 : 22) * F);
    }
  });

  it("blocks a close muzzle behind a trunk and hits an exposed body within muzzle reach", () => {
    const spruce = SNOW_COVER.find((prop) => prop.kind === "yard-spruce")!;
    for (const blocked of [true, false]) {
      const { tick, snow, a, b, s } = fixture();
      a.x = (spruce.x - spruce.width / 2 - 7) * F;
      a.y = spruce.y * F;
      b.x = spruce.x * F;
      b.y = a.y;
      if (blocked) b.x = (spruce.x + spruce.width / 2 + 8) * F;
      else a.y = b.y = -65 * F;
      tick({ [a.id]: { strikePressed: true, strikeReleased: true, aim: 0 } });
      for (let i = 0; i <= SNOWBALL_THROW_TICKS; i++) tick();
      expect(snow.athletes[b.id].health).toBe(blocked ? 3 : 2);
      const splats = s.events.filter((e) => e.type === "snowball-splat");
      expect(splats).toHaveLength(1);
      expect(splats[0].coverId).toBe(blocked ? "yard-spruce" : undefined);
    }
  });

  it.each(SNOW_COVER.filter((prop) => prop.height >= SNOWBALL_STANDING_HEIGHT / F))(
    "stops standing shots approaching $id on both axes and allows near misses",
    (prop) => {
      for (const axis of ["x", "y"] as const) {
        const across = axis === "x" ? "y" : "x";
        const size = axis === "x" ? prop.width : prop.depth;
        const acrossSize = axis === "x" ? prop.depth : prop.width;
        for (const sign of [-1, 1]) {
          const start = { x: prop.x * F, y: prop.y * F };
          start[axis] += sign * (size / 2 + 8) * F;
          const motion = { x: 0, y: 0, [axis]: -sign * (size + 16) * F };
          expect(coverContact(start, motion, SNOWBALL_STANDING_HEIGHT)?.id).toBe(prop.id);
          start[across] += (acrossSize / 2 + 4) * F;
          expect(coverContact(start, motion, SNOWBALL_STANDING_HEIGHT)?.id).not.toBe(prop.id);
        }
      }
    },
  );

  it("gives the cabin priority when a player touches the shot at the same time", () => {
    const { tick, snow, a, b, s } = fixture();
    const cabin = SNOW_COVER.find((prop) => prop.kind === "yard-cabin")!;
    const left = cabin.x - cabin.width / 2;
    const top = cabin.y - cabin.depth / 2;
    b.x = (left + 3) * F;
    b.y = (top - 8) * F;
    fire(s, a.id, left - 8, top, SNOWBALL_STANDING_HEIGHT);
    tick();
    expect(snow.athletes[b.id].health).toBe(3);
    expect(s.events).toContainEqual(expect.objectContaining({ type: "snowball-splat", coverId: cabin.id }));
  });

  it("can duck behind the mound, can pack while standing, and takes a hit when flanked", () => {
    const { tick, snow, a, b, s } = fixture();
    const mound = SNOW_COVER.find((prop) => prop.kind === "yard-mound")!;
    const near = mound.y + mound.depth / 2;
    a.x = (mound.x - 42) * F;
    a.y = (near + 10) * F;
    b.x = mound.x * F;
    b.y = a.y;
    const athlete = snow.athletes[b.id];
    athlete.phase = "empty";
    tick({ [b.id]: { duckHeld: true, strikePressed: true } });
    expect(athlete.phase).toBe("empty");
    snow.shots.push({
      ownerId: a.id, sequence: ++snow.athletes[a.id].sequence,
      x: b.x, y: (near - mound.depth - 12) * F, z: SNOWBALL_STANDING_HEIGHT,
      vx: 0, vy: 5 * F, spawnTick: s.tick, expiresTick: s.tick + SNOWBALL_FLIGHT_TICKS,
    });
    for (let i = 0; i < 12; i++) tick({ [b.id]: { duckHeld: true } });
    expect(athlete).toMatchObject({ phase: "empty", health: 3, ducking: true });
    expect(s.events).toContainEqual(expect.objectContaining({ type: "snowball-splat", coverId: mound.id }));
    tick({ [b.id]: { strikePressed: true } });
    expect(athlete.phase).toBe("gather");
    tick({ [b.id]: { duckHeld: true } });
    expect(athlete.phase).toBe("empty");
    tick({ [b.id]: { strikePressed: true } });
    for (let i = 0; i < SNOWBALL_GATHER_TICKS; i++) tick();
    expect(athlete.phase).toBe("ready");
    fire(s, a.id, a.x / F + 11, a.y / F, SNOWBALL_STANDING_HEIGHT);
    for (let i = 0; i < 8; i++) tick({ [b.id]: { duckHeld: true } });
    expect(athlete.health).toBe(2);
  });

  it("loads older checkpoints for unaffected sports", () => {
    const session = createCryptballSession();
    const expected = session.capture();
    session.restore({ ...expected, version: 24 });
    expect(session.capture()).toEqual(expected);
    for (const version of [16, 17, 18, 19]) {
      const { snowball: _snowball, ...legacyState } = expected.state;
      session.restore({ ...expected, version, state: legacyState });
      expect(session.capture()).toEqual(expected);
    }
  });

  it("restores the v20 ordinary Dodge schema mid-match", () => {
    const options = { sportId: "crypt-dodge", seed: 71337 } as const;
    const live = createCryptballSession(options);
    const resumed = createCryptballSession(options);
    live.setParticipants([]);
    for (let i = 0; i < 720; i++) live.stepParticipants();
    const current = live.capture();
    expect(current.state.phase).toBe("play");
    resumed.restore({ ...JSON.parse(JSON.stringify(current)), version: 20 });
    expect(resumed.capture()).toEqual(current);
    live.drainEvents();
    for (let i = 0; i < 120; i++) {
      live.stepParticipants();
      resumed.stepParticipants();
    }
    expect(resumed.capture()).toEqual(live.capture());
    expect(resumed.drainEvents()).toEqual(live.drainEvents());
  });

  it("agrees with the exact body sweep on routes grazing cover edges and rounded corners", () => {
    const check = (start: { x: number; y: number }, goal: { x: number; y: number }) => {
      const motion = { x: goal.x - start.x, y: goal.y - start.y };
      expect(routeSnowball(start, goal) === goal)
        .toBe(coverTime(start, motion, 0, SNOW_BODY_RADIUS) === Infinity);
    };
    for (const prop of SNOW_COVER) {
      const top = (prop.y - prop.depth / 2) * F - SNOW_BODY_RADIUS;
      for (const offset of [-3, -2, -1, 0, 1, 2, 3]) {
        const start = { x: (prop.x - prop.width / 2 - 20) * F, y: top + offset };
        const goal = { x: (prop.x + prop.width / 2 + 20) * F, y: top + offset + 1 };
        check(start, goal);
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          const distance = Math.round(SNOW_BODY_RADIUS / Math.SQRT2) + offset;
          const x = (prop.x + sx * prop.width / 2) * F + sx * distance;
          const y = (prop.y + sy * prop.depth / 2) * F + sy * distance;
          const start = { x: x - sx * 20 * F, y: y + sy * 20 * F };
          const goal = { x: x + sx * 20 * F, y: y - sy * 20 * F };
          check(start, goal);
          check(goal, start);
        }
      }
    }
  });

  it("routes around multiple obstacles using clear waypoint segments", () => {
    let start = { x: -155 * F, y: -39 * F };
    const goal = { x: 150 * F, y: 31 * F };
    const visited = new Set<string>();
    for (let i = 0; i < 8 && start !== goal; i++) {
      const next = routeSnowball(start, goal);
      const key = JSON.stringify(next);
      expect(visited.has(key)).toBe(false);
      visited.add(key);
      expect(Math.abs(next.x)).toBeLessThanOrEqual(SNOW_HALF_LENGTH * F - SNOW_BODY_RADIUS);
      expect(Math.abs(next.y)).toBeLessThanOrEqual(SNOW_HALF_WIDTH * F - SNOW_BODY_RADIUS);
      expect(coverTime(start, { x: next.x - start.x, y: next.y - start.y }, 0, SNOW_BODY_RADIUS)).toBe(Infinity);
      start = next;
    }
    expect(start).toEqual(goal);
  });

  it("keeps all spawn marks, the central crossing, and both perimeter lanes clear at body radius", () => {
    for (const spawn of [...snowballSpawnMarks(7), ...snowballSpawnMarks(8)]) {
      expect(Math.abs(spawn.x) * F + SNOW_BODY_RADIUS).toBeLessThanOrEqual(SNOW_HALF_LENGTH * F);
      expect(Math.abs(spawn.y) * F + SNOW_BODY_RADIUS).toBeLessThanOrEqual(SNOW_HALF_WIDTH * F);
      expect(coverTime({ x: spawn.x * F, y: spawn.y * F }, { x: 0, y: 0 }, 0, SNOW_BODY_RADIUS)).toBe(Infinity);
    }
    for (const y of [-67, -9, 67])
      expect(coverTime({ x: -233 * F, y: y * F }, { x: 466 * F, y: 0 }, 0, SNOW_BODY_RADIUS)).toBe(Infinity);
  });

  it.each([7, 8])("leaves two clear exits at each mark in the %s-player spawn table", (count) => {
    const spawns = snowballSpawnMarks(count).map(({ x, y }) => ({ x: x * F, y: y * F }));
    const exits = [{ x: 32 * F, y: 0 }, { x: -32 * F, y: 0 }, { x: 0, y: 32 * F }, { x: 0, y: -32 * F }];
    for (const [index, spawn] of spawns.entries()) {
      for (const other of spawns.slice(index + 1)) {
        expect(Math.hypot(spawn.x - other.x, spawn.y - other.y)).toBeGreaterThan(2 * SNOW_BODY_RADIUS);
      }
      const clear = exits.filter((delta) =>
        snowballCanStand({ x: spawn.x + delta.x, y: spawn.y + delta.y }) &&
        coverTime(spawn, delta, 0, SNOW_BODY_RADIUS) === Infinity);
      expect(clear.length, `${spawn.x / F},${spawn.y / F}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("leaves a body diameter and four units of clearance between props", () => {
    for (const [i, prop] of SNOW_COVER.entries()) {
      for (const other of SNOW_COVER.slice(i + 1)) {
        const dx = Math.max(0, Math.abs(prop.x - other.x) - (prop.width + other.width) / 2);
        const dy = Math.max(0, Math.abs(prop.y - other.y) - (prop.depth + other.depth) / 2);
        expect(Math.hypot(dx, dy), `${prop.id} to ${other.id}`).toBeGreaterThanOrEqual(2 * SNOW_BODY_RADIUS / F + 4);
      }
    }
  });

  it.each([7, 8])("routes between marks in the %s-player spawn table and around every prop to bot hide goals", (count) => {
    const spawns = snowballSpawnMarks(count).map(({ x, y }) => ({ x: x * F, y: y * F }));
    const reaches = (start: typeof spawns[number], goal: typeof spawns[number]) => {
      for (let i = 0; i < 8 && start !== goal; i++) {
        const next = routeSnowball(start, goal);
        expect(next).not.toEqual(start);
        expect(snowballCanStand(next)).toBe(true);
        expect(coverTime(start, { x: next.x - start.x, y: next.y - start.y }, 0, SNOW_BODY_RADIUS)).toBe(Infinity);
        start = next;
      }
      expect(start).toEqual(goal);
    };
    for (const start of spawns)
      for (const goal of spawns) reaches(start, goal);
    for (const prop of SNOW_COVER) {
      for (let degrees = 0; degrees < 360; degrees += 15) {
        const angle = degrees * Math.PI / 180;
        const target = {
          x: Math.round((prop.x + 40 * Math.cos(angle)) * F),
          y: Math.round((prop.y + 40 * Math.sin(angle)) * F),
        };
        const goal = snowballHideGoal(prop, target);
        expect(goal).toBeDefined();
        expect(snowballCanStand(goal)).toBe(true);
        for (const start of spawns) reaches(start, goal);
      }
    }
  });

  it("stops a dive at the cabin and lets the player run behind and around the end", () => {
    const { a, tick } = fixture();
    const cabin = SNOW_COVER.find((prop) => prop.kind === "yard-cabin")!;
    const back = (cabin.y - cabin.depth / 2) * F;
    a.x = cabin.x * F;
    a.y = -73 * F;
    tick({ [a.id]: { moveY: 1, slide: true } });
    for (let i = 0; i < 16; i++) tick({ [a.id]: { moveY: 1 } });
    expect(a.y).toBeLessThanOrEqual(back - SNOW_BODY_RADIUS);
    expect(a.y).toBeGreaterThan(back - SNOW_BODY_RADIUS - F);
    for (let i = 0; i < 100 && a.x < 47 * F; i++) tick({ [a.id]: { moveX: 1 } });
    expect(a.x).toBeGreaterThan((cabin.x + cabin.width / 2) * F + SNOW_BODY_RADIUS);
    for (let i = 0; i < 25; i++) tick({ [a.id]: { moveY: 1 } });
    expect(a.y).toBeGreaterThan((cabin.y + cabin.depth / 2) * F);
  });

  it("clears uncommitted input on handoff and rejects team Snowball saves", () => {
    const session = createCryptballSession(options);
    session.step({ strikeHeld: true, strikePressed: true });
    expect(session.observe().snowball!.athletes[ids[0]].phase).toBe("charge");
    session.setParticipantActive("local", false);
    expect(session.observe().snowball!.athletes[ids[0]]).toMatchObject({ primaryHeld: false, phase: "ready" });
    const checkpoint = session.capture();
    expect(() => session.restore({ ...checkpoint, version: 17 })).toThrow(/team Snowball/);
    for (const version of [18, 19])
      expect(() => session.restore({ ...checkpoint, version })).toThrow(/Snowball yard/);
    for (const version of [20, 21, 22])
      expect(() => session.restore({ ...checkpoint, version })).toThrow(/Incompatible Snowball movement checkpoint/);
    checkpoint.state.snowball!.athletes[ids[0]].health = 4;
    expect(() => session.restore(checkpoint)).toThrow(/Invalid Snowball checkpoint/);
  });

  it("restores every checkpoint when a dive interrupts charge", () => {
    const live = createCryptballSession({ ...options });
    const replica = createCryptballSession({ ...options });
    live.step({ strikePressed: true, strikeHeld: true });
    expect(live.observe().players.find(p => p.id === live.observe().controlledId)?.charging).toBe(true);
    live.step({ slide: true });
    for (let i = 0; i <= SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS; i++) {
      replica.restore(live.capture());
      expect(replica.capture()).toEqual(live.capture());
      live.step({});
    }
  });

  it("rearms a bot whose gather press was rejected during recovery", () => {
    const s = createInitialState("practice", {}, "snowball", undefined, 7, ids);
    s.controllers = [];
    s.tick = 200;
    const snow = s.snowball!;
    snow.clock -= 200;
    const a = snow.athletes[ids[0]];
    Object.assign(a, { phase: "empty", primaryHeld: true });
    s.players[0].staggerTicks = 3;
    const rng = new DeterministicRandom([{ owner: "cryptball", name: "ai", seed: 7 }]);
    for (let i = 0; i < 10 && a.phase !== "gather"; i++) stepState(s, {}, rng, {});
    expect(a.phase).toBe("gather");
  });

  it.each([SNOWBALL_STANDING_HEIGHT, SNOWBALL_DUCK_HEIGHT])(
    "lets a bot sidestep a qualifying visible flight (%s)",
    (height) => {
      const { s, tick, snow, a, b } = fixture();
      s.controllers = s.controllers.filter((controller) => controller.playerId === a.id);
      s.tick = 200;
      snow.clock -= 200;
      snow.tieOrder = [a.id, b.id];
      snow.athletes[a.id].sequence = 1;
      Object.assign(a, { x: 80 * F, y: -68 * F });
      Object.assign(b, { x: 108 * F, y: -68 * F });
      fire(s, a.id, 81, -68, height);
      snow.shots[0].vx = 1493;
      snow.shots[0].spawnTick -= 8;
      snow.shots[0].expiresTick -= 8;
      tick();
      expect(snowballDodgePhase(b)).toBe("travel");
      expect(b.slideHeading).toBe(64);
    },
  );

  it("routes a bot around the closed cabin to attack a stationary target", () => {
    const { s, tick, snow, a, b } = fixture();
    s.controllers = s.controllers.filter((controller) => controller.playerId === b.id);
    s.tick = 200;
    snow.clock -= 200;
    const cabin = SNOW_COVER.find((prop) => prop.kind === "yard-cabin")!;
    const clearance = (cabin.width / 2 + 16) * F;
    a.x = cabin.x * F - clearance;
    b.x = cabin.x * F + clearance;
    a.y = b.y = cabin.y * F;
    expect(coverContact(a, { x: b.x - a.x, y: 0 }, SNOWBALL_STANDING_HEIGHT)?.id).toBe("yard-cabin");
    for (let i = 0; i < 180 && snow.athletes[b.id].health === 3; i++) tick();
    expect(snow.athletes[b.id].health).toBe(2);
    expect(Math.abs(a.y - b.y)).toBeGreaterThan(12 * F);
  });

  it("lets the opening bot settle near the firewood crib and resume attacking", () => {
    const session = createCryptballSession({ mode: "practice", sportId: "snowball", seed: 7 });
    const crib = SNOW_COVER.find((prop) => prop.id === "yard-crib")!;
    // Replay the recorded seed-7 positions from before the eight-player layout changed.
    const opening = session.capture();
    const marks = [[-116, 66], [205, 0], [172, -63], [116, -66], [116, 66], [-205, 0], [10, 67], [-223, -66]];
    opening.state.players.forEach((player, index) => {
      const [x, y] = marks[index];
      const heading = aimHeading(-x, -y);
      Object.assign(player, { x: x * F, y: y * F, heading });
      opening.state.snowball!.athletes[player.id].heading = heading;
    });
    session.restore(opening);
    for (let tick = 1; tick <= 84; tick++) session.step({});
    const readBot = () => session.observe().players.find((player) => player.id === "player-1")!;
    const settled = readBot();
    expect(Math.hypot(settled.x / F - crib.x, settled.y / F - crib.y)).toBeLessThan(40);
    for (let tick = 85; tick <= 96; tick++) {
      session.step({});
      const { x, y, heading } = readBot();
      expect([x, y, heading], `P2 holding cover at tick ${tick}`).toEqual([
        settled.x, settled.y, settled.heading,
      ]);
    }
    session.drainEvents();

    let attacked = false;
    for (let i = 0; i < 160 && !attacked; i++) {
      session.step({});
      attacked = session.drainEvents().some((event) =>
        event.type === "snowball-throw" && event.playerId === "player-1");
    }
    expect(attacked).toBe(true);
  });

  it("lands on a short corner waypoint and continues around the mound", () => {
    const { s, tick, snow, a, b } = fixture();
    s.controllers = s.controllers.filter((controller) => controller.playerId === b.id);
    s.tick = 200;
    snow.clock -= 200;
    Object.assign(a, { x: -87.5 * F, y: 63 * F });
    Object.assign(b, { x: 0, y: -65 * F });
    const corner = routeSnowball(a, b);
    expect(corner).toEqual({ x: -86.5 * F, y: 62 * F });
    tick();
    expect([a.x, a.y]).toEqual([corner.x, corner.y]);
    tick();
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(
      Math.hypot(corner.x - b.x, corner.y - b.y),
    );
  });

  it("lets a controlled player slide along the firewood crib and clear its end", () => {
    const { a, tick } = fixture();
    const crib = SNOW_COVER.find((prop) => prop.id === "yard-crib")!;
    const right = (crib.x + crib.width / 2) * F;
    const back = (crib.y - crib.depth / 2) * F;
    a.x = right - 4 * F;
    a.y = back - SNOW_BODY_RADIUS - 7 * F;
    for (let i = 0; i < 8; i++) tick({ [a.id]: { moveY: 1 } });
    expect(a.y).toBeLessThanOrEqual(back - SNOW_BODY_RADIUS);
    expect(a.y).toBeGreaterThan(back - SNOW_BODY_RADIUS - F);

    for (let i = 0; i < 12; i++) tick({ [a.id]: { moveX: 1, moveY: 1 } });
    expect(a.x).toBeGreaterThan(right + SNOW_BODY_RADIUS);
    expect(a.y).toBeGreaterThan(back - SNOW_BODY_RADIUS);
  });

  it.each([7, 8])("resolves a seeded bot duel (%s) without timing out", (seed) => {
    const live = createCryptballSession({ sportId: "snowball", seed, snowballActiveIds: ids });
    live.setParticipants([]);
    for (let i = 0; i < 1200 && live.getPhase() !== "results"; i++) live.stepParticipants();
    expect(live.getPhase()).toBe("results");
    expect(live.observe().snowball!.finishReason).toBe("survivor");
  });

  it("replays a full seeded bot fight across checkpoint restores", () => {
    const live = createCryptballSession({ sportId: "snowball", seed: 71337 });
    const resumed = createCryptballSession({ sportId: "snowball", seed: 7 });
    live.setParticipants([]);
    resumed.restore(live.capture());
    let firstHit = 0;
    for (let i = 0; i < 5460 && live.getPhase() !== "results"; i++) {
      live.stepParticipants();
      resumed.stepParticipants();
      const events = live.drainEvents();
      expect(resumed.drainEvents()).toEqual(events);
      if (!firstHit && events.some((event) => event.type === "snowball-hit")) firstHit = i + 1;
      if (i % 75 === 0 || events.some((event) => event.type === "snowball-throw"))
        resumed.restore(resumed.capture());
    }
    expect(firstHit).toBeGreaterThan(60);
    expect(live.getPhase()).toBe("results");
    expect(live.observe().snowball!.winnerId).toBeTruthy();
    resumed.restore(resumed.capture());
    expect(resumed.capture()).toEqual(live.capture());
  });
});
