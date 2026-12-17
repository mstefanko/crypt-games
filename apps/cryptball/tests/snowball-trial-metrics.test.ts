import { describe, expect, it } from "vitest";
import { shotBattery, verifyShot } from "../../../scripts/snowball-trials/battery";
import { eightSeatTrials } from "../../../scripts/snowball-trials/design";
import { verifyMeasurement } from "../../../scripts/snowball-trials/verify-measurement";
import { measure } from "../../../scripts/snowball-trials/measure";
import { profilePackets } from "../../../scripts/snowball-trials/packets";
import { createScriptPolicy, isLive, trialSession, type Trial } from "../../../scripts/snowball-trials/session";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { aimHeading, FIXED } from "../sim/rules";

const sports = ["snowball", "snowball-teams"] as const;

describe("Yard Trial A reviewed measurements", () => {
  it("latches long charge and target across the policy cycle and a nearer enemy", () => {
    const seed = 0;
    const trial: Trial = { sport: "snowball", seed, rotation: 0, policy: "script",
      roster: ["player-0", "player-1", "player-2"] };
    const { session, participants } = trialSession(trial);
    while (!isLive(session.observe())) session.stepParticipants({});
    const state = session.observe();
    const actor = participants.find(p => p.id === "role-0-0")!;
    const shooter = state.players.find(p => p.id === actor.playerId)!;
    const [target, decoy] = state.players.filter(p => p.id !== shooter.id);
    Object.assign(shooter, { x: -120 * FIXED, y: 62 * FIXED });
    Object.assign(target, { x: 120 * FIXED, y: 62 * FIXED });
    Object.assign(decoy, { x: -120 * FIXED, y: -20 * FIXED });
    const policy = createScriptPolicy();
    expect(policy(state, [actor], seed, 70)[actor.id]).toMatchObject({ strikePressed: true, aim: 0 });
    expect(policy.intentFor?.(actor.id)).toMatchObject({ selection: "long-in-band", selectedUnits: 240, targetId: target.id });
    shooter.charging = true;
    shooter.chargeTicks = 10;
    target.y = 0;
    const aim = aimHeading(target.x - shooter.x, target.y - shooter.y);
    expect(policy(state, [actor], seed, 79)[actor.id]).toEqual({ aim, strikeHeld: true });
    state.snowball!.athletes[target.id].health = 0;
    shooter.chargeTicks = SNOWBALL_CHARGE_TICKS - 1;
    expect(policy(state, [actor], seed, 98)[actor.id]).toEqual({ aim, strikeReleased: true });
    shooter.charging = false;
    expect(policy(state, [actor], seed, 70)[actor.id]).toMatchObject({ strikePressed: true });
    expect(policy.intentFor?.(actor.id)).toMatchObject({ selection: "long-nearest-fallback", selectedUnits: 82, targetId: decoy.id });
  });

  it("crosses Teams rotations and balances swapped roles over thirty bouts", () => {
    const trials = eightSeatTrials("snowball-teams");
    expect(trials).toHaveLength(30);
    expect(trials.filter(t => t.swap)).toHaveLength(15);
    expect(new Set(trials.map(t => t.rotation)).size).toBe(4);
    for (const seed of [201, 202, 203]) {
      const cases = trials.filter(t => t.seed === seed);
      const rotations = new Set(cases.map(t => t.rotation));
      expect(rotations.size).toBe(2);
      for (const rotation of rotations) {
        expect(cases.filter(t => t.rotation === rotation).map(t => t.swap)).toEqual([false, true]);
      }
    }
  });

  it.each(sports)("changes real opening motion at fixed starts in %s", sport => {
    const cases = [201, 202].map(inputSeed => measure({
      sport, seed: 201, inputSeed, rotation: 0, policy: "mixed", tickLimit: 300,
    }, false));
    expect(cases[0].initialPosition).toBe(cases[1].initialPosition);
    expect(cases[0].openingMotion).not.toBe(cases[1].openingMotion);
    expect(cases.every(r => r.truncated && !r.clockExpiry)).toBe(true);
  });

  it.each([
    { sport: "snowball", seed: 201, rotation: 0, policy: "stock" },
    { sport: "snowball-teams", seed: 207, rotation: 1, policy: "mixed", swap: true },
  ] satisfies Trial[])("counts the terminal-tick elimination as an interrupted pack in $sport", trial => {
    const result = measure(trial, false);
    const elimination = result.raw.events.find(e => e.tick === result.ticks &&
      (e.type === "snowball-eliminated" || e.type === "dodge-out"));
    expect(elimination).toBeDefined();
    expect(result.truncated).toBe(false);
    expect(result.packs).toContainEqual(expect.objectContaining({
      seat: elimination!.playerId, result: "interrupted", cause: "eliminated", end: result.ticks,
    }));
  });

  it("joins every staged release and terminal contact and verifies zero-charge edges in both modes", () => {
    const shots = shotBattery();
    expect(shots).toHaveLength(34);
    expect(shots.every(shot => verifyShot(shot))).toBe(true);
    const shot = shots[0];
    expect(verifyShot({ ...shot, release: { ...shot.release, units: shot.release.units + 1 } })).toBe(false);
    for (const sport of sports) {
      const mode = shots.filter(s => s.trial.sport === sport);
      const full = mode.filter(s => s.launch.charge === SNOWBALL_CHARGE_TICKS);
      expect(full).toHaveLength(15);
      expect(new Set(full.map(s => s.release.units))).toEqual(new Set([225, 285, 345, 405, 465]));
      expect(full.some(s => s.outcome === "target-hit")).toBe(true);
      expect(full.some(s => s.outcome === "target-miss")).toBe(true);
      expect(mode.filter(s => s.launch.charge === 0).map(s => s.launch.z))
        .toEqual([SNOWBALL_STANDING_HEIGHT, SNOWBALL_DUCK_HEIGHT]);
      for (const shot of full) {
        expect(shot.launch.tick).toBeGreaterThan(shot.release.tick);
        expect(shot.contact.tick).toBeGreaterThanOrEqual(shot.launch.tick);
        if (shot.posture === "moving") expect(shot.motionTicks).toBeGreaterThan(0);
        if (shot.posture === "duck") expect(shot.duckTicks).toBeGreaterThan(0);
      }
    }
  });

  it.each(sports)("starts and renews escape episodes only on vulnerable samples in %s", sport => {
    const { escapes, raw: { samples } } = measure({ sport, seed: 201, rotation: 0, policy: "mixed", tickLimit: 900 });
    expect(samples.some(row => !row.vulnerable && row.loaded >= 2)).toBe(true);
    expect(escapes.length).toBeGreaterThan(0);
    for (const escape of escapes) {
      const trigger = samples.find(row => row.activeTick === escape.start && row.target === escape.seat);
      expect(trigger?.vulnerable).toBe(true);
      expect(trigger?.loaded).toBeGreaterThanOrEqual(2);
      if (escape.renewed) expect(samples.some(row => row.target === escape.seat && row.vulnerable &&
        row.loaded >= 2 && row.activeTick > escape.finish! && row.activeTick < escape.followup!)).toBe(true);
    }
  }, 15_000);

  it("rejects altered threat rows, pack causes, escapes and release attribution during replay", () => {
    const { raw, ...summary } = measure({ sport: "snowball", seed: 201, rotation: 0, policy: "mixed", tickLimit: 240 });
    expect(verifyMeasurement("original", summary, raw, true).sha256).toBe(summary.sha256);
    expect(summary.chargeShots.some(shot => shot.controller === "script" && shot.release?.intendedTargetId &&
      shot.release.intendedTargetUnits !== null)).toBe(true);
    expect(summary.chargeShots.some(shot => shot.controller === "bot")).toBe(true);
    for (const shot of summary.chargeShots.filter(shot => shot.controller === "bot")) {
      expect(shot.release).toMatchObject({ selection: null, intendedTargetId: null, intendedTargetUnits: null });
    }
    const damagedSamples = structuredClone(raw);
    damagedSamples.samples[0].loaded++;
    expect(() => verifyMeasurement("sample", summary, damagedSamples, true)).toThrow(/threat samples mismatch/);
    damagedSamples.samples = [];
    expect(() => verifyMeasurement("omitted samples", summary, damagedSamples, true)).toThrow(/threat samples mismatch/);
    const damagedPack = structuredClone(summary);
    damagedPack.packs[0].cause = "unresolved";
    expect(() => verifyMeasurement("pack", damagedPack, raw, true)).toThrow(/packs mismatch/);
    const damagedEscape = structuredClone(summary);
    damagedEscape.escapes[0].start++;
    expect(() => verifyMeasurement("escape", damagedEscape, raw, true)).toThrow(/escapes mismatch/);
    const damagedShot = structuredClone(summary);
    damagedShot.chargeShots[0].release!.intendedTargetUnits = 401;
    expect(() => verifyMeasurement("shot", damagedShot, raw, true)).toThrow(/charge shots mismatch/);
  }, 15_000);

  it.each(sports)("admits and drains the maximum legal input window in %s", sport => {
    const profile = profilePackets(sport, 1200, 201, true, 201);
    expect(profile.scenario).toBe("aim-only-max-legal-admission-window");
    expect(Object.values(profile.input.admittedPerPeer)).toEqual(Array(8).fill(83));
    expect(profile.input.objectValidationAndAdmissionMs.count).toBe(664);
    expect(profile.packetErrors).toEqual([]);
    expect(profile.codecs.snapshotEncodeMs.count).toBe(profile.codecs.snapshotDecodeMs.count);
  });
});
