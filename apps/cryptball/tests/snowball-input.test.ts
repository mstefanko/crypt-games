import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import type { CommandFrame } from "../src/contract";
import { SNOWBALL_FAKE_RESET_TICKS, SNOW_COVER } from "../sim/modes/snowball/spec";
import type { SnowballMoveEdge } from "../src/snowball-input";
import { projectCourt, aimHeading } from "../src/projection";
import { snowballInputState, snowballPointerHeading, SnowballInput, snowballSprintHeld, snowballTraversalAction, snowballTraversalCue } from "../src/snowball-input";
import { CourtTouchControls } from "../src/touch-controls";
import { InputScheduler } from "../src/online/input-scheduler";

const sports = ["snowball", "snowball-teams"] as const;
const makeCourt = (sportId: typeof sports[number]) => {
  const session = createCryptballSession({ sportId, mode: "practice", seed: 2198 });
  for (let i = 0; !snowballInputState(session.observe()).live && i < 240; i++) session.step({});
  return session;
};

it("keeps sprint held across Shift repeats and releases either Shift independently", () => {
  const keys = new Set(["ShiftLeft"]);
  keys.add("ShiftLeft");
  keys.add("ShiftRight");
  keys.delete("ShiftLeft");
  expect(snowballSprintHeld(keys, false)).toBe(true);
  keys.delete("ShiftRight");
  expect(snowballSprintHeld(keys, false)).toBe(false);
  keys.add("ShiftLeft");
  expect(snowballSprintHeld(keys, false)).toBe(true);
  keys.clear();
  expect(snowballSprintHeld(keys, false)).toBe(false);
});

it("takes touch sprint from the outer movement stick while the action thumb throws", () => {
  const input = new SnowballInput();
  const touch = new CourtTouchControls(() => ({ strikePressed: true }), held => input.setPrimary("touch", held));
  touch.setContext({ primary: true, catch: false, revive: false });
  const keys = new Set<string>();
  const sprint = () => snowballSprintHeld(keys, false, touch.movementVector);
  touch.down(1, 60, 90, 0, undefined, "move");
  touch.movePointer(1, 99, 90, 5);
  expect(sprint()).toBe(false);
  touch.movePointer(1, 105, 90, 8);
  expect(sprint()).toBe(true);
  touch.down(2, 320, 90, 10, undefined, "action");
  touch.up(2, 320, 90, 17);
  expect(sprint()).toBe(true);
  touch.cancel();
  expect(sprint()).toBe(false);
});

