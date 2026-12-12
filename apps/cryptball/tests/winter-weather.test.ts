import { readFileSync } from "node:fs";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { AtlasLoader, Container, Sprite } from "@onepage/game-runtime/pixi";
import { Group, InstancedMesh, Matrix4, type MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import type { CourtActor, CourtFrame } from "../src/diorama/types";
import { addSteam, addTracks } from "../src/diorama/winter-motion";
import { addWeather } from "../src/diorama/winter-weather";
import { WinterArena, winterImpactDepth } from "../src/winter-arena";

function frame(sportId: "snowball" | "snowball-teams" = "snowball"): CourtFrame {
  return { state: createCryptballSession({ sportId, mode: "practice", seed: 164 }).observe(), tick: 10,
    weatherSeconds: 0, reduced: false, events: [], actors: [], balls: [] };
}

function runner(x: number, details: Partial<CourtActor> = {}): CourtActor {
  return { id: "runner", x, y: 242, clip: "run", phase: .4, lift: 0, alpha: 1,
    heading: 0, color: 0xbc3b56, flash: false, ...details };
}

function object(group: Group, name: string) {
  const mesh = group.getObjectByName(name);
  expect(mesh).toBeInstanceOf(InstancedMesh);
  return mesh as InstancedMesh;
}

function locations(mesh: InstancedMesh) {
  const matrix = new Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    const [x, lift, y] = matrix.elements.slice(12, 15) as [number, number, number];
    return { x, y: y / DEPTH_SCALE - lift / LIFT_SCALE, lift: lift / LIFT_SCALE };
  });
}

