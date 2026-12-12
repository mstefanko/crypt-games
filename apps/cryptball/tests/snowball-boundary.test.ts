import { describe, expect, it } from "vitest";
import { clampSnowballPoint, snowballBoundaryTime, snowballContains } from "../sim/modes/snowball/boundary";
import { routeSnowball } from "../sim/modes/snowball/geometry";
import { SNOW_BLOCKERS, SNOW_BODY_RADIUS, SNOW_CLEARING, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;
const bodyLimit = 78873;

it("keeps the corner routes clear of cover expanded by the body radius", () => {
  for (const { id, rect } of SNOW_BLOCKERS) {
    const x = Math.max(Math.abs(rect.x), Math.abs(rect.x + rect.width)) + SNOW_BODY_RADIUS;
    const y = Math.max(Math.abs(rect.y), Math.abs(rect.y + rect.height)) + SNOW_BODY_RADIUS;
    expect(x + y, id).toBeLessThan(bodyLimit);
  }
});

it("publishes the eight world vertices in perimeter order", () => {
  expect(SNOW_CLEARING.map(({ x, y }) => [x, y])).toEqual([
    [-224, -94], [224, -94], [252, -66], [252, 66],
    [224, 94], [-224, 94], [-252, 66], [-252, -66],
  ]);
  expect(SNOW_CLEARING.every(({ x, y }) => snowballContains({ x: x * F, y: y * F }))).toBe(true);
});

describe.each([
  { inset: 0, diagonal: 81408 },
  { inset: SNOW_SHOT_RADIUS, diagonal: 80321 },
  { inset: SNOW_BODY_RADIUS, diagonal: 78873 },
])("clearing inset $inset", ({ inset, diagonal }) => {
  it.each(corners)("sweeps and projects the %i,%i cut", (sx, sy) => {
    const x = 235 * F, y = diagonal - x;
    const exact = { x: sx * x, y: sy * y };
    const outside = { x: sx * (x + 1), y: sy * y };
    expect(snowballContains(exact, inset)).toBe(true);
    expect(snowballContains(exact, inset, true)).toBe(false);
    expect(snowballContains(outside, inset)).toBe(false);
    expect(clampSnowballPoint(outside, inset)).toEqual(exact);
    expect(clampSnowballPoint({ x: sx * 100000, y: sy * 100000 }, inset))
      .toEqual({ x: sx * (diagonal - (94 * F - inset)), y: sy * (94 * F - inset) });
    expect(snowballBoundaryTime({ x: sx * (x - 3), y: sy * (y - 2) }, { x: sx * 4, y: sy * 4 }, inset))
      .toBe(40960);
    expect(snowballBoundaryTime(exact, { x: sx, y: -sy }, inset)).toBe(Infinity);
    expect(snowballBoundaryTime(exact, { x: sx, y: 0 }, inset)).toBe(0);
    expect(snowballBoundaryTime(exact, { x: -sx, y: 0 }, inset)).toBe(Infinity);
  });

  it.each([-1, 1])("sweeps straight banks and resolves an exact vertex tie with sign %i", sign => {
    const x = sign * (252 * F - inset), y = sign * (94 * F - inset);
    expect(snowballBoundaryTime({ x: x - sign, y: 0 }, { x: 2 * sign, y: 0 }, inset)).toBe(32768);
    expect(snowballBoundaryTime({ x: 0, y: y - sign }, { x: 0, y: 2 * sign }, inset)).toBe(32768);
    const vertexY = sign * diagonal - x;
    expect(snowballBoundaryTime({ x: x - sign, y: vertexY }, { x: sign, y: 0 }, inset)).toBe(65536);
  });
});

describe.each(["snowball", "snowball-teams"] as const)("%s clearing movement", sportId => {
  it.each(corners)("slides continuously along the %i,%i cut on an outward input", (sx, sy) => {
    const sim = createCryptballSession({ sportId, mode: "practice" });
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    const saved = sim.capture();
    const p = saved.state.players[0];
    Object.assign(p, { x: sx * (bodyLimit - 76 * F), y: sy * 76 * F });
    sim.restore(saved);
    let absX = Math.abs(p.x), absY = Math.abs(p.y);
    for (let i = 0; i < 4; i++) {
      sim.stepParticipants({ [p.id]: { moveX: sx } });
      const current = sim.capture();
      const player = current.state.players[0];
      expect(Math.abs(player.x) + Math.abs(player.y)).toBe(bodyLimit);
      expect(Math.abs(player.x)).toBeGreaterThan(absX);
      expect(Math.abs(player.y)).toBeLessThan(absY);
      absX = Math.abs(player.x);
      absY = Math.abs(player.y);
      sim.restore(current);
    }
    const good = sim.capture();
    const invalid = structuredClone(good);
    invalid.state.players[0].x += sx;
    expect(() => sim.restore(invalid)).toThrow(/Invalid Snowball/);
    expect(sim.capture()).toEqual(good);
  });
});

it("projects bot route goals inside the body clearing", () => {
  const start = { x: 225 * F, y: 70 * F };
  const goal = { x: 245 * F, y: 87 * F };
  const route = routeSnowball(start, goal);
  expect(route).toEqual(clampSnowballPoint(goal, SNOW_BODY_RADIUS));
  expect(route.x + route.y).toBe(bodyLimit);
});