describe.each(sports)("%s moving throws", sportId => {
  const canThrowWith = (edge: SnowballMoveEdge) => ({ [edge]: true, moveX: 1 });

  it.each(["slide", "skid", "jump"] as const)("accepts a fresh tap with mouse-up aim on %s takeoff", edge => {
    const session = makeCourt(sportId);
    const ready = session.observe();
    const input = new SnowballInput();
    input.pointer({ x: 2, y: 0 });
    input.setPrimary("pointer", true);
    input.setPrimary("pointer", false, { x: 128, y: 0 });
    const command = input.command({ ...canThrowWith(edge), aim: input.aim(p => p.x, 0), duckHeld: true,
      pack: true }, ready, ready, true, false);
    expect(command).toMatchObject({ [edge]: true, aim: 128, strikePressed: true, strikeReleased: true,
      strikeHeld: false, duckHeld: false, pack: false });
    session.step(command);
    const takeoff = snowballInputState(session.observe());
    expect(takeoff.committed).toBe(true);
    expect(takeoff.player).toMatchObject({ slideHeading: 0, heading: 128 });
  });

  it("prioritizes Dive, then Slide, then Jump and drops a move during committed windup", () => {
    const session = makeCourt(sportId);
    const ready = session.observe();
    const input = new SnowballInput();
    const all = { moveX: 1, slide: true, skid: true, jump: true };
    const dive = input.command(all, ready, ready, true, false);
    expect(dive).toMatchObject({ slide: true });
    expect(dive.skid).toBeUndefined();
    expect(dive.jump).toBeUndefined();
    const slide = input.command({ ...all, slide: false }, ready, ready, true, false);
    expect(slide).toMatchObject({ skid: true });
    expect(slide.jump).toBeUndefined();
    session.step({ strikePressed: true, strikeReleased: true });
    const committed = session.observe();
    const blocked = input.command(all, committed, ready, true, false);
    expect(blocked.slide || blocked.skid || blocked.jump).toBeFalsy();
  });

  it.each([true, false])("carries a charge into Slide and honors the last release tick (in time: %s)", inTime => {
    const session = makeCourt(sportId);
    const authority = session.observe();
    const input = new SnowballInput();
    const step = (frame: CommandFrame = {}) => {
      const raw = session.observe();
      const command = input.command(frame, raw, raw, true, false, authority);
      session.step(command);
      return command;
    };
    input.setPrimary("key", true);
    step();
    expect(step(canThrowWith("skid"))).toMatchObject({ strikeHeld: true, strikePressed: false });
    const remaining = () => snowballInputState(session.observe()).player!.slideTicks;
    while (remaining() > (inTime ? 7 : 6)) step();
    input.setPrimary("key", false);
    const release = step({ aim: 128 });
    expect(!!release.strikeReleased).toBe(inTime);
    expect(snowballInputState(session.observe()).committed).toBe(inTime);
  });

  it("disarms a late hold through recovery and accepts a fresh tap afterward", () => {
    const session = makeCourt(sportId);
    const input = new SnowballInput();
    const step = (frame: CommandFrame = {}) => {
      const state = session.observe();
      const command = input.command(frame, state, state, true, false);
      session.step(command);
      return command;
    };
    step(canThrowWith("jump"));
    input.setPrimary("pad", true);
    expect(step().strikePressed).toBe(true);
    while (snowballInputState(session.observe()).interrupted) step();
    expect(input.primaryRearmPending).toBe(true);
    expect(step().strikeHeld).toBe(false);
    input.setPrimary("pad", false);
    expect(step().strikeReleased).toBe(false);
    expect(snowballInputState(session.observe())).toMatchObject({ held: true, committed: false });
    input.setPrimary("pad", true);
    input.setPrimary("pad", false);
    expect(step()).toMatchObject({ strikePressed: true, strikeReleased: true });
  });

  it("requires confirmed possession and drops pack, fake and duck during travel", () => {
    const session = makeCourt(sportId);
    const authority = session.observe();
    session.step(canThrowWith("skid"));
    const raw = session.observe();
    const input = new SnowballInput();
    const unconfirmed = structuredClone(authority);
    if (unconfirmed.snowball) unconfirmed.snowball.athletes[raw.controlledId].phase = "empty";
    else unconfirmed.dodge!.balls.find(ball => ball.mode.holderId === raw.controlledId)!.mode.holderId = null;
    input.setPrimary("pad", true);
    input.setPrimary("pad", false);
    const frame = { pack: true, fake: true, duckHeld: true, jump: true };
    const command = input.command(frame, raw, raw, true, false, unconfirmed);
    expect(command).toMatchObject({ pack: false, fake: false, duckHeld: false });
    expect(command.jump || command.strikePressed || command.strikeReleased).toBeFalsy();
    input.setPrimary("pad", true);
    input.setPrimary("pad", false);
    expect(input.command({}, raw, authority, true, false)).toMatchObject({ strikePressed: true, strikeReleased: true });
  });

  it("disarms a mobile hold when a correction removes travel", () => {
    const session = makeCourt(sportId);
    const standing = session.observe();
    session.step(canThrowWith("skid"));
    const travelling = session.observe();
    const input = new SnowballInput();
    input.setPrimary("pad", true);
    expect(input.command({}, travelling, standing, true, false).strikePressed).toBe(true);
    input.setPrimary("pad", false);
    const corrected = input.command({}, standing, standing, true, false);
    expect(corrected.strikeReleased).toBe(false);
  });

  it("allows evasive travel during fake recovery without bypassing the throw lock", () => {
    const session = makeCourt(sportId);
    const input = new SnowballInput();
    const step = (frame: CommandFrame = {}) => {
      const state = session.observe();
      const command = input.command(frame, state, state, true, false);
      session.step(command);
      return command;
    };
    input.setPrimary("key", true);
    step();
    const charging = session.observe();
    input.requestFake(charging, charging, true, false);
    expect(step().fake).toBe(true);
    input.setPrimary("key", false);
    input.setPrimary("pad", true);
    input.setPrimary("pad", false);
    const takeoff = step(canThrowWith("slide"));
    expect(takeoff.slide).toBe(true);
    expect(takeoff.strikePressed || takeoff.strikeReleased).toBeFalsy();
    expect(snowballInputState(session.observe())).toMatchObject({ committed: false, charging: false });
  });
});

