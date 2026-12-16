import { DEPTH_SCALE } from "@onepage/game-runtime-three";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import { SNOWBALL_RUN_CYCLE_DISTANCE } from "../src/animation";
import type { SportId } from "../src/contract";
import { createAthleteMotion, sampleAthleteMotion, type AthleteMotion } from "../src/diorama/athlete-motion";
import type { CourtActor } from "../src/diorama/types";
import { JOG_CURVES } from "../src/diorama/winter-jog-data";
import { projectCourt } from "../src/projection";

const up = new Vector3(0, 1, 0);
const actor: CourtActor = {
  id: "player-0", ...projectCourt(160, 50, "snowball"), lift: 0, heading: 64,
  clip: "run", phase: .36, color: 0xffffff, alpha: 1, flash: false,
};

function boot(motion: AthleteMotion, side: "left" | "right", at = actor) {
  return motion[side === "left" ? "leftFoot" : "rightFoot"].clone()
    .applyAxisAngle(up, motion.yaw + motion.stepYaw).multiplyScalar(.82)
    .add(new Vector3(at.x, 0, at.y * DEPTH_SCALE));
}

function playerFor(sportId: SportId, angle: number, phase: number) {
  return {
    ...createCryptballSession({ sportId }).observe().players[0]!,
    vx: Math.cos(angle) * 50 * 256,
    vy: Math.sin(angle) * 50 * 256,
    distance: Math.round(phase * SNOWBALL_RUN_CYCLE_DISTANCE),
  };
}

describe("winter directional jogs", () => {
  it("keeps the boots on their own side of one another throughout a strafe", () => {
    const motion = createAthleteMotion();
    for (let sector = 0; sector < 8; sector++) {
      const player = playerFor("snowball", sector * Math.PI / 4, 0);
      for (let i = 0; i < 48; i++) {
        player.distance = i * 256;
        sampleAthleteMotion(motion, actor, "snowball", i, false, false, player);
        const gap = motion.rightFoot.x - motion.leftFoot.x;
        expect(gap).toBeGreaterThan(5);
        expect(gap).toBeLessThan(22);
      }
    }
  });

  it("uses eight distinct donor samples and preserves left and right contacts at the print phase", () => {
    expect(JOG_CURVES).toHaveLength(8);
    expect(new Set(JOG_CURVES.map(curve => JSON.stringify(curve))).size).toBe(8);
    for (const sport of ["snowball", "snowball-teams"] as const) {
      for (let sector = 0; sector < 8; sector++) {
        const direction = (2 - sector) * Math.PI / 4;
        const player = playerFor(sport, direction, 0);
        const motion = createAthleteMotion();
        for (const [side, phase] of [["left", 0], ["right", .5]] as const) {
          player.distance = phase * SNOWBALL_RUN_CYCLE_DISTANCE;
          sampleAthleteMotion(motion, { ...actor, phase }, sport, 20, false, false, player);
          const other = side === "left" ? "right" : "left";
          expect(motion[side === "left" ? "leftFoot" : "rightFoot"].y).toBe(2.3);
          expect(motion[other === "left" ? "leftFoot" : "rightFoot"].y).toBeGreaterThan(2.3);
          expect(Math.abs(motion.stepYaw)).toBeLessThanOrEqual(.22);
          if (sector === 4) expect(motion.stepYaw).toBeCloseTo(0);
          const contact = boot(motion, side);
          const progress = .1875;
          const traveled = progress * 48;
          const at = {
            ...actor, phase: phase + progress,
            ...projectCourt(160 + Math.cos(direction) * traveled, 50 + Math.sin(direction) * traveled, sport),
          };
          player.distance += progress * SNOWBALL_RUN_CYCLE_DISTANCE;
          sampleAthleteMotion(motion, at, sport, 27, false, false, player);
          expect(boot(motion, side, at).distanceTo(contact), `${sport} sector ${sector} ${side}`).toBeLessThan(.001);
        }
      }
    }
  });

  it("blends through direction and distance wraps without resetting the gait", () => {
    const sport = "snowball";
    const motion = createAthleteMotion();
    const player = playerFor(sport, Math.PI / 2, 0);
    function sample(angle: number, phase: number, tick: number) {
      player.vx = Math.cos(angle) * 50 * 256;
      player.vy = Math.sin(angle) * 50 * 256;
      player.distance = phase * SNOWBALL_RUN_CYCLE_DISTANCE;
      sampleAthleteMotion(motion, actor, sport, tick, false, false, player);
      return [boot(motion, "left"), boot(motion, "right")];
    }

    for (let sector = 0; sector < 8; sector++) {
      const angle = sector * Math.PI / 4;
      const before = sample(angle - .001, .71, 10);
      const after = sample(angle + .001, .71, 10);
      for (let side = 0; side < 2; side++) expect(before[side]!.distanceTo(after[side]!)).toBeLessThan(.08);
    }
    const diagonal = Math.PI / 4;
    const before = sample(diagonal, .9999, 93);
    const after = sample(diagonal, 1.0001, 94);
    for (let side = 0; side < 2; side++) expect(before[side]!.distanceTo(after[side]!)).toBeLessThan(.04);
    const initial = sample(diagonal, .31, 12);
    sample(-Math.PI / 4, 11.91, 360);
    expect(sample(diagonal, .31, 12)).toEqual(initial);
  });

  it("shares the distance gait across run, carry and charge and attenuates reduced motion", () => {
    const sport = "snowball-teams";
    const player = playerFor(sport, -Math.PI / 4, .63);
    const run = createAthleteMotion();
    sampleAthleteMotion(run, actor, sport, 12, false, false, player);
    for (const clip of ["carry-run", "throw-coil", "throw-windup"]) {
      const moving = createAthleteMotion();
      const stationary = createAthleteMotion();
      const reduced = createAthleteMotion();
      const at = { ...actor, clip, phase: 0 };
      sampleAthleteMotion(moving, at, sport, 12, false, true, player);
      sampleAthleteMotion(stationary, at, sport, 12, false, true, { ...player, vx: 0, vy: 0 });
      sampleAthleteMotion(reduced, at, sport, 12, true, true, player);
      expect(moving.leftFoot).toEqual(run.leftFoot);
      expect(moving.rightFoot).toEqual(run.rightFoot);
      expect(moving.hip).toBe(stationary.hip);
      expect(moving.pitch).toBe(stationary.pitch);
      expect(moving.twist).toBe(stationary.twist);
      expect(moving.right).toEqual(stationary.right);
      expect(stationary.stepYaw).toBe(0);
      expect(stationary.leftFoot.y).toBeCloseTo(2.3);
      expect(stationary.rightFoot.y).toBeCloseTo(2.3);
      expect(reduced.leftFoot.x).toBe(moving.leftFoot.x);
      expect(reduced.leftFoot.z).toBe(moving.leftFoot.z);
      expect(reduced.leftFoot.y).toBeLessThan(moving.leftFoot.y);
      expect(reduced.rightFoot.y).toBe(2.3);
    }
  });
});
