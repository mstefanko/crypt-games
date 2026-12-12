import { describe, expect, it } from "vitest";
import type { Observation, SportId } from "../src/contract";
import { eligibleTouchTeammates } from "../src/control-events";
import { courtMoves } from "../src/court-moves";
import type { MoveContext } from "../src/move-model";
import { HOCKEY } from "../sim/modes/cryptcheck/spec";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { volleyReach } from "../sim/modes/rift-volley";
import { FIXED, RULES } from "../sim/rules";
import { createCryptballSession, createInitialState } from "../sim/session";

function context(overrides: Partial<MoveContext> = {}): MoveContext {
  return {
    device: "keyboard", leftHanded: false, canSwitch: true, confirmed: null,
    fakeReady: false, recovering: false, rearm: false, moving: false,
    ...overrides,
  };
}

function fixture(sport: SportId) {
  const state = createInitialState("match", {}, sport);
  state.phase = "play";
  state.tick = 120;
  const player = state.players.find(p => p.id === state.controlledId)!;
  return { state, player };
}

function moves(state: Observation, overrides?: Partial<MoveContext>) {
  return Object.fromEntries(courtMoves(state, context(overrides)).map(slot => [slot.id, slot]));
}

describe("court move HUD", () => {
  it.each([
    ["cryptball", "Strike", "Pass", "Slide", "Dash"],
    ["cryptkick", "Kick", "Pass", "Tackle", "Sprint"],
    ["cryptcheck", "Shoot", "Pass", "Poke", "Burst"],
    ["rift-volley", "Serve", "Set", "Dig", "Dash"],
    ["crypt-dodge", "Throw", "Pass", "Dive", "Dash"],
    ["crypt-guardian", "Catch", "Revive", "Evade", "Dash"],
  ] as const)("keeps %s slots and guide bindings stable in pause", (sport, primary, pass, defense, dash) => {
    const { state, player } = fixture(sport);
    if (state.dodge) {
      state.dodge.balls[0].mode.state = "held";
      state.dodge.balls[0].mode.holderId = player.id;
    }
    state.phase = "ready";
    const expected = [["primary", primary], ["pass", pass], ["defense", defense]];
    if (sport === "cryptcheck") expected.push(["check", "Check"]);
    expected.push(["dash", dash], ["switch", "Switch"]);
    for (const device of ["keyboard", "touch", "gamepad"] as const) {
      const slots = courtMoves(state, context({ device }));
      expect(slots.map(({ id, name }) => [id, name])).toEqual(expected);
      for (const { key, name, status, tip } of slots) {
        expect(key.length).toBeLessThanOrEqual(5);
        expect(name.length).toBeLessThanOrEqual(7);
        expect(status.length).toBeLessThanOrEqual(8);
        expect(tip).toBeTruthy();
      }
      expect(slots[0].key).toBe(device === "touch" ? (sport === "rift-volley" ? "Tap" : "Hold") : "J");
    }
  });

  it("leaves winter and observations without a controlled athlete to the host", () => {
    for (const sport of ["snowball", "snowball-teams"] as const)
      expect(courtMoves(fixture(sport).state, context())).toEqual([]);
    const { state } = fixture("cryptball");
    state.controlledId = "spectator";
    expect(courtMoves(state, context())).toEqual([]);
  });

  it("follows actual shot charge, swing and recovery through the normal command path", () => {
    const session = createCryptballSession({ sportId: "cryptball", mode: "practice" });
    for (let i = 0; i < 180 && session.getPhase() === "ready"; i++) session.step();
    expect(session.getPhase()).toBe("play");
    session.step({ strikePressed: true, strikeHeld: true });
    for (let i = 1; i < RULES.chargeCap; i++) session.step({ strikeHeld: true });
    expect(moves(session.observe()).primary).toMatchObject({ state: "active", status: "100%", fill: 1 });
    session.step({ strikeReleased: true });
    expect(moves(session.observe()).primary).toMatchObject({ state: "active", status: "Swing" });
    expect(moves(session.observe()).pass.status).toBe("Recover");
    for (let i = 0; i < 9; i++) session.step();
    expect(moves(session.observe()).primary.status).toBe("Recover");
    for (let i = 0; i < 18; i++) session.step();
    expect(moves(session.observe()).primary.state).toBe("ready");
  });

  it("shows burst and slide reuse separately and retains the shorter movement lock", () => {
    const { state, player } = fixture("cryptball");
    player.slideTicks = 1;
    player.slideReady = state.tick + 47;
    expect(moves(state).defense.state).toBe("active");
    player.slideTicks = 0;
    player.slideRecovery = 14;
    player.dashCooldown = 1;
    expect(moves(state).defense.status).toBe("0.8s");
    expect(moves(state).dash.status).toBe("0.1s");
    player.dashCooldown = 0;
    expect(moves(state).dash.status).toBe("Recover");
    state.tick = player.slideReady - 1;
    player.slideRecovery = 0;
    expect(moves(state).defense.state).toBe("ready");
    expect(moves(state).dash.state).toBe("ready");
  });

  it("follows the new controlled athlete through the switch lockout", () => {
    const session = createCryptballSession({ sportId: "cryptball", mode: "practice" });
    for (let i = 0; i < 180 && session.getPhase() === "ready"; i++) session.step();
    const before = session.observe();
    session.step({ switch: true });
    expect(session.observe().controlledId).not.toBe(before.controlledId);
    expect(moves(session.observe()).switch.status).toBe("Recover");
    for (let i = 0; i < 17; i++) session.step();
    expect(moves(session.observe()).switch.status).toBe("Ready");
  });

  it("uses contextual touch passes, handed guidance and host switch eligibility", () => {
    const { state, player } = fixture("cryptkick");
    const touch = { device: "touch", leftHanded: true, canSwitch: eligibleTouchTeammates(state).length > 0 } as const;
    expect(moves(state, touch).pass.status).toBe("No ball");
    expect(moves(state, touch).switch.state).toBe("ready");
    expect(moves(state, touch).primary.tip).toContain("left half");
    expect(moves(state).pass.state).toBe("ready");
    expect(moves(state).pass.tip).toMatch(/middle-click.*Right-click/);
    state.possessionId = player.id;
    expect(moves(state, touch).pass.state).toBe("ready");
    expect(moves(state, touch).switch.status).toBe("Pass");
    expect(moves(state).switch.state).toBe("ready");
    expect(moves(state, { canSwitch: false }).switch.status).toBe("No ally");
  });

  it("distinguishes a hockey check, poke, down state and check recovery", () => {
    const { state, player } = fixture("cryptcheck");
    const skater = state.hockey!.skaters[player.id];
    const touch = { device: "touch" } as const;
    state.possessionId = player.id;
    expect(moves(state, touch).defense.status).toBe("Has puck");
    expect(moves(state).defense.state).toBe("ready");
    expect(moves(state, touch).check).toMatchObject({ key: "Flick", state: "ready" });
    player.charging = true;
    expect(moves(state).check.status).toBe("Charging");
    player.charging = false;
    skater.check = { elapsed: HOCKEY.checkTell, heading: 0, hits: [], id: 1 };
    expect(moves(state).check.state).toBe("active");
    expect(moves(state).switch.status).toBe("Checking");
    skater.check.elapsed += HOCKEY.checkActive;
    expect(moves(state).check.status).toBe("Recover");
    skater.check = null;
    skater.downTicks = 2;
    expect(Object.values(moves(state)).map(slot => slot.status)).toEqual(Array(6).fill("Down"));
  });

  it("shows who can serve and matches touch set and dig routing during the rally", () => {
    const { state, player } = fixture("rift-volley");
    const touch = { device: "touch" } as const;
    expect(moves(state, touch).primary).toMatchObject({ name: "Serve", key: "Tap", state: "ready" });
    const teammate = eligibleTouchTeammates(state)[0];
    state.controlledId = teammate.id;
    expect(moves(state).primary.status).toBe("Serving");
    teammate.charging = true;
    teammate.chargeTicks = RULES.chargeCap / 2;
    expect(moves(state).primary.status).toBe("50%");
    state.controlledId = player.id;
    state.volley!.serving = false;
    state.ball.x = player.x;
    state.ball.y = player.y;
    state.ball.z = volleyReach("dig").maxHeight;
    state.ball.vz = -1;
    expect(moves(state, touch).pass.status).toBe("No pass");
    expect(moves(state, touch).defense.state).toBe("ready");
    state.ball.vz = 1;
    expect(moves(state, touch).pass.state).toBe("ready");
    state.ball.z = volleyReach("set").maxHeight + 1;
    expect(moves(state, touch).pass.state).toBe("blocked");
    expect(moves(state).pass.state).toBe("ready");
  });

  it("uses the local Dodge ball, standing catch recovery, rearm and throw charge", () => {
    const { state, player } = fixture("crypt-dodge");
    const dodge = state.dodge!;
    const athlete = dodge.athletes[player.id];
    for (const ball of dodge.balls) {
      ball.mode.state = "dead-loose";
      ball.mode.holderId = null;
    }
    expect(moves(state).primary).toMatchObject({ name: "Catch", state: "ready" });
    expect(moves(state, { rearm: true }).primary.status).toBe("Release");
    athlete.catchStart = state.tick;
    athlete.catchReady = state.tick + DODGE.catchTell + DODGE.catchActive + DODGE.catchRecovery;
    athlete.catchKind = "standing";
    expect(moves(state).primary.state).toBe("active");
    state.tick += DODGE.catchTell + DODGE.catchActive - 2;
    expect(moves(state).primary.state).toBe("active");
    state.tick++;
    expect(moves(state).primary.status).toBe("Recover");
    state.tick = athlete.catchReady;
    expect(moves(state).primary.state).toBe("ready");
    const second = dodge.balls[1];
    second.mode.state = "held";
    second.mode.holderId = player.id;
    second.retired = true;
    expect(moves(state).primary.name).toBe("Catch");
    second.retired = false;
    athlete.needsRelease = true;
    expect(moves(state).primary).toMatchObject({ name: "Throw", status: "Release" });
    athlete.needsRelease = false;
    player.charging = true;
    player.chargeTicks = 24;
    expect(moves(state).primary).toMatchObject({ status: "80%", fill: 0.8 });
    player.charging = false;
    athlete.pendingThrow = { releaseTick: state.tick + 3, heading: 0, charge: DODGE.chargeTicks };
    expect(moves(state).primary).toMatchObject({ status: "100%", fill: 1 });
    expect(moves(state).pass.status).toBe("Recover");
    athlete.pendingThrow = null;
    dodge.subphase = "settling";
    expect(moves(state).primary.status).toBe("Time up");
    athlete.downUntil = state.tick + 2;
    expect(moves(state).defense.status).toBe("Down");
    state.tick = athlete.downUntil - 1;
    expect(moves(state).defense.state).toBe("ready");
    player.slideTicks = 1;
    expect(moves(state).switch.status).toBe("Recover");
    athlete.lives = 0;
    expect(moves(state).primary.status).toBe("Out");
  });

  it("shows Fire through the last release that beats the deadline, retaining charge and locked throws", () => {
    const { state, player } = fixture("crypt-dodge");
    const dodge = state.dodge!;
    const athlete = dodge.athletes[player.id];
    dodge.balls[0].mode.state = "held";
    dodge.balls[0].mode.holderId = player.id;
    athlete.fireReturnUntil = state.tick + DODGE.fireReturnTicks;
    expect(moves(state).primary).toMatchObject({ name: "Fire", status: "4.9s", state: "ready" });
    player.charging = true;
    player.chargeTicks = DODGE.chargeTicks / 2;
    const lastRelease = athlete.fireReturnUntil - 1;
    state.tick = lastRelease - DODGE.throwTell - 1;
    expect(moves(state).primary).toMatchObject({ name: "Fire", status: "50%" });
    state.tick++;
    expect(moves(state).primary.name).toBe("Throw");
    athlete.passAssistUntil = state.tick + 1;
    expect(moves(state).primary.name).toBe("Fire");
    player.charging = false;
    athlete.pendingThrow = { releaseTick: lastRelease, heading: 0, charge: player.chargeTicks };
    state.tick = lastRelease - 1;
    expect(moves(state).primary).toMatchObject({ name: "Fire", status: "50%" });
  });

  it("uses Guardian catch windows, line of sight, revive progress and possession", () => {
    const { state, player } = fixture("crypt-guardian");
    const guardian = state.guardian!;
    const athlete = guardian.athletes[player.id];
    const ally = state.players.find(p => p !== player)!;
    const target = guardian.athletes[ally.id];
    player.x = -90 * FIXED;
    player.y = 0;
    ally.x = player.x;
    ally.y = player.y;
    athlete.catchUntil = state.tick + 2;
    athlete.catchReady = state.tick + 25;
    expect(moves(state).primary).toMatchObject({ name: "Catch", state: "active" });
    state.tick = athlete.catchUntil - 1;
    expect(moves(state).primary.status).toBe("Recover");
    target.status = "down";
    ally.y += 19 * FIXED;
    expect(moves(state).pass.status).toBe("Get near");
    ally.y = player.y + 12 * FIXED;
    const cover = guardian.cover[0];
    cover.x = player.x;
    cover.y = player.y + 6 * FIXED;
    expect(moves(state).pass.status).toBe("Get near");
    cover.hp = 0;
    expect(moves(state).pass).toMatchObject({ name: "Revive", state: "ready" });
    expect(moves(state, { device: "touch" }).primary.status).toBe("Revive");
    target.reviveBy = player.id;
    target.reviveTicks = 45;
    expect(moves(state).pass).toMatchObject({ status: "50%", fill: 0.5 });
    expect(moves(state).defense.status).toBe("Reviving");
    state.possessionId = player.id;
    player.charging = true;
    player.chargeTicks = RULES.chargeCap / 2;
    expect(moves(state).primary).toMatchObject({ name: "Throw", status: "50%", fill: 0.5 });
    expect(moves(state).pass.name).toBe("Pass");
    athlete.status = "down";
    expect(moves(state).primary.status).toBe("Down");
    expect(moves(state).switch.state).toBe("ready");
  });
});