it.each(sports)("%s previews either face using the quantized movement and respects action state", sportId => {
  const state = makeCourt(sportId).observe();
  const { player } = snowballInputState(state);
  for (const prop of SNOW_COVER.filter(prop => ["yard-mound", "yard-crib", "yard-shed"].includes(prop.id))) {
    for (const direction of [1, -1]) {
      player!.x = prop.x * 256;
      player!.y = (prop.y - direction * (prop.depth / 2 + 11)) * 256;
      const move = { moveX: 0, moveY: direction };
      const cue = snowballTraversalCue(state, move)!;
      expect(cue).toMatchObject({ id: prop.id, x: player!.x, startY: player!.y,
        endY: (prop.y + direction * (prop.depth / 2 + 9)) * 256 });
      expect(snowballTraversalAction(cue.id)).toBe(prop.id === "yard-shed" ? "climb" : "vault");
      expect(snowballTraversalCue(state, {})).toBeNull();
      expect(snowballTraversalCue(state, { ...move, moveX: .6 })).toBeNull();
      expect(snowballTraversalCue(state, { moveY: -direction })).toBeNull();
      expect(snowballTraversalCue(state, { moveY: direction * .16 })).toBeNull();
      player!.slideReady = state.tick + 2;
      expect(snowballTraversalCue(state, move)).toBeNull();
      player!.slideReady = state.tick + 1;
      expect(snowballTraversalCue(state, move)).toEqual(cue);
      player!.slideRecovery = 1;
      expect(snowballTraversalCue(state, move)).toBeNull();
      player!.slideReady = player!.slideRecovery = 0;
      player!.staggerTicks = 2;
      expect(snowballTraversalCue(state, move)).toBeNull();
      player!.staggerTicks = 1;
      expect(snowballTraversalCue(state, move)).toEqual(cue);
      player!.staggerTicks = 0;
    }
  }
});

it.each(["key", "pointer", "pad", "touch"] as const)("disarms a held %s gesture across a traversal", source => {
  const input = new SnowballInput();
  const state = makeCourt("snowball").observe();
  const player = snowballInputState(state).player!;
  player.x = -126 * 256;
  player.y = 17 * 256;
  input.setPrimary(source, true);
  expect(input.command({}, state, state, true, false).strikePressed).toBe(true);
  const dive = { moveY: 1, slide: true, pack: true, duckHeld: true };
  expect(input.command(dive, state, state, true, false)).toMatchObject({
    slide: true, duckHeld: false, pack: false, strikeHeld: false, strikeReleased: false,
  });
  player.traverse = { id: "yard-mound", startY: player.y };
  player.slideRecovery = 1;
  expect(input.command({ pack: true }, state, state, true, false).pack).toBe(false);
  delete player.traverse;
  player.slideRecovery = 0;
  expect(input.command({}, state, state, true, false).strikeHeld).toBe(false);
  input.setPrimary(source, false);
  expect(input.command({}, state, state, true, false).strikeReleased).toBe(false);
  input.setPrimary(source, true);
  expect(input.command({}, state, state, true, false).strikePressed).toBe(true);
});

