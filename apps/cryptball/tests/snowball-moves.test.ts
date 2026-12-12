import { describe, expect, it } from "vitest";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import type { Observation } from "../src/contract";
import type { MoveContext } from "../src/move-model";
import { snowballInputState } from "../src/snowball-input";
import { snowballMoves, snowMoveCooldown } from "../src/snowball-moves";

const sports = ["snowball", "snowball-teams"] as const;

function court(sportId: typeof sports[number]) {
  const session = createCryptballSession({ sportId, mode: "practice", seed: 2198 });
  for (let i = 0; !snowballInputState(session.observe()).live && i < 240; i++) session.step({});
  return session;
}

function slots(raw: Observation, context: Partial<MoveContext> = {}) {
  return snowballMoves(raw, {
    device: "keyboard", leftHanded: false, canSwitch: false, confirmed: raw,
    fakeReady: false, recovering: false, rearm: false, moving: false, ...context,
  });
}

const primary = (raw: Observation, context?: Partial<MoveContext>) => slots(raw, context)[0];

describe.each(sports)("%s moves", sportId => {
  it("keeps the slot order and guide bindings without live control", () => {
    const raw = court(sportId).observe();
    expect(slots(raw).map(slot => slot.id)).toEqual(["primary", "fake", "duck", "dive", "slide", "jump"]);
    expect(slots({ ...raw, phase: "ready" })).toHaveLength(6);
    expect(slots({ ...raw, controlledId: "missing" })).toEqual([]);
    for (const device of ["keyboard", "gamepad", "touch"] as const) {
      const guide = slots(raw, { device, leftHanded: true, confirmed: null });
      expect(guide.every(slot => slot.state === "blocked")).toBe(true);
      expect(guide[0].guideKey).toBe({ keyboard: "J / E", gamepad: "RT / X", touch: "Tap" }[device]);
      expect(guide[0].tip).toMatch(/throw.*pack/i);
      expect(guide[0].tip).toContain({ keyboard: "E, J or left-click", gamepad: "X, RT or A", touch: "left half" }[device]);
      for (const slot of guide) {
        expect(slot.status.length).toBeLessThanOrEqual(8);
        expect(slot.name.length).toBeLessThanOrEqual(7);
        expect(slot.key.length).toBeLessThanOrEqual(5);
      }
    }
    expect(slots(raw, { confirmed: { ...raw, controlledId: "other" } }).every(slot => slot.state === "blocked")).toBe(true);
  });

  it("shows the exact standing snap release band and keeps low charge frozen", () => {
    const session = court(sportId);
    session.step({ strikePressed: true, strikeHeld: true });
    let raw = session.observe();
    expect(primary(raw)).toMatchObject({ status: "3%", fill: 1 / 30, band: [15 / 30, 19 / 30] });
    for (let i = 1; i <= 19; i++) {
      session.step({ strikeHeld: true });
      raw = session.observe();
      const release = i + 1;
      const percent = Math.round(release / 30 * 100) + "%";
      expect(primary(raw).status).toBe(release >= 15 && release <= 19 ? "Snap " + percent : percent);
    }
    session.step({ strikeHeld: true, duckHeld: true });
    raw = session.observe();
    expect(primary(raw)).toMatchObject({ status: "Low 63%", fill: 19 / 30 });
    expect(primary(raw).band).toBeUndefined();
    expect(slots(raw)[2]).toMatchObject({ state: "active", status: "Held" });
    expect(slots(raw)[1].status).toBe("Stand");
  });

  it("shows windup, empty-hand gates and packing progress", () => {
    const session = court(sportId);
    session.step({ strikePressed: true, strikeReleased: true });
    let raw = session.observe();
    expect(primary(raw)).toMatchObject({ name: "Throw", state: "active", status: "Windup" });
    expect(slots(raw).slice(3).every(slot => slot.status === "Windup")).toBe(true);
    while (snowballInputState(raw).held) {
      session.step({});
      raw = session.observe();
    }
    expect(primary(raw, { moving: true })).toMatchObject({ name: "Pack", status: "Stop" });
    expect(primary(raw, { device: "gamepad", rearm: true })).toMatchObject({ key: "X", state: "ready" });
    expect(primary(raw, { device: "touch", rearm: true }).status).toBe("Let go");
    expect(primary(raw).tip).toMatch(/throw.*pack/i);
    session.step({ pack: true });
    raw = session.observe();
    expect(primary(raw, { rearm: true })).toMatchObject({ name: "Pack", status: "Packing", fill: 0 });
    for (let i = 0; i < 15; i++) session.step({});
    raw = session.observe();
    expect(primary(raw)).toMatchObject({ status: "Packing", fill: .5 });
    const packing = raw;
    for (let i = 0; i < 15; i++) session.step({});
    raw = session.observe();
    expect(primary(raw, { confirmed: packing })).toMatchObject({ name: "Pack", status: "Packing" });
    expect(primary(raw)).toMatchObject({ name: "Throw", state: "ready" });
  });

  it("uses the fake predicate and distinguishes rearm from short recovery", () => {
    const session = court(sportId);
    session.step({ strikePressed: true, strikeHeld: true });
    const charging = session.observe();
    expect(slots(charging, { fakeReady: true })[1]).toMatchObject({ state: "ready", key: "F" });
    expect(slots(charging)[1].state).toBe("blocked");
    session.step({ fake: true });
    const raw = session.observe();
    expect(primary(raw, { recovering: true, rearm: true })).toMatchObject({ state: "cooldown", status: "Recover" });
    expect(primary(raw, { rearm: true }).status).toBe("Let go");
    expect(slots(raw, { recovering: true })[1].status).toBe("Recover");
    expect(slots(raw, { recovering: true }).slice(2).every(slot => slot.state === "ready")).toBe(true);
  });

  it("shows the moving cap, apex, open window and final valid release tick", () => {
    const session = court(sportId);
    const authority = session.observe();
    session.step({ strikePressed: true, strikeHeld: true });
    for (let i = 0; i < 17; i++) session.step({ strikeHeld: true });
    session.step({ jump: true, strikeHeld: true, moveX: 1 });
    let raw = session.observe();
    expect(primary(raw, { confirmed: authority })).toMatchObject({ status: "Max 47%", fill: 14 / 30 });
    expect(primary(raw).band).toBeUndefined();
    expect(primary(raw, { rearm: true }).status).toBe("Let go");
    expect(slots(raw).slice(3).map(slot => [slot.status, slot.state])).toEqual([
      ["1.1s", "cooldown"], ["1.1s", "cooldown"], ["1.1s", "active"],
    ]);
    expect(slots(raw)[2].state).toBe("blocked");

    for (let i = 0; i < 3; i++) session.step({ strikeHeld: true });
    raw = session.observe();
    expect(primary(raw).status).toBe("Apex 47%");
    while (snowballInputState(raw).player!.slideTicks > 7) {
      session.step({ strikeHeld: true });
      raw = session.observe();
    }
    expect(primary(raw).state).toBe("active");
    session.step({ strikeHeld: true });
    expect(primary(session.observe()).status).toBe("Closed");
  });

  it("keeps Vault visible during an actual crossing and blocks throwing", () => {
    const session = court(sportId);
    const checkpoint = session.capture();
    const player = checkpoint.state.players.find(p => p.id === checkpoint.state.controlledId)!;
    Object.assign(player, { x: -126 * FIXED, y: 61 * FIXED });
    session.restore(checkpoint);
    const before = session.observe();
    session.step({ slide: true, moveY: -1 });
    const raw = session.observe();
    expect(primary(raw, { confirmed: before })).toMatchObject({ name: "Throw", status: "Crossing", state: "blocked" });
    expect(slots(raw, { device: "gamepad" })[3]).toMatchObject({ name: "Vault", key: "RB", state: "active" });
  });

  it("changes the Dive label for crossing and shares the timer through recovery", () => {
    const session = court(sportId);
    const open = session.observe();
    expect(slots(open, { crossing: "vault" })[3]).toMatchObject({ name: "Vault", key: "Space", state: "ready" });
    expect(slots(open, { crossing: "climb", device: "touch" })[3]).toMatchObject({ name: "Climb", key: "Climb" });
    session.step({ slide: true, moveX: 1 });
    let raw = session.observe();
    while (snowballInputState(raw).player!.slideTicks) {
      session.step({});
      raw = session.observe();
    }
    expect(primary(raw).status).toBe("Recover");
    expect(slots(raw).slice(3).every(slot => slot.state === "cooldown")).toBe(true);
    const readyTick = snowballInputState(raw).player!.slideReady;
    while (raw.tick < readyTick - 1) {
      session.step({});
      raw = session.observe();
    }
    expect(slots(raw).slice(3).every(slot => slot.state === "ready")).toBe(true);
  });
});

it("rounds the movement cooldown up from the next command tick", () => {
  expect(snowMoveCooldown(166, 100)).toBe("1.1s");
  expect(snowMoveCooldown(107, 100)).toBe("0.1s");
  expect(snowMoveCooldown(108, 100)).toBe("0.2s");
  expect(snowMoveCooldown(102, 100)).toBe("0.1s");
  expect(snowMoveCooldown(101, 100)).toBe("");
  expect(snowMoveCooldown(100, 100)).toBe("");
});

it("rejects authority from a different Teams round", () => {
  const raw = court("snowball-teams").observe();
  const confirmed = structuredClone(raw);
  confirmed.dodge!.round++;
  expect(slots(raw, { confirmed }).every(slot => slot.state === "blocked")).toBe(true);
});
