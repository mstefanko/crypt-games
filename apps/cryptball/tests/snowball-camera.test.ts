import { getSnowballMap } from "../sim/modes/snowball/maps";
import { describe, expect, it } from "vitest";
import { SNOW_CLEARING } from "../sim/modes/snowball/spec";
import { projectCourt, screenVectorToWorld, unprojectCourt } from "../src/projection";
import {
  createSnowballCameraResolver, customSnowballCameraPreference, nextSnowballCamera,
  projectSnowballCourt, snowballPointerGround, SNOWBALL_CAMERAS, snowballBases, snowballCameraPreference,
  snowballFrame, snowballPresetValues, snowballScreenDirection, snowballVistaRear,
} from "../src/snowball-camera";
import { cryptballViewport, followCryptballOrigin } from "../src/viewport";

describe("Snowball cameras", () => {
  it("aims at the same point on the slope and crest in every preset", () => {
    const map = getSnowballMap("timber-pass");
    for (const basis of Object.values(snowballBases)) {
      for (const [x, y] of [[-270, -225], [235, -155], [0, -185], [40, 90]] as const) {
        const screen = projectSnowballCourt(basis, x, y, "snowball", 0, map);
        const art = snowballPointerGround(basis, screen.x, screen.y, "snowball", map);
        const world = unprojectCourt(art.x, art.y, "snowball", map);
        expect(world.x).toBeCloseTo(x, 2);
        expect(world.y).toBeCloseTo(y, 2);
      }
    }
  });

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

  it("admits Custom only with a valid record and cycles back to Standard", () => {
    const valid = { tilt: 30, rotation: -45, zoom: 150, source: "Standard" };
    for (const value of [null, [], {}, { ...valid, source: "Custom" }, { ...valid, tilt: 29 },
      { ...valid, tilt: 71 }, { ...valid, rotation: -46 }, { ...valid, rotation: 46 },
      { ...valid, rotation: .5 }, { ...valid, zoom: 74 }, { ...valid, zoom: 151 },
      { ...valid, zoom: "100" }, { ...valid, zoom: NaN }, { ...valid, zoom: Infinity }]) {
      const custom = customSnowballCameraPreference(value);
      expect(custom).toBeUndefined();
      expect(snowballCameraPreference("Custom", custom)).toBe("Standard");
      expect(nextSnowballCamera("Isometric", custom)).toBe("Standard");
    }
    const custom = customSnowballCameraPreference({ ...valid, unused: true });
    expect(custom).toEqual(valid);
    expect(customSnowballCameraPreference({ tilt: 70, rotation: 45, zoom: 75, source: "Isometric" }))
      .toBeDefined();
    expect(snowballCameraPreference("Custom", custom)).toBe("Custom");
    expect(snowballCameraPreference("Tactical", custom)).toBe("Tactical");
    expect(nextSnowballCamera("Isometric", custom)).toBe("Custom");
    expect(nextSnowballCamera("Custom", custom)).toBe("Standard");
  });

  it("shares preset bases and only rebuilds for changed angles", () => {
    const resolve = createSnowballCameraResolver();
    for (const preset of SNOWBALL_CAMERAS) {
      expect(resolve(snowballPresetValues[preset])).toEqual({ basis: snowballBases[preset], zoom: 1 });
      expect(resolve({ ...snowballPresetValues[preset], zoom: 75 }).basis).toBe(snowballBases[preset]);
    }
    const custom = { tilt: 64, rotation: -23, zoom: 100 };
    const { basis } = resolve(custom);
    expect(resolve({ ...custom, zoom: 150 })).toEqual({ basis, zoom: 1.5 });
    expect(resolve({ ...custom, zoom: 150 }).basis).toBe(basis);
    expect(resolve({ ...custom, tilt: 65 }).basis).not.toBe(basis);
  });

  it("keeps framing and the snow seam continuous across Standard's angles", () => {
    const resolve = createSnowballCameraResolver();
    const standard = snowballFrame(snowballBases.Standard);
    expect(standard).toEqual({ x: 0, y: 25, width: 640, height: 343 });
    for (const [tilt, rotation] of [[51, 0], [52, 0], [53, 0], [52, -1], [52, 1]]) {
      const { basis } = resolve({ tilt, rotation, zoom: 100 });
      expect(Math.abs(snowballVistaRear(basis) - 120)).toBeLessThan(2);
      const frame = snowballFrame(basis);
      for (const key of ["x", "y", "width", "height"] as const)
        expect(Math.abs(frame[key] - standard[key])).toBeLessThan(3);
    }
  });

  it("uses the magnified team viewport for a CSS pointer and ground round trip", () => {
    const resolve = createSnowballCameraResolver();
    const { basis, zoom } = resolve({ tilt: 30, rotation: -45, zoom: 150 });
    const sport = "snowball-teams";
    const insets = { left: 14, right: 8, top: 20, bottom: 35 };
    const base = cryptballViewport(1280, 800, sport, false, insets, basis);
    expect(cryptballViewport(1280, 800, sport, false, insets, basis, 1, true)).toEqual(base);
    const layout = cryptballViewport(1280, 800, sport, false, insets, basis, zoom, true);
    expect(layout.mode).toBe("follow");
    expect(layout.scale).toBeCloseTo(base.scale * 1.5);
    expect(cryptballViewport(1280, 800, sport, false, insets, basis, zoom, false)).toMatchObject({ mode: "overview", scale: base.scale });
    for (const point of [...SNOW_CLEARING, { x: 0, y: 0 }]) {
      const art = projectSnowballCourt(basis, point.x, point.y, sport);
      const origin = followCryptballOrigin(layout, art);
      const x = (art.x - origin.x) * layout.scale, y = (art.y - origin.y) * layout.scale;
      expect(x).toBeGreaterThan(insets.left);
      expect(y).toBeGreaterThan(insets.top);
      expect(x).toBeLessThan(1280 - insets.right);
      expect(y).toBeLessThan(800 - insets.bottom);
      const ground = basis.ground(x / layout.scale + origin.x, y / layout.scale + origin.y);
      const world = unprojectCourt(ground.x, ground.y, sport);
      expect(world.x).toBeCloseTo(point.x, 10);
      expect(world.y).toBeCloseTo(point.y, 10);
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