it("captures an immediate mouse tap, samples mouse-up, and keeps the cursor during a strafe", () => {
  const input = new SnowballInput();
  const state = makeCourt("snowball").observe();
  const readX = (p: { x: number }) => p.x;
  expect(input.aim(readX, 32)).toBeUndefined();
  input.pointer({ x: 11, y: 12 });
  input.setPrimary("pointer", true);
  input.keyboardMove();
  expect(input.aim(readX, 32)).toBe(11);
  input.setPrimary("pointer", false, { x: 45, y: 22 });
  input.pointer({ x: 47, y: 24 });
  expect(input.aim(readX, 32)).toBe(45);
  expect(input.command({}, state, state, true, false)).toMatchObject({
    strikePressed: true, strikeHeld: false, strikeReleased: true,
  });
  input.keyboardMove();
  expect(input.aim(readX, 32)).toBe(47);
});

it("keeps the first aim device until all overlapping sources let go", () => {
  const input = new SnowballInput();
  const state = makeCourt("snowball").observe();
  const step = () => input.command({}, state, state, true, false);
  const aim = () => input.aim(p => p.x, 64);
  input.updatePadAim({ x: -1, y: 0 }, "snowball");
  input.setPrimary("pad", true);
  expect(step()).toMatchObject({ strikeHeld: true, strikePressed: true });
  input.updatePadAim({ x: 0, y: 0 }, "snowball");
  input.pointer({ x: 23, y: 3 });
  input.setPrimary("pointer", true);
  input.setPrimary("key", true);
  input.setPrimary("touch", true);
  input.touchAim(11);
  input.setPrimary("pad", false);
  input.setPrimary("pointer", false, { x: 25, y: 3 });
  input.setPrimary("key", false);
  expect(aim()).toBe(128);
  expect(step()).toMatchObject({ strikeHeld: true, strikePressed: false, strikeReleased: false });
  input.setPrimary("touch", false);
  expect(aim()).toBe(128);
  expect(step()).toMatchObject({ strikeHeld: false, strikePressed: false, strikeReleased: true });
});

it("disarms a disconnected pad-owned gesture and preserves a pointer-owned overlap", () => {
  const input = new SnowballInput();
  const state = makeCourt("snowball").observe();
  const step = () => input.command({}, state, state, true, false);
  input.setPrimary("pad", true);
  input.setPrimary("key", true);
  expect(step().strikePressed).toBe(true);
  expect(input.dropPad()).toBe(true);
  input.setPrimary("key", false);
  expect(step().strikeReleased).toBe(false);
  input.pointer({ x: 24, y: 8 });
  input.setPrimary("pointer", true);
  input.setPrimary("pad", true);
  expect(step().strikePressed).toBe(true);
  expect(input.dropPad()).toBe(false);
  expect(step().strikeHeld).toBe(true);
});

it.each([1, 2.4])("normalizes feet and torso after inverting a camera with scale %d", scale => {
  const sport = "snowball";
  const origin = scale === 1 ? { x: 0, y: 0 } : { x: 180, y: 66 };
  const foot = projectCourt(158, 15, sport);
  const torso = { x: foot.x + 2, y: foot.y - 17 };
  const toScreen = (p: typeof foot) => ({ x: (p.x - origin.x) * scale, y: (p.y - origin.y) * scale });
  const inverse = (p: typeof foot) => ({ x: p.x / scale + origin.x, y: p.y / scale + origin.y });
  const normalize = (p: typeof foot) => Math.abs(p.y - torso.y) < 0.001 ? { x: p.x, y: foot.y } : p;
  for (const shooterY of [-54, -37]) {
    const player = { x: -82 * 256, y: shooterY * 256 };
    const shot = (point: typeof foot) => snowballPointerHeading(toScreen(point), player, sport, inverse, normalize);
    expect(shot(foot)).toBe(aimHeading(240, 15 - shooterY));
    const facing = shot(torso);
    expect(Math.abs(facing - shot(foot))).toBeLessThanOrEqual(1);
    expect(shot({ x: torso.x, y: torso.y - 15 })).not.toBe(facing);
  }
});

