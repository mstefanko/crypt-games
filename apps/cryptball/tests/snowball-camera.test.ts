import { describe, expect, it } from "vitest";
import { SNOW_CLEARING } from "../sim/modes/snowball/spec";
import { projectCourt, screenVectorToWorld, unprojectCourt } from "../src/projection";
import {
  nextSnowballCamera, projectSnowballCourt, SNOWBALL_CAMERAS, snowballBases,
  snowballCameraPreference, snowballScreenDirection,
} from "../src/snowball-camera";
import { cryptballViewport, followCryptballOrigin } from "../src/viewport";

describe("Snowball cameras", () => {
  it("defaults old and invalid preferences and cycles through every preset", () => {
    for (const value of [undefined, null, [], "unknown", "standard", 3])
      expect(snowballCameraPreference(value)).toBe("Standard");
    for (const [i, preset] of SNOWBALL_CAMERAS.entries()) {
      expect(snowballCameraPreference(preset)).toBe(preset);
      expect(nextSnowballCamera(preset)).toBe(SNOWBALL_CAMERAS[(i + 1) % 4]);
      expect(Object.isFrozen(snowballBases[preset])).toBe(true);
      expect(Object.isFrozen(snowballBases[preset].up)).toBe(true);
    }
  });

  it("pins Standard court art, inverse, direction and viewport", () => {
    const basis = snowballBases.Standard;
    const point = projectSnowballCourt(basis, 0, 0, "snowball");
    expect(point).toEqual({ x: 320, y: 221 });
    expect(basis.ground(point.x, point.y)).toEqual(point);
    expect(unprojectCourt(point.x, point.y, "snowball")).toEqual({ x: 0, y: 0 });
    expect(snowballScreenDirection(basis, 1, 1, "snowball", { x: 30000, y: -25000 }))
      .toEqual(screenVectorToWorld(1, 1, "snowball"));
    const layout = cryptballViewport(1280, 800, "snowball", true, undefined, basis);
    expect(layout).toMatchObject({
      mode: "overview", scale: 2, arena: { x: 0, y: 25, width: 640, height: 343 },
      overview: { x: 0, y: 11 },
    });
  });

  for (const preset of SNOWBALL_CAMERAS) {
    it(`${preset} round-trips the clearing and accounts for world lift`, () => {
      const basis = snowballBases[preset];
      for (const { x, y } of [...SNOW_CLEARING, { x: 0, y: 0 }]) {
        const art = projectCourt(x, y, "snowball-teams");
        const screen = basis.project(art.x, art.y);
        const elevated = basis.project(art.x, art.y, 28);
        expect(elevated.x).toBeCloseTo(screen.x, 10);
        expect(elevated.y).toBeCloseTo(screen.y - 28 * basis.liftScale, 10);
        const ground = basis.ground(screen.x, screen.y);
        const world = unprojectCourt(ground.x, ground.y, "snowball-teams");
        expect(world.x).toBeCloseTo(x, 10);
        expect(world.y).toBeCloseTo(y, 10);
      }
    });

    it(`${preset} contains the clearing in overview and clamps portrait follow`, () => {
      const basis = snowballBases[preset];
      const safe = { left: 14, right: 8, top: 20, bottom: 35 };
      for (const sport of ["snowball", "snowball-teams"] as const) {
        for (const [width, height] of [[390, 844], [844, 390]]) {
          const layout = cryptballViewport(width, height, sport, false, safe, basis);
          expect(layout.mode).toBe("overview");
          for (const { x, y } of SNOW_CLEARING) {
            const p = projectSnowballCourt(basis, x, y, sport);
            expect((p.x - layout.overview.x) * layout.scale).toBeGreaterThan(safe.left);
            expect((p.x - layout.overview.x) * layout.scale).toBeLessThan(width - safe.right);
            expect((p.y - layout.overview.y) * layout.scale).toBeGreaterThan(safe.top);
            expect((p.y - layout.overview.y) * layout.scale).toBeLessThan(height - safe.bottom);
          }
        }
        const follow = cryptballViewport(390, 844, sport, true, safe, basis);
        expect(follow.mode).toBe("follow");
        for (const target of [{ x: -1e6, y: -1e6 }, { x: 1e6, y: 1e6 }]) {
          const origin = followCryptballOrigin(follow, target);
          expect(origin.x).toBeGreaterThanOrEqual(follow.limits.x.min);
          expect(origin.x).toBeLessThanOrEqual(follow.limits.x.max);
          expect(origin.y).toBeGreaterThanOrEqual(follow.limits.y.min);
          expect(origin.y).toBeLessThanOrEqual(follow.limits.y.max);
        }
      }
    });
  }

  it("maps both screen axes locally for yaw and preserves a neutral stick", () => {
    const basis = snowballBases.Isometric;
    for (const player of [{ x: -140 * 256, y: -62 * 256 }, { x: 187 * 256, y: 72 * 256 }]) {
      const origin = projectSnowballCourt(basis, player.x / 256, player.y / 256, "snowball");
      for (const [x, y] of [[1, 0], [0, 1], [-.25, -.75]]) {
        const d = snowballScreenDirection(basis, x, y, "snowball", player);
        expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 10);
        const point = projectSnowballCourt(basis, player.x / 256 + d.x, player.y / 256 + d.y, "snowball");
        expect((point.x - origin.x) * y - (point.y - origin.y) * x).toBeCloseTo(0, 2);
        expect((point.x - origin.x) * x + (point.y - origin.y) * y).toBeGreaterThan(0);
      }
      expect(snowballScreenDirection(basis, 0, 0, "snowball", player)).toEqual({ x: 0, y: 0 });
    }
  });
});
