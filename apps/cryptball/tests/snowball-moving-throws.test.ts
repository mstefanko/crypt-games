import { describe, expect, it } from "vitest";
import type { CommandFrame } from "../sim/contract";
import { snowballCanStand } from "../sim/modes/snowball/geometry";
import {
  SNOWBALL_SPRINT_SPEED, snowballComboOpen, snowballMoveDuration, snowballMoveRecovery, snowballMoveSpeed,
} from "../sim/modes/snowball/movement";
import {
  SNOWBALL_APEX_HEIGHT, SNOWBALL_COMBO_CAP, SNOWBALL_DIVE_REUSE_TICKS,
  SNOWBALL_DUCK_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS,
} from "../sim/modes/snowball/spec";
import { FIXED as F, RULES } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const id = "player-0";
const opponent = "player-4";
const tap = { strikePressed: true, strikeReleased: true };

describe.each(["snowball", "snowball-teams"] as const)("%s moving throws", sportId => {
  function fixture(x = -180, y = -62, targetX = 205, targetY = 60) {
    const options = {
      sportId, mode: "practice" as const, snowballActiveIds: [id, "player-1", opponent, "player-5"],
    };
    const sim = createCryptballSession(options);
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (sim.getPhase() === "ready") sim.stepParticipants();
    const saved = sim.capture();
    Object.assign(saved.state.players.find(p => p.id === id)!, { x: x * F, y: y * F, heading: 0 });
    Object.assign(saved.state.players.find(p => p.id === opponent)!, { x: targetX * F, y: targetY * F });
    sim.restore(saved);
    sim.drainEvents();
    const player = () => sim.observe().players.find(p => p.id === id)!;
    const step = (c: CommandFrame = {}, enemy: CommandFrame = {}) => sim.stepParticipants({ [id]: c, [opponent]: enemy });
    const throws = () => sim.drainEvents().filter(e => e.playerId === id && ["snowball-throw", "dodge-throw"].includes(e.type));
    const held = () => {
      const state = sim.observe();
      return state.snowball ? ["ready", "charge", "throw"].includes(state.snowball.athletes[id].phase) :
        state.dodge!.balls.some(ball => ball.mode.holderId === id);
    };
    const shot = () => {
      const state = sim.observe();
      return state.snowball ? state.snowball.shots.find(ball => ball.ownerId === id) :
        state.dodge!.balls.find(ball => ball.mode.passerId === id)?.physical;
    };
    return { sim, options, player, step, throws, held, shot };
  }

  it("sprints diagonally with independent aim, slows through charge and windup, and stops on neutral", () => {
    const { player, step, throws } = fixture();
    const sprint = { moveX: 1, moveY: -1, sprintHeld: true, aim: 128 };
    step(sprint);
    expect(player()).toMatchObject({ heading: 128, slideTicks: 0 });
    expect(Math.hypot(player().vx, player().vy) / F).toBeCloseTo(120, 0);
    step({ ...sprint, moveY: 0, strikePressed: true, strikeHeld: true });
    expect(player().vx).toBe(RULES.runSpeed);
    for (let i = 0; i < 7; i++) step({ ...sprint, moveY: 0, strikeHeld: true });
    expect(player().vx / F).toBeCloseTo(62.4, 1);
    step({ ...sprint, moveY: 0, strikeReleased: true });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) {
      step({ ...sprint, moveY: 0 });
      expect(player().vx / F).toBeCloseTo(62.4, 1);
    }
    expect(throws()).toEqual([expect.objectContaining({ heading: 128 })]);
    step({ ...sprint, moveY: 0 });
    expect(player().vx).toBe(SNOWBALL_SPRINT_SPEED);
    step({ ...sprint, moveY: 0, duckHeld: true });
    expect(player().vx / F).toBeCloseTo(46.08, 1);
    const { x, y } = player();
    step({ sprintHeld: true, pack: true });
    expect(player()).toMatchObject({ x, y, vx: 0, vy: 0 });
  });

  it.each([
    { move: { slide: true }, ramp: 9 },
    { move: { skid: true }, ramp: 6 },
    { move: { jump: true }, ramp: 6 },
  ])("steers into a sprint from $move recovery and restores from a mid-ramp checkpoint", ({ move, ramp }) => {
    const { sim, options, player, step, throws } = fixture();
    const start = player().x;
    const sprint = { moveX: 1, sprintHeld: true, aim: 128 };
    step({ ...sprint, ...move, ...tap });
    const duration = snowballMoveDuration(player());
    const recovery = snowballMoveRecovery(player());
    for (let i = 1; i < duration; i++) step(sprint);
    expect(throws()).toEqual([expect.objectContaining({ heading: 128 })]);
    const saved = sim.capture();
    const resumed = createCryptballSession(options);
    resumed.restore(saved);
    let previous = 0;
    for (let i = 1; i <= recovery; i++) {
      step(sprint);
      resumed.stepParticipants({ [id]: sprint });
      expect(resumed.capture()).toEqual(sim.capture());
      if (i === 3) resumed.restore(JSON.parse(JSON.stringify(sim.capture())));
      const { vx } = player();
      if (i < ramp) expect(vx).toBeLessThan(SNOWBALL_SPRINT_SPEED);
      else expect(vx).toBe(SNOWBALL_SPRINT_SPEED);
      expect(vx).toBeGreaterThanOrEqual(previous);
      previous = vx;
    }
    expect(player().x - start).toBeLessThan((duration + recovery) * 2 * F);

    sim.restore(saved);
    step({ moveX: -1, sprintHeld: true, aim: 64 });
    expect(player()).toMatchObject({ heading: 64, vy: 0, slideRecovery: recovery - 1 });
    expect(player().vx).toBeLessThan(0);
    const { x, y } = player();
    step({ sprintHeld: true });
    expect(player()).toMatchObject({ x, y, vx: 0, vy: 0 });
    while (player().slideRecovery > 1) step(sprint);
    step({ moveX: -1, sprintHeld: false, aim: 64 });
    expect(player()).toMatchObject({ heading: 64, vx: -RULES.runSpeed, slideRecovery: 0 });
    step({ ...sprint, moveX: -1 });
    expect(player().vx).toBe(-SNOWBALL_SPRINT_SPEED);
  });

  it.each([
    { move: { slide: true }, kind: undefined, duration: 18, recovery: 15, z: SNOWBALL_DUCK_HEIGHT, distance: 43 },
    { move: { skid: true }, kind: "slide", duration: 24, recovery: 9, z: SNOWBALL_DUCK_HEIGHT, distance: 45 },
    { move: { jump: true }, kind: "jump", duration: 24, recovery: 10, z: SNOWBALL_JUMP_HEIGHT, distance: 32 },
  ])("locks $kind travel, launches the takeoff tap and restores each tick", ({ move, kind, duration, recovery, z, distance }) => {
    const { sim, options, player, step, shot, throws } = fixture();
    const restored = createCryptballSession(options);
    const startX = player().x;
    const startTick = sim.getTick() + 1;
    step({ ...move, ...tap, moveX: 1, aim: 128 });
    expect(player()).toMatchObject({ slideHeading: 0, heading: 128, slideTicks: duration - 1 });
    expect(player().snowMove).toBe(kind);
    expect(snowballMoveDuration(player())).toBe(duration);
    expect(snowballMoveRecovery(player())).toBe(recovery);
    for (let elapsed = 1; elapsed <= duration + recovery; elapsed++) {
      const saved = sim.capture();
      restored.restore(JSON.parse(JSON.stringify(saved)));
      expect(restored.capture()).toEqual(saved);
      if (elapsed === SNOWBALL_THROW_TICKS + 1) {
        expect(shot()).toMatchObject({ z });
        expect(shot()!.vx).toBeLessThan(0);
        const [launch] = throws();
        expect(launch).toMatchObject({ tick: startTick + SNOWBALL_THROW_TICKS, heading: 128, z });
        expect(launch.launchX ?? launch.x).toBe(player().x);
        expect(launch.launchY ?? launch.y).toBe(player().y);
      }
      if (elapsed === duration) {
        expect((player().x - startX) / F).toBeCloseTo(distance, 1);
        expect(player().slideRecovery).toBe(recovery);
      }
      if (elapsed < duration + recovery) step({ moveX: -1, aim: 64, jump: true, duckHeld: true, pack: true });
    }
    expect(player()).toMatchObject({ slideTicks: 0, slideRecovery: 0 });
    expect(player().snowMove).toBeUndefined();
    expect(player().slideReady).toBe(startTick + SNOWBALL_DIVE_REUSE_TICKS);
    while (sim.getTick() + 1 < player().slideReady) {
      step({ jump: true });
      expect(player().slideTicks).toBe(0);
    }
    step({ jump: true });
    expect(player()).toMatchObject({ snowMove: "hop", slideTicks: 23, vx: 0, vy: 0 });
    expect(throws()).toHaveLength(0);
  });

  it.each([
    { move: { slide: true }, last: 12, z: SNOWBALL_DUCK_HEIGHT },
    { move: { skid: true }, last: 18, z: SNOWBALL_DUCK_HEIGHT },
    { move: { jump: true }, last: 18, z: SNOWBALL_JUMP_HEIGHT },
  ])("caps carried charge on the final release and expires it on the next tick ($last)", ({ move, last, z }) => {
    for (const late of [false, true]) {
      const { sim, player, step, held, shot, throws } = fixture();
      step({ strikePressed: true, strikeHeld: true });
      for (let i = 0; i < 33; i++) step({ strikeHeld: true });
      expect(player().chargeTicks).toBe(30);
      step({ ...move, strikeHeld: true, aim: 0, sprintHeld: true });
      expect(player().chargeTicks).toBe(SNOWBALL_COMBO_CAP);
      for (let i = 2; i < last; i++) step({ strikeHeld: true });
      expect(snowballComboOpen(player())).toBe(true);
      if (late) {
        const charging = sim.capture();
        charging.state.players.find(p => p.id === id)!.chargeOrigin =
          { epoch: 1, generation: 1, participantId: id, seq: 1 };
        sim.restore(charging);
        step({ strikeHeld: true });
        expect(snowballComboOpen(player())).toBe(false);
        expect(player()).toMatchObject({ charging: false, chargeTicks: 0 });
        expect(player().chargeOrigin).toBeUndefined();
      }
      const releaseTick = sim.getTick() + 1;
      step({ strikeReleased: true, aim: 0, sprintHeld: true });
      for (let i = 1; i <= SNOWBALL_THROW_TICKS; i++) step(i === 1 ? { ...tap, aim: 64 } : {});
      if (late) {
        while (player().slideTicks || player().slideRecovery) step({ strikeHeld: true });
        step({ strikeReleased: true });
        expect(held()).toBe(true);
        expect(throws()).toHaveLength(0);
        step({ ...tap, aim: 0 });
        for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step();
        expect(shot()?.z).toBe(SNOWBALL_STANDING_HEIGHT);
      } else {
        expect(held()).toBe(false);
        expect(shot()?.z).toBe(z);
        expect(shot()!.vx * (sportId === "snowball" ? 60 : 1) / F).toBeCloseTo(275.33, 0);
        expect(throws()).toEqual([expect.objectContaining({ tick: releaseTick + SNOWBALL_THROW_TICKS })]);
        expect(player().slideTicks).toBe(0);
        expect(player().slideRecovery).toBe(snowballMoveRecovery(player()));
      }
    }
  });

  if (sportId === "snowball-teams") it("brings the held snowball down with the landing crouch", () => {
    const { sim, options, step, player } = fixture();
    const restored = createCryptballSession(options);
    for (let tick = 1; tick <= 34; tick++) {
      step({ jump: tick === 1 });
      const saved = sim.capture();
      restored.restore(saved);
      const ball = restored.observe().dodge!.balls.filter(b => b.mode.holderId === id);
      expect(ball).toHaveLength(1);
      expect(ball[0].physical.z).toBe(player().slideTicks ? SNOWBALL_JUMP_HEIGHT :
        player().slideRecovery ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT);
    }
  });

  it("uses aim for a stationary slide and keeps a hop stationary against a bank", () => {
    const sliding = fixture();
    sliding.step({ skid: true, aim: 64 });
    expect(sliding.player()).toMatchObject({ snowMove: "slide", slideHeading: 64, vx: 0, vy: 165 * F });
    expect(snowballMoveSpeed(sliding.player())).toBeLessThan(165 * F);

    for (const move of [{ jump: true }, { jump: true, moveY: 1 }, { skid: true, moveY: 1 }]) {
      const { player, step } = fixture(-126, 18);
      const start = player();
      step(move);
      for (let i = 1; i < 24; i++) {
        expect(player().traverse).toBeUndefined();
        expect(snowballCanStand(player())).toBe(true);
        step({ moveX: 1 });
      }
      expect(player().x).toBe(start.x);
      expect(player().y).toBeLessThanOrEqual(21 * F);
      if (!("moveY" in move)) expect(player().y).toBe(start.y);
    }
  });

  it("lets aim reverse after takeoff without turning travel", () => {
    const { player, step, throws } = fixture();
    step({ skid: true, moveX: 1, aim: 0 });
    const takeoff = player().x;
    step({ ...tap, moveX: -1, aim: 128, sprintHeld: true });
    expect(player()).toMatchObject({ heading: 128, slideHeading: 0 });
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step({ moveX: -1 });
    expect(player().x).toBeGreaterThan(takeoff);
    expect(throws()).toEqual([expect.objectContaining({ heading: 128 })]);
  });

  it("uses Dive then Slide priority for simultaneous local edges", () => {
    const dive = fixture();
    dive.step({ slide: true, skid: true, jump: true });
    expect(dive.player().slideTicks).toBe(17);
    expect(dive.player().snowMove).toBeUndefined();
    const slide = fixture();
    slide.step({ skid: true, jump: true });
    expect(slide.player().snowMove).toBe("slide");
  });

  it("keeps fake recovery across takeoff and suppresses fakes during the move", () => {
    const { sim, player, step, throws, held } = fixture();
    step({ strikePressed: true, strikeHeld: true });
    step({ fake: true });
    const actionReady = player().actionReady;
    step({ skid: true, ...tap });
    expect(player().actionReady).toBe(actionReady);
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step();
    expect(throws()).toHaveLength(0);
    while (sim.getTick() < actionReady) step();
    step({ strikePressed: true, strikeHeld: true });
    expect(player().charging).toBe(true);
    step({ fake: true });
    expect(player().charging).toBe(false);
    expect(sim.drainEvents().some(e => e.type === "snowball-fake")).toBe(false);
    expect(held()).toBe(true);
  });

  it("locks a committed standing throw through aim changes and neutral input", () => {
    const { step, throws, player, shot } = fixture();
    step({ ...tap, aim: 0 });
    for (let i = 1; i <= SNOWBALL_THROW_TICKS; i++) {
      step(i === 2 ? { cancel: true } : { aim: 128, moveX: -1 });
      expect(player().heading).toBe(0);
    }
    expect(throws()).toHaveLength(1);
    expect(shot()!.vx).toBeGreaterThan(0);
  });

  it("keeps the standing tell through a would-be crossing", () => {
    const { player, step, throws, shot } = fixture(-126, 16);
    step({ ...tap, aim: 128 });
    step({ slide: true, moveY: 1 });
    expect(player()).toMatchObject({ slideTicks: 0, slideReady: 0 });
    expect(player().traverse).toBeUndefined();
    for (let i = 1; i < SNOWBALL_THROW_TICKS; i++) step({ skid: true });
    expect(throws()).toHaveLength(1);
    expect(shot()?.z).toBe(SNOWBALL_STANDING_HEIGHT);
  });

  it("interrupts the mobile tell on a ground-plane hit and preserves the reuse timer", () => {
    const { sim, player, step, held, throws } = fixture(-180, -62, -159, -62);
    step({}, { ...tap, aim: 128 });
    for (let i = 1; i < SNOWBALL_THROW_TICKS; i++) step();
    step({ jump: true, ...tap, aim: 0, sprintHeld: true });
    const ready = player().slideReady;
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step();
    expect(player()).toMatchObject({ slideTicks: 0, slideRecovery: 0, slideReady: ready });
    expect(player().snowMove).toBeUndefined();
    expect(player().staggerTicks).toBeGreaterThan(1);
    step({ moveX: 1, sprintHeld: true });
    expect(player()).toMatchObject({ vx: 0, vy: 0 });
    expect(throws()).toHaveLength(0);
    const state = sim.observe();
    expect(state.snowball?.athletes[id].health ?? state.dodge!.athletes[id].lives).toBe(2);
    // Teams keeps its carried snowball when a hit interrupts a tell.
    expect(held()).toBe(sportId === "snowball-teams");
  });

  it("rejects older active checkpoints and forged motion, tell height or charge", () => {
    const { sim, player, step } = fixture();
    step({ jump: true });
    for (let i = 0; i < 2; i++) step();
    step(tap);
    expect(player().snowMove).toBe("hop");
    const saved = sim.capture();
    expect(() => sim.restore({ ...saved, version: 26 })).toThrow("Incompatible Snowball clearing checkpoint");
    for (const patch of [{ snowMove: "jump" }, { slideTicks: 5 }, { slideRecovery: 9 }]) {
      const invalid = structuredClone(saved);
      Object.assign(invalid.state.players.find(p => p.id === id)!, patch);
      expect(() => sim.restore(invalid)).toThrow();
    }
    for (const patch of [{ z: SNOWBALL_STANDING_HEIGHT }, { z: SNOWBALL_APEX_HEIGHT, charge: 15 }]) {
      const invalid = structuredClone(saved);
      if (invalid.state.snowball) {
        Object.assign(invalid.state.snowball.athletes[id], { releaseHeight: patch.z, charge: patch.charge ?? 0 });
      } else {
        Object.assign(invalid.state.dodge!.athletes[id].pendingThrow!, { height: patch.z, charge: patch.charge ?? 0 });
      }
      expect(() => sim.restore(invalid)).toThrow();
    }
    expect(sim.capture()).toEqual(saved);
  });
});

it("rejects new move flags in ordinary sports", () => {
  const sim = createCryptballSession({ sportId: "crypt-dodge" });
  expect(() => sim.step({ skid: false })).toThrow(/Invalid command/);
  expect(() => sim.step({ jump: true })).toThrow(/Invalid command/);
  expect(() => sim.step({ sprintHeld: false })).toThrow(/Invalid command/);
});