describe.each(sports)("%s early pack and pump fake", sportId => {
  const emptyCourt = () => {
    const session = makeCourt(sportId);
    session.step({ strikePressed: true, strikeReleased: true });
    for (let i = 0; snowballInputState(session.observe()).held && i < 20; i++) session.step({});
    expect(snowballInputState(session.observe()).held).toBe(false);
    return session;
  };

  it("sends a released early tap once on the first quantized neutral tick, even across scheduler skips", () => {
    const session = emptyCourt();
    const input = new SnowballInput(), scheduler = new InputScheduler();
    const state = session.observe();
    const capture = (frame: CommandFrame, now: number) => {
      const command = input.command(frame, state, state, true, false);
      scheduler.capture(command, now, true, sportId);
      return command;
    };
    input.setPrimary("pointer", true);
    input.setPrimary("pointer", false);
    expect(capture({ moveX: 0.162 }, 0)).toMatchObject({ pack: false });
    expect(scheduler.queuedEdges).toBe(0);
    expect(scheduler.allocate(20, 20, 0, 1000)).toBeNull();
    expect(capture({ moveX: 0.161 }, 17)).toMatchObject({ pack: true });
    expect(scheduler.queuedEdges).toBe(1);
    expect(scheduler.allocate(20, 20, 17, 1000)).toBeNull();
    expect(capture({}, 34)).toMatchObject({ pack: false });
    const allocated = scheduler.allocate(22, 22, 34)?.command;
    expect(allocated).toMatchObject({ pack: true });
    expect(allocated?.strikePressed).toBeUndefined();
    // If prediction/replay now has a packed ball, the captured press cannot throw it.
    const armed = makeCourt(sportId);
    armed.step(allocated);
    expect(snowballInputState(armed.observe())).toMatchObject({ held: true, charging: false, committed: false });
  });

  it("does not throw when an early primary remains held until packing completes", () => {
    const session = emptyCourt();
    const input = new SnowballInput();
    const step = (frame: CommandFrame = {}) => {
      const state = session.observe();
      session.step(input.command(frame, state, state, true, false));
    };
    input.setPrimary("key", true);
    step({ moveX: 1 });
    step();
    expect(snowballInputState(session.observe()).packing).toBe(true);
    for (let i = 0; i < 34; i++) step();
    expect(snowballInputState(session.observe())).toMatchObject({ held: true, charging: false });
    input.setPrimary("key", false);
    step();
    expect(snowballInputState(session.observe()).committed).toBe(false);
    input.setPrimary("key", true);
    step();
    expect(snowballInputState(session.observe()).charging).toBe(true);
  });

  it.each(["timeout", "duck", "dive", "hit", "latch", "reset", "disconnect", "control loss"] as const)(
    "drops unconsumed intent on %s",
    (reason) => {
      const input = new SnowballInput();
      const state = emptyCourt().observe();
      const step = (frame: CommandFrame = {}, raw = state, control = true, latch = false) =>
        input.command(frame, raw, raw, control, latch);
      input.setPrimary("key", true);
      expect(step({ moveX: 1 }).pack).toBe(false);
      if (reason === "timeout") for (let i = 0; i < 6; i++) step({ moveX: 1 });
      if (reason === "duck") step({ moveX: 1, duckHeld: true });
      if (reason === "dive") step({ moveX: 1, slide: true });
      if (reason === "hit") {
        const hit = structuredClone(state);
        hit.players.find(p => p.id === hit.controlledId)!.staggerTicks = 3;
        step({ moveX: 1 }, hit);
      }
      if (reason === "latch") step({}, state, true, true);
      if (reason === "reset") input.reset();
      if (reason === "disconnect") input.dropPad();
      if (reason === "control loss") step({}, state, false);
      expect(step().pack).toBe(false);
      input.setPrimary("key", false);
      expect(step().strikeReleased).toBeFalsy();
    },
  );

  it("fakes a moving standing charge before confirmation and disarms overlapping sources", () => {
    const session = makeCourt(sportId);
    const input = new SnowballInput();
    const step = (frame: CommandFrame = {}, fakeAuthority?: ReturnType<typeof session.observe>) => {
      const state = session.observe();
      const command = input.command(frame, state, state, true, false, fakeAuthority);
      session.step(command);
      return command;
    };
    const confirmed = { ...session.observe(), mode: "match" as const };
    input.setPrimary("touch", true);
    input.touchAim(31);
    step();
    const charging = session.observe();
    expect(input.canFake({ ...charging, mode: "match" }, confirmed, true, false)).toBe(true);
    expect(input.canFake(charging, confirmed, false, false)).toBe(false);
    expect(input.canFake(charging, confirmed, true, true)).toBe(false);
    expect(input.canFake(charging, { ...confirmed, controlledId: "" }, true, false)).toBe(false);
    input.setPrimary("key", true);
    input.requestFake(charging, confirmed, true, false);
    const fake = step({ moveX: 1, aim: input.aim(p => p.x, 0) }, confirmed);
    expect(fake).toEqual({ fake: true, moveX: 1, moveY: undefined, aim: 31, strikeHeld: false });
    expect(input.aim(p => p.x, 0)).toBe(31);
    expect(input.recovering(session.observe())).toBe(true);
    expect(snowballInputState(session.observe())).toMatchObject({ held: true, charging: false, committed: false });
    input.setPrimary("touch", false);
    expect(step().strikeReleased).toBe(false);
    input.setPrimary("key", false);
    expect(step().strikeReleased).toBe(false);
    input.setPrimary("pointer", true);
    expect(step().strikePressed).toBe(false);
    for (let i = 4; i <= SNOWBALL_FAKE_RESET_TICKS; i++) expect(step().strikeHeld).toBe(false);
    input.setPrimary("pointer", false);
    expect(step().strikeReleased).toBe(false);
    input.setPrimary("pointer", true);
    expect(step().strikePressed).toBe(true);
    input.setPrimary("pointer", false);
    expect(step().strikeReleased).toBe(true);
    expect(snowballInputState(session.observe()).committed).toBe(true);
  });

  it("allows a fresh tap exactly on the reset boundary", () => {
    const session = makeCourt(sportId);
    const input = new SnowballInput();
    const step = () => {
      const state = session.observe();
      const command = input.command({}, state, state, true, false);
      session.step(command);
      return command;
    };
    input.setPrimary("pad", true);
    step();
    const charging = session.observe();
    input.requestFake(charging, charging, true, false);
    expect(step().fake).toBe(true);
    input.setPrimary("pad", false);
    for (let i = 1; i < SNOWBALL_FAKE_RESET_TICKS; i++) step();
    input.setPrimary("pointer", true);
    input.setPrimary("pointer", false);
    expect(step()).toMatchObject({ strikePressed: true, strikeReleased: true });
    expect(snowballInputState(session.observe()).committed).toBe(true);
  });

  it.each(["release", "duck", "dive", "cancel", "possession", "early"] as const)(
    "keeps established input when a fake conflicts with %s", reason => {
      const session = makeCourt(sportId);
      const input = new SnowballInput();
      const ready = session.observe();
      if (reason === "early") input.requestFake(ready, ready, true, false);
      input.setPrimary("pointer", true);
      session.step(input.command({}, ready, ready, true, false));
      const charging = session.observe();
      const frame = reason === "duck" ? { duckHeld: true } : reason === "dive" ? { slide: true } :
        reason === "cancel" ? { cancel: true } : {};
      if (reason !== "early") input.requestFake(charging, charging, true, false);
      if (reason === "release") input.setPrimary("pointer", false);
      const authority = structuredClone(charging);
      if (reason === "possession") {
        if (authority.snowball) authority.snowball.athletes[charging.controlledId].phase = "empty";
        else authority.dodge!.balls.find(ball => ball.mode.holderId === charging.controlledId)!.mode.holderId = null;
      }
      const command = input.command(frame, charging, charging, true, false, authority);
      expect(command.fake).toBeUndefined();
      expect(command).toMatchObject(frame);
      if (reason === "release") expect(command.strikeReleased).toBe(true);
      else if (reason !== "cancel") expect(command.strikeHeld).toBe(true);
    },
  );

  it("drops a touch charge on focus reset and does not turn its eventual lift into release", () => {
    const session = makeCourt(sportId);
    const input = new SnowballInput();
    const touch = new CourtTouchControls(() => ({ strikePressed: true }), held => input.setPrimary("touch", held));
    touch.setContext({ primary: true, catch: false, revive: false });
    const step = (now: number) => {
      const state = session.observe();
      const gesture = touch.consume(now);
      const command = input.command({ cancel: gesture.edges.cancel }, state, state, true, false);
      session.step(command);
    };
    touch.down(4, 400, 80, 0, undefined, "action");
    step(17);
    expect(snowballInputState(session.observe()).charging).toBe(true);
    touch.cancel();
    input.reset();
    step(34);
    touch.up(4, 440, 80, 42);
    step(51);
    expect(snowballInputState(session.observe())).toMatchObject({ held: true, charging: false, committed: false });
  });
});