describe("Alpine weather", () => {
  it.each(["snowball", "snowball-teams"] as const)("seeds layered portrait snowfall and keeps the %s lane quiet", sportId => {
    const group = new Group();
    const draw = addWeather(group);
    const mesh = object(group, "alpine snowfall and drifting powder");
    const sample = frame(sportId);
    draw(sample);
    const defaultField = locations(mesh);
    const portrait = { x: 0, y: -360, width: 640, height: 1120 };
    draw(sample, portrait);
    expect(locations(mesh)).not.toEqual(defaultField);
    const points = locations(mesh);
    const flake = (p: (typeof points)[number]) => p.lift > 2;
    for (const [top, bottom] of [[-350, 0], [0, 360], [360, 740]]) {
      const band = points.filter(point => flake(point) && point.y > top! && point.y < bottom! && point.x > 0 && point.x < 640);
      expect(band.length).toBeGreaterThan(12);
      expect(new Set(band.map(point => Math.round(point.lift))).size).toBe(3);
    }
    const fade = mesh.geometry.getAttribute("moteFade");
    points.forEach((point, index) => {
      if (point.x > 110 && point.x < 530 && point.y > 145 && point.y < 282 && flake(point)) {
        expect(fade.getX(index)).toBeLessThan(.17);
      }
      if (!flake(point)) expect(point.y >= 326 || point.x < 78 || point.x > 559).toBe(true);
    });
    draw(sample, { ...portrait, x: 24, y: -341 });
    const panned = locations(mesh);
    points.forEach((point, index) => {
      if (point.x > 24 && point.x < 640 && point.y > -341 && point.y < 760) {
        expect(panned[index]).toEqual(point);
      }
    });
    draw({ ...sample, weatherSeconds: 3 }, portrait);
    expect(locations(mesh)).not.toEqual(points);
    draw(sample, portrait);
    expect(locations(mesh)).toEqual(points);
  });

  it("uses only ambient time for flakes and distorts the chimney plume as gusts change", () => {
    const group = new Group();
    const weather = addWeather(group);
    const steam = addSteam(group, [-60, -47, 85]);
    const flakes = object(group, "alpine snowfall and drifting powder");
    const plume = object(group, "chimney steam");
    const sample = { ...frame(), weatherSeconds: 2.125 };
    const draw = (sample: CourtFrame) => { weather(sample); steam(sample); };
    draw(sample);
    const positions = locations(flakes);
    const gust = locations(plume);
    draw({ ...sample, tick: 410 });
    expect(locations(flakes)).toEqual(positions);
    expect(locations(plume)).toEqual(gust);

    // The same plume age one full cycle later rises to the same height, while
    // its horizontal advection reflects the different wind over that age.
    draw({ ...sample, weatherSeconds: 6.375 });
    expect(locations(plume)[1]!.lift).toBeCloseTo(gust[1]!.lift);
    expect(Math.abs(locations(plume)[1]!.x - gust[1]!.x)).toBeGreaterThan(2);
    expect(locations(flakes)).not.toEqual(positions);

    draw({ ...sample, reduced: true });
    expect(flakes.count).toBe(0);
    expect(plume.visible).toBe(false);
    draw(sample);
    expect(locations(flakes)).toEqual(positions);
    expect(locations(plume)).toEqual(gust);
    expect(plume.visible).toBe(true);
  });

  it("marks foot plants, skids and grounded landings and ages powder only on gameplay ticks", () => {
    const group = new Group();
    const draw = addTracks(group);
    const tracks = object(group, "snowball boot prints and skids");
    const powder = object(group, "snowball footfall powder");
    const sample = frame();
    const step = (tick: number, actor: CourtActor, weatherSeconds = 3, reduced = false) =>
      draw({ ...sample, tick, actors: [actor], weatherSeconds, reduced });
    step(10, runner(280));
    step(11, runner(283, { phase: .6 }));
    expect(tracks.count).toBe(1);
    expect(powder.count).toBe(2);
    expect(locations(tracks)[0]!.x).toBeCloseTo(283);
    expect(locations(tracks)[0]!.lift).toBeLessThan(.1);
    const frozen = locations(powder);
    step(11, runner(300), 40);
    expect(locations(powder)).toEqual(frozen);
    step(12, runner(287, { clip: "dive-extend", lift: 6 }));
    expect(tracks.count).toBe(1);
    expect(powder.count).toBe(2);
    expect(locations(powder)).not.toEqual(frozen);
    step(13, runner(295, { clip: "dive-land" }));
    step(14, runner(301, { clip: "slide-glide" }));
    expect(tracks.count).toBe(3);
    expect(powder.count).toBe(10);

    step(14, runner(301), 40, true);
    expect(powder.count).toBe(0);
    expect(tracks.count).toBe(0);
    step(30, runner(410));
    expect(tracks.count).toBe(0);
    expect(powder.count).toBe(0);
    step(200, runner(410));
    expect(tracks.count).toBe(0);
  });

  it("clears contact effects on rewinds and new Teams rounds and bounds the added geometry", () => {
    const group = new Group();
    const drawWeather = addWeather(group);
    const drawTracks = addTracks(group);
    const sample = frame("snowball-teams");
    drawWeather(sample);
    const ambient = object(group, "alpine snowfall and drifting powder");
    const tracks = object(group, "snowball boot prints and skids");
    const powder = object(group, "snowball footfall powder");
    const positions = (x: number) => Array.from({ length: 8 }, (_, i) =>
      runner(x, { id: String(i), y: 152 + 16 * i, clip: "slide-glide" }));
    for (let tick = 10; tick < 66; tick++) drawTracks({ ...sample, tick, actors: positions(100 + (tick - 10) * 6) });
    expect(tracks.count).toBe(96);
    expect(powder.count).toBe(96);
    expect(group.children).toHaveLength(3);
    const addedBatches = [ambient, powder];
    expect(addedBatches.every(mesh => (mesh.material as MeshBasicMaterial).depthTest &&
      !(mesh.material as MeshBasicMaterial).depthWrite)).toBe(true);
    expect(addedBatches.reduce((sum, mesh) => sum + mesh.count * mesh.geometry.index!.count / 3, 0)).toBeLessThan(2000);

    drawTracks({ ...sample, tick: 40, actors: positions(260) });
    expect(tracks.count).toBe(0);
    expect(powder.count).toBe(0);
    drawTracks({ ...sample, tick: 41, actors: positions(266) });
    expect(tracks.count).toBe(8);
    sample.state.dodge!.drawnRounds++;
    drawTracks({ ...sample, tick: 42, actors: positions(272) });
    expect(tracks.count).toBe(0);
    expect(powder.count).toBe(0);
    sample.state.dodge!.subphase = "countdown";
    drawTracks({ ...sample, tick: 43, actors: positions(278) });
    expect(tracks.count).toBe(0);
  });

  it("hands Pixi weather and movement sprays back to Classic without interrupting impacts or the shared clock", () => {
    const loader = new AtlasLoader();
    loader.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
    const actors = new Container();
    const arena = new WinterArena(loader, actors);
    const fx = actors.children.filter(sprite => sprite instanceof Sprite);
    const sprays = fx.slice(0, 16);
    const impacts = fx.slice(16);
    const slide = (tick: number) => arena.step("one", { x: 222 + tick * 2, y: 235 }, tick, .6, false, true, true, undefined, true);
    slide(4);
    slide(5);
    arena.render(5, false, 0, true);
    expect(sprays.some(sprite => sprite.visible)).toBe(true);
    arena.setDiorama(true);
    expect(arena.weather.renderable).toBe(false);
    arena.impact(0, 0, 2, 8, undefined, "hit");
    for (let tick = 6; tick <= 10; tick++) slide(tick);
    arena.render(10, false, 50, true);
    expect(arena.weatherSeconds).toBeCloseTo(.05);
    expect(sprays.every(sprite => !sprite.visible)).toBe(true);
    expect(impacts[0]!.visible).toBe(true);
    expect(impacts[0]!.zIndex).toBe(winterImpactDepth(0, 0));
    arena.suspendWeather();
    arena.render(10, false, 350, false);
    arena.render(10, false, 350, true);
    expect(arena.weatherSeconds).toBeCloseTo(.05);
    arena.setDiorama(false);
    expect(arena.weather.renderable).toBe(true);
    expect(impacts[0]!.visible).toBe(true);
    slide(14);
    slide(15);
    arena.render(15, false, 50, true);
    expect(sprays.some(sprite => sprite.visible)).toBe(true);
    arena.setDiorama(true);
    arena.render(16, true, 50, true);
    expect(arena.weatherSeconds).toBeCloseTo(.1);
    expect(arena.weather.visible).toBe(false);
    expect(impacts[0]!.visible).toBe(true);
    arena.show(false);
    expect(arena.weatherSeconds).toBe(0);
    expect(impacts[0]!.visible).toBe(false);
  });
});
