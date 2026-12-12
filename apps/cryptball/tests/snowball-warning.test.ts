import { describe, expect, it } from "vitest";
import { incomingSnowball, snowballDuelBearing } from "../src/snowball-warning";
import type { SnowballShot } from "../sim/modes/snowball/types";
import { SNOWBALL_APEX_HEIGHT, SNOWBALL_DUCK_HEIGHT } from "../sim/modes/snowball/spec";

const FIXED = 256;
const player = { id: "player-0", x: 0, y: 64 * FIXED };
const camera = { x: 160, y: 0, width: 336, height: 400 };
const shot: SnowballShot = {
  ownerId: "player-1", sequence: 1, x: -165 * FIXED, y: player.y, z: 18 * FIXED,
  vx: Math.round(350 * FIXED / 60), vy: 0, spawnTick: 0, expiresTick: 60,
};

describe("Snowball offscreen warning", () => {
  it("warns of a fast public throw with time to react", () => {
    const warning = incomingSnowball([shot], player, 0, camera);
    expect(warning?.x).toBe(camera.x + 12);
    expect(warning?.time).toBeGreaterThanOrEqual(18);
    expect(warning?.time).toBeLessThanOrEqual(30);
  });

  it("warns only when contact is predicted on or after protection expires", () => {
    const { time } = incomingSnowball([shot], player, 0, camera)!;
    const contactTick = Math.ceil(time);
    expect(incomingSnowball([shot], player, 0, camera, [], {
      ducking: false, invulnerableUntil: contactTick + 1,
    })).toBeUndefined();
    expect(incomingSnowball([shot], player, 0, camera, [], {
      ducking: true, invulnerableUntil: contactTick,
    })).toBeDefined();
  });

  it("suppresses a high-shot warning only when crouched behind aligned low cover", () => {
    const lane = 39 * FIXED;
    const incoming = { ...shot, x: -198 * FIXED, y: lane };
    const behindMound = { ...player, x: -76 * FIXED, y: lane };
    expect(incomingSnowball([incoming], behindMound, 0, camera)).toBeDefined();
    expect(incomingSnowball([incoming], behindMound, 0, camera, [], {
      ducking: true, invulnerableUntil: 0,
    })).toBeUndefined();
  });

  it("uses the visible hop counters and current held Duck for open-lane height forecasts", () => {
    const nearby = { ...player, x: -151 * FIXED };
    const low = { ...shot, z: SNOWBALL_DUCK_HEIGHT, expiresTick: 30 };
    expect(incomingSnowball([low], nearby, 0, camera)).toBeDefined();
    expect(incomingSnowball([low], { ...nearby, snowMove: "hop", slideTicks: 12 }, 0, camera)).toBeUndefined();
    const apex = { ...shot, z: SNOWBALL_APEX_HEIGHT };
    expect(incomingSnowball([apex], nearby, 0, camera, [], { ducking: true, invulnerableUntil: 0 })).toBeUndefined();
    expect(incomingSnowball([apex], nearby, 0, camera, [], { ducking: false, invulnerableUntil: 0 })).toBeDefined();
  });

  it("slides a warning along the edge when the HUD covers its original position", () => {
    const initial = incomingSnowball([shot], player, 0, camera)!;
    const panel = { x: camera.x, y: initial.y - 20, width: 35, height: 40 };
    const moved = incomingSnowball([shot], player, 0, camera, [panel])!;
    expect(moved.x).toBe(initial.x);
    expect(Math.abs(moved.y - initial.y)).toBeCloseTo(30);
    expect(moved.time).toBe(initial.time);
  });

  it("omits visible, receding, expired, self-owned and intercepted throws", () => {
    expect(incomingSnowball([shot], player, 0, { ...camera, x: 0, width: 640 })).toBeUndefined();
    expect(incomingSnowball([
      { ...shot, vx: -shot.vx },
      { ...shot, expiresTick: 10 },
      { ...shot, ownerId: player.id },
    ], player, 0, camera)).toBeUndefined();
    const blockedLane = -24 * FIXED;
    expect(incomingSnowball([{ ...shot, y: blockedLane }], { ...player, y: blockedLane }, 0, camera)).toBeUndefined();
  });
});

describe("Snowball final duel bearing", () => {
  const view = { x: 90, y: 40, width: 400, height: 300 };
  const safe = { x: 115, y: 57, width: 350, height: 256 };
  const from = { x: 290, y: 185 };
  const left = { x: 30, y: 165, width: 36, height: 40 };
  const right = { ...left, x: 510 };

  it("points toward either flank from within the safe area", () => {
    expect(snowballDuelBearing(left, from, view, safe, [])).toEqual({ x: 127, y: 185, angle: Math.PI });
    expect(snowballDuelBearing(right, from, view, safe, [])).toEqual({ x: 453, y: 185, angle: 0 });
  });

  it("skips even a partial visible body, including one behind a control inside the canvas", () => {
    const clipped = { ...left, x: view.x - 1 };
    expect(snowballDuelBearing(clipped, from, view, safe, [clipped])).toBeUndefined();
  });

  it("clears masked controls and disappears when no edge has room", () => {
    const control = { x: 115, y: 160, width: 40, height: 60 };
    expect(snowballDuelBearing(left, from, view, safe, [control])).toMatchObject({ x: 127, y: 150 });
    expect(snowballDuelBearing(left, from, view, safe, [view])).toBeUndefined();
    expect(snowballDuelBearing(left, from, view, { ...safe, width: 20 }, [])).toBeUndefined();
  });
});
