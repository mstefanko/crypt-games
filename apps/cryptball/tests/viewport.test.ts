import { describe, expect, it } from "vitest";
import { cryptballViewport, followCryptballOrigin } from "../src/viewport";
import { projectCourt, unprojectCourt } from "../src/projection";
import { createSnowballCameraResolver, projectSnowballCourt, snowballBases } from "../src/snowball-camera";
import { createCryptballSession, SPORT_IDS } from "../src/session";
import type { CommandFrame } from "../src/contract";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { SNOW_BODY_RADIUS, SNOW_CLEARING, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";
import { FIXED } from "../sim/rules";

describe("match viewport", () => {
  it("shows every sport's full tactical frame in overview", () => {
    const sizes = [[390, 844], [844, 390], [1024, 768], [1920, 1080], [3440, 1440], [3840, 2160]];
    for (const [width, height] of sizes) {
      for (const sport of SPORT_IDS) {
        const layout = cryptballViewport(width, height, sport, false);
        expect(layout.mode).toBe("overview");
        expect(layout.css).toEqual({ width, height });
        expect(layout.overview.x).toBeLessThanOrEqual(layout.arena.x + 1e-8);
        expect(layout.overview.y).toBeLessThanOrEqual(layout.arena.y + 1e-8);
        expect(layout.overview.x + layout.size.width).toBeGreaterThanOrEqual(layout.arena.width - 1e-8);
        expect(layout.overview.y + layout.size.height).toBeGreaterThanOrEqual(layout.arena.y + layout.arena.height - 1e-8);
      }
    }
  });

  it("uses the readable follow scale only when the tactical frame would be smaller", () => {
    const portrait = cryptballViewport(390, 844, "snowball", true);
    expect(portrait.scale).toBe(1.16);
    expect(portrait.mode).toBe("follow");
    expect(cryptballViewport(844, 390, "snowball", true).mode).toBe("overview");
    expect(cryptballViewport(3840, 2160, "snowball", true).mode).toBe("overview");
    expect(cryptballViewport(844, 390, "snowball", true, { left: 47, right: 47, top: 0, bottom: 21 }).mode).toBe("overview");
    const nearFit = cryptballViewport(752, 390, "snowball", true, { left: 10, right: 1, top: 4, bottom: 0 });
    expect(nearFit.mode).toBe("overview");
    expect(nearFit.limits.x.min).toBe(nearFit.limits.x.max);
    expect(nearFit.limits.y.min).toBe(nearFit.limits.y.max);
  });

  it("allows 4v4 follow only on request in portrait", () => {
    expect(cryptballViewport(390, 844, "snowball-teams", true).mode).toBe("follow");
    expect(cryptballViewport(390, 844, "snowball-teams", false).mode).toBe("overview");
    expect(cryptballViewport(640, 320, "snowball-teams", true).mode).toBe("overview");
  });

  it("follows a living Timber Pass target at close range in both rulesets and orientations", () => {
    const map = getSnowballMap("timber-pass");
    const basis = snowballBases.Standard;
    for (const sport of ["snowball", "snowball-teams"] as const) {
      for (const [width, height] of [[1280, 800], [320, 568], [844, 390]]) {
        const layout = cryptballViewport(width, height, sport, true, undefined, basis, 1, true, map);
        const left = projectCourt(-230, 0, sport, map), right = projectCourt(230, 0, sport, map);
        expect(layout.mode).toBe("follow");
        expect((right.x - left.x) * layout.scale).toBeCloseTo(width);
        const center = projectCourt(0, 0, sport, map);
        const origin = followCryptballOrigin(layout, center);
        expect(followCryptballOrigin(layout, { x: center.x + 2, y: center.y - 2 }, origin)).toEqual(origin);
        expect(followCryptballOrigin(layout, right, origin).x).toBeGreaterThan(origin.x);
      }
    }
    const narrow = cryptballViewport(320, 568, "snowball", true, undefined, basis, 1.5, true, map);
    const left = projectCourt(-180, 0, "snowball", map), right = projectCourt(180, 0, "snowball", map);
    expect((right.x - left.x) * narrow.scale).toBeCloseTo(320);
  });

  it("round-trips rotated Timber Pass aim and frames the whole map without a target", () => {
    const map = getSnowballMap("timber-pass");
    const { basis, zoom } = createSnowballCameraResolver()({ tilt: 38, rotation: -31, zoom: 150 });
    const sport = "snowball-teams";
    const insets = { left: 13, top: 11, right: 8, bottom: 19 };
    const follow = cryptballViewport(320, 568, sport, true, insets, basis, zoom, true, map);
    const point = { x: -365, y: 192 };
    const projected = projectSnowballCourt(basis, point.x, point.y, sport, 0, map);
    const origin = followCryptballOrigin(follow, projected);
    const screen = { x: (projected.x - origin.x) * follow.scale, y: (projected.y - origin.y) * follow.scale };
    expect(screen.x).toBeGreaterThan(insets.left);
    expect(screen.x).toBeLessThan(320 - insets.right);
    expect(screen.y).toBeGreaterThan(insets.top);
    expect(screen.y).toBeLessThan(568 - insets.bottom);
    const ground = basis.ground(screen.x / follow.scale + origin.x, screen.y / follow.scale + origin.y);
    const world = unprojectCourt(ground.x, ground.y, sport, map);
    expect(world.x).toBeCloseTo(point.x, 10);
    expect(world.y).toBeCloseTo(point.y, 10);

    for (const [width, height] of [[320, 568], [1280, 800]]) {
      const overview = cryptballViewport(width, height, sport, false, insets, basis, zoom, false, map);
      const normal = cryptballViewport(width, height, sport, false, insets, basis, 1, false, map);
      expect(overview).toMatchObject({ mode: "overview", scale: normal.scale, overview: normal.overview });
      expect(cryptballViewport(width, height, sport, false, insets, basis, 0.75, false, map).scale).toBe(normal.scale);
      for (const { x, y } of map.boundary) {
        const p = projectSnowballCourt(basis, x / FIXED, y / FIXED, sport, 0, map);
        expect((p.x - overview.overview.x) * overview.scale).toBeGreaterThan(insets.left);
        expect((p.x - overview.overview.x) * overview.scale).toBeLessThan(width - insets.right);
        expect((p.y - overview.overview.y) * overview.scale).toBeGreaterThan(insets.top);
        expect((p.y - overview.overview.y) * overview.scale).toBeLessThan(height - insets.bottom);
      }
    }
  });

  it("keeps the clearing in the overview and lets portrait follow reach either flank", () => {
    for (const sport of ["snowball", "snowball-teams"] as const)
      for (const enabled of [false, true])
        for (const [width, height] of [[1280, 800], [390, 844], [844, 390]]) {
          const layout = cryptballViewport(width, height, sport, enabled);
          const follow = enabled && width < height;
          expect(layout.mode).toBe(follow ? "follow" : "overview");
          for (const vertex of SNOW_CLEARING) {
            const foot = projectCourt(vertex.x, vertex.y, sport);
            const origin = follow ? followCryptballOrigin(layout, foot) : layout.overview;
            const x = (foot.x - origin.x) * layout.scale;
            const y = (foot.y - origin.y) * layout.scale;
            expect(x).toBeGreaterThan(30 * layout.scale);
            expect(x).toBeLessThan(width - 30 * layout.scale);
            expect(y - 48 * layout.scale).toBeGreaterThan(50);
            expect(y).toBeLessThan(height - 30 * layout.scale);
          }
          if (width === 844) {
            const foot = projectCourt(0, SNOW_HALF_WIDTH - SNOW_BODY_RADIUS / FIXED, sport);
            const pipsBottom = (foot.y + 11 - layout.overview.y) * layout.scale;
            // Persistent touch buttons are 44 px high and 8 px above the bottom.
            expect(pipsBottom).toBeLessThan(height - 44 - 8);
          }
        }
  });

  it("follows only outside the dead zone and clamps axes independently", () => {
    const layout = cryptballViewport(390, 844, "snowball", true);
    const first = followCryptballOrigin(layout, { x: 320, y: 212 });
    expect(followCryptballOrigin(layout, { x: 325, y: 220 }, first)).toEqual(first);
    const right = followCryptballOrigin(layout, { x: 640, y: 300 }, first);
    expect(right.x).toBe(layout.limits.x.max);
    const left = followCryptballOrigin(layout, { x: 0, y: 132 }, right);
    expect(left.x).toBe(layout.limits.x.min);
    expect(left.y).toBe(right.y);
    expect(left.y).toBe(layout.overview.y);
  });

  it("advances by single backing pixels on a steady pan, including the clamps", () => {
    const layout = cryptballViewport(390, 844, "snowball", true);
    let camera = followCryptballOrigin(layout, { x: 0, y: 200 });
    for (let x = 0; x < 640; x += 0.9) {
      const next = followCryptballOrigin(layout, { x, y: 200 }, camera);
      expect(next.x - camera.x).toBeLessThanOrEqual(1);
      expect(Number.isInteger(next.x * layout.backingScale)).toBe(true);
      camera = next;
    }
  });

  it("leaves the far athlete and their celebration below the landscape score", () => {
    for (const [width, height] of [[844, 390], [1920, 1080], [3440, 1440]]) {
      for (const sport of ["cryptball", "cryptkick", "cryptcheck"] as const) {
        const layout = cryptballViewport(width, height, sport, false);
        const top = (132 - 52 - 7 - layout.overview.y) * layout.scale;
        expect(top).toBeGreaterThan(50);
      }
    }
  });

  it("honors asymmetric safe areas, round trips art points, and tolerates transient zero sizes", () => {
    const layout = cryptballViewport(844, 390, "snowball", false, { left: 55, top: 10, right: 14, bottom: 22 });
    expect((layout.arena.x - layout.overview.x) * layout.scale).toBeGreaterThanOrEqual(55);
    expect((layout.arena.y - layout.overview.y) * layout.scale).toBeGreaterThanOrEqual(10 - layout.scale / (2 * layout.backingScale));
    const source = { x: 74, y: -23 };
    const art = projectCourt(source.x, source.y, "snowball");
    const screen = { x: (art.x - layout.overview.x) * layout.scale, y: (art.y - layout.overview.y) * layout.scale };
    const world = unprojectCourt(screen.x / layout.scale + layout.overview.x, screen.y / layout.scale + layout.overview.y, "snowball");
    expect(world.x).toBeCloseTo(source.x);
    expect(world.y).toBeCloseTo(source.y);
    const zero = cryptballViewport(0, 0, "snowball", false);
    expect(zero.scale).toBeGreaterThan(0);
    expect(Number.isFinite(zero.overview.y)).toBe(true);
  });


  it("replays the same Snowball movement and throw commands with either displayed camera", () => {
    const commands: CommandFrame[] = Array.from({ length: 400 }, (_, tick) => ({
      moveX: tick >= 185 && tick < 290 ? 1 : tick >= 340 ? -1 : 0,
      aim: 0,
      strikePressed: tick === 300,
      strikeHeld: tick >= 300 && tick < 329,
      strikeReleased: tick === 329,
    }));
    function replay(width: number, height: number) {
      const session = createCryptballSession({ sportId: "snowball", seed: 37 });
      const layout = cryptballViewport(width, height, "snowball", true);
      let origin = layout.overview;
      const origins = new Set<number>();
      for (const command of commands) {
        session.step(command);
        const state = session.observe();
        const player = state.players.find(p => p.id === state.controlledId)!;
        if (layout.mode === "follow") {
          const foot = projectCourt(player.x / 256, player.y / 256, "snowball");
          origin = followCryptballOrigin(layout, foot, origins.size ? origin : undefined);
        }
        origins.add(origin.x);
      }
      return { checkpoint: session.capture(), origins };
    }
    const portrait = replay(390, 844), desktop = replay(1920, 1080);
    expect(portrait.origins.size).toBeGreaterThan(1);
    expect(desktop.origins.size).toBe(1);
    expect(portrait.checkpoint).toEqual(desktop.checkpoint);
  });
});