it("waits for both raw and confirmed Teams possession before accepting a throw", () => {
  const sport = "snowball-teams";
  const session = makeCourt(sport);
  const full = session.observe();
  const empty = structuredClone(full);
  const ball = empty.dodge!.balls.find(b => b.mode.holderId === full.controlledId)!;
  ball.mode.holderId = null;
  const input = new SnowballInput();
  input.setPrimary("pad", true);
  expect(input.command({}, full, empty, true, false).strikePressed).toBeFalsy();
  expect(input.command({}, full, full, true, false).strikeHeld).toBe(false);
  input.setPrimary("pad", false);
  input.setPrimary("pad", true);
  expect(input.command({}, full, full, true, false).strikePressed).toBe(true);
});

it("leaves an intentional mouse heading selected during small gamepad drift", () => {
  const input = new SnowballInput();
  input.updatePadAim({ x: 0.56, y: 0.21 }, "snowball");
  input.pointer({ x: 42, y: 31 });
  expect(input.updatePadAim({ x: 0.58, y: 0.20 }, "snowball")).toBe(false);
  expect(input.aim(p => p.x, 64)).toBe(42);
  expect(input.updatePadAim({ x: 0.72, y: 0.20 }, "snowball")).toBe(true);
  expect(input.aim(p => p.x, 64)).not.toBe(42);
});

it.each(["confirmed", "released", "expired", "interrupted"] as const)(
  "resolves a new Teams hold at a full pack meter only while still valid (%s)", outcome => {
    const full = makeCourt("snowball-teams").observe();
    full.tick = 90;
    const waiting = structuredClone(full);
    const id = full.controlledId;
    waiting.dodge!.balls.find(b => b.mode.holderId === id)!.mode.holderId = null;
    waiting.dodge!.athletes[id].packUntil = waiting.tick;
    const input = new SnowballInput();
    input.setPrimary("pad", true);
    const sample = (shown: typeof full, frame: CommandFrame = {}) =>
      input.command(frame, full, shown, true, false);
    expect(sample(waiting).strikePressed).toBeFalsy();
    if (outcome === "released") input.setPrimary("pad", false);
    if (outcome === "expired") for (let i = 0; i < 7; ++i) sample(waiting);
    if (outcome === "interrupted") sample(waiting, { slide: true });
    const first = sample(full);
    expect(!!first.strikePressed).toBe(outcome === "confirmed");
    expect(!!first.strikeHeld).toBe(outcome === "confirmed");
    expect(first.strikeReleased).toBeFalsy();
    expect(sample(full).strikePressed).toBeFalsy();
  },
);
