import { expect, it } from "vitest";
import { snowballThreat, type SnowballFlight } from "../sim/modes/snowball/flight";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";

const map = getSnowballMap("c-lite");
const reach = SNOW_BODY_RADIUS + SNOW_SHOT_RADIUS;

function flight(x: number, y: number): SnowballFlight {
  return {
    x: x * F, y: y * F, z: SNOWBALL_STANDING_HEIGHT,
    vx: 240 * F, vy: 0, age: 1, duration: 60,
    carry: { rx: 0, ry: 0 }, boundaryInset: SNOW_SHOT_RADIUS,
  };
}

it("keeps a tangent on the partial last Teams substep after clear batches", () => {
  const shot = flight(85, 0);
  const target = { x: 117.5 * F, y: reach };
  expect(snowballThreat(shot, target, 8.125, undefined, false, map))
    .toEqual({ ticks: 8.125, shelter: false });
  expect(snowballThreat(shot, target, 8.125 - 1 / (4 * F), undefined, false, map)).toBeNull();
});

it("stops a Teams flight at distant cover and at a boundary tie", () => {
  const shot = { ...flight(-85, 0), z: SNOWBALL_DUCK_HEIGHT };
  expect(snowballThreat(shot, { x: 85 * F, y: 0 }, 50, undefined, false, map)).toBeNull();
  expect(snowballThreat({ ...shot, y: 95 * F }, { x: 85 * F, y: 95 * F }, 50, undefined, false, map))
    .toEqual({ ticks: 40, shelter: false });

  const edge = map.bounds.halfLength - SNOW_SHOT_RADIUS;
  const outward = flight(245, 0);
  expect(snowballThreat(outward, { x: edge + reach, y: 0 }, 16, undefined, false, map)).toBeNull();
  expect(snowballThreat(outward, { x: edge + reach - F, y: 0 }, 16, undefined, false, map))
    .toEqual({ ticks: 12.75, shelter: false });
});
