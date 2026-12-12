import { SNOW_CLEARING, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";
import { describe, expect, it } from "vitest";
import { COURT } from "../sim/spec";
import { projectCourt, unprojectCourt, screenVectorToWorld } from "../src/projection";
describe("registered frontal court camera", () => {
  it("registers all painted floor corners and the center", () => {
    for (const [u, v, x, y] of [
      [-COURT.halfLength, -COURT.halfWidth, 122, 132],
      [COURT.halfLength, -COURT.halfWidth, 518, 132],
      [-COURT.halfLength, COURT.halfWidth, 45, 305],
      [COURT.halfLength, COURT.halfWidth, 596, 305],
      [0, 0, 320.25, 218.5],
    ]) expect(projectCourt(u, v)).toEqual({ x, y });
  });
  it("inverts corner, post, midfield and outside-floor mouse positions", () => {
    for (const u of [-COURT.halfLength - 8, -COURT.halfLength, 0, COURT.halfLength, COURT.halfLength + 8])
      for (const v of [-COURT.halfWidth, -COURT.goalHalfMouth, 0, COURT.goalHalfMouth, COURT.halfWidth]) {
        const point = projectCourt(u, v), world = unprojectCourt(point.x, point.y);
        expect(world.x).toBeCloseTo(u, 9);
        expect(world.y).toBeCloseTo(v, 9);
      }
  });
  it("keeps horizontal attack and vertical court depth on screen axes", () => {
    expect(screenVectorToWorld(1, 0)).toEqual({ x: 1, y: 0 });
    const south = screenVectorToWorld(0, 1);
    expect(Math.abs(south.x)).toBeLessThan(0.01);
    expect(south.y).toBeGreaterThan(0.99);
  });
});

it.each(["snowball", "snowball-teams"] as const)("projects the wider %s clearing and inverts the pointer", sport => {
  expect([SNOW_HALF_LENGTH, SNOW_HALF_WIDTH]).toEqual([252, 94]);
  for (const [x, y, screenX, screenY] of [
    [-252, -94, 112, 126], [252, -94, 528, 126],
    [-252, 94, 31, 316], [252, 94, 609, 316],
  ]) {
    const p = projectCourt(x, y, sport);
    expect(p).toEqual({ x: screenX, y: screenY });
    expect(unprojectCourt(p.x, p.y, sport)).toEqual({ x, y });
  }
  for (const { x, y } of [...SNOW_CLEARING, { x: 205, y: 62 }, { x: -104, y: -34 }, { x: 0, y: 0 }, { x: 269, y: 110 }]) {
    const p = projectCourt(x, y, sport);
    const world = unprojectCourt(p.x, p.y, sport);
    expect(world.x).toBeCloseTo(x, 9);
    expect(world.y).toBeCloseTo(y, 9);
  }
  const o = projectCourt(0, 0, sport), p = projectCourt(24, 24, sport);
  const heading = screenVectorToWorld(p.x - o.x, p.y - o.y, sport);
  expect(heading.x).toBeCloseTo(Math.SQRT1_2, 9);
  expect(heading.y).toBeCloseTo(Math.SQRT1_2, 9);
});
