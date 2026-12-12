import { Group, Mesh } from "three";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { describe, expect, it } from "vitest";
import { SNOW_CLEARING, SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";
import { ALPINE_LIGHT } from "../src/diorama/lighting";
import { buildCover } from "../src/diorama/winter-cover";
import { WinterMesh } from "../src/diorama/winter-mesh";
import { castCover, SnowPrints } from "../src/diorama/winter-snow-light";
import { buildWinterYard, winterMaterial } from "../src/diorama/winter-yard";
import { clearingBanks, TRAIL_LAMPS, trailBulb } from "../src/winter-clearing";
import { projectCourt, unprojectCourt } from "../src/projection";

function coverMesh(cover: (typeof SNOW_COVER)[number]) {
  const model = new WinterMesh();
  buildCover(model, cover);
  return model.mesh(winterMaterial(), cover.id);
}

function geometryPoints(mesh: Mesh) {
  const p = mesh.geometry.getAttribute("position");
  return Array.from({ length: p.count }, (_, i) => ({
    x: p.getX(i), y: p.getZ(i) / DEPTH_SCALE, h: p.getY(i) / LIFT_SCALE,
  }));
}

describe("winter scenery geometry", () => {
  it("fits the static draw and triangle allowances over the original 11 draws and 20,252 triangles", () => {
    const yard = new Group();
    buildWinterYard(yard);
    yard.add(...SNOW_COVER.map(coverMesh));
    expect(yard.children.length).toBeLessThanOrEqual(11 + 3);
    const draws = yard.children.map(child => {
      expect(child).toBeInstanceOf(Mesh);
      const { geometry, material } = child as Mesh;
      expect(geometry.groups).toHaveLength(0);
      expect(Array.isArray(material)).toBe(false);
      return geometry.getAttribute("position").count / 3;
    });
    expect(draws.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(20_252 + 20_000);
  });

  it.each(SNOW_COVER)("preserves the $kind height cue", prop => {
    const model = geometryPoints(coverMesh(prop));
    expect(Math.abs(Math.max(...model.map(p => p.h)) - prop.height)).toBeLessThan(.25);
  });

  it.each(["snowball", "snowball-teams"] as const)("keeps the lodge trim within four art units of the %s footprint", sport => {
    const prop = SNOW_COVER.find(item => item.kind === "yard-cabin")!;
    const back = projectCourt(prop.x, prop.y - prop.depth / 2, sport).y;
    const front = projectCourt(prop.x, prop.y + prop.depth / 2, sport).y;
    for (const { x, y } of geometryPoints(coverMesh(prop))) {
      expect(y).toBeGreaterThanOrEqual(back - 4);
      expect(y).toBeLessThanOrEqual(front + 4);

      const depth = unprojectCourt(x, y, sport).y;
      const left = projectCourt(prop.x - prop.width / 2, depth, sport).x;
      const right = projectCourt(prop.x + prop.width / 2, depth, sport).x;
      expect(x).toBeGreaterThanOrEqual(left - 4);
      expect(x).toBeLessThanOrEqual(right + 4);
    }
  });

  it("keeps upright sideline scenery out of the projected throwing lanes", () => {
    const yard = new Group();
    buildWinterYard(yard);
    const details = yard.getObjectByName("alpine trails and sideline woods") as Mesh;
    const back = projectCourt(0, -SNOW_HALF_WIDTH, "snowball").y;
    const front = projectCourt(0, SNOW_HALF_WIDTH, "snowball").y;
    const obstruction = geometryPoints(details).find(point => {
      const screenY = point.y - point.h;
      if (point.h <= 10 || screenY <= back || screenY >= front) return false;
      const world = unprojectCourt(point.x, screenY, "snowball");
      return Math.abs(world.x) <= SNOW_HALF_LENGTH - 4;
    });
    expect(obstruction).toBeUndefined();
  });

  it("marks each real edge with low relief outside the playable snowball clearing", () => {
    const edges = SNOW_CLEARING.map((point, i) => {
      const next = SNOW_CLEARING[(i + 1) % SNOW_CLEARING.length]!;
      const dx = next.x - point.x, dy = next.y - point.y;
      const length = Math.hypot(dx, dy);
      return { length, signed: (x: number, y: number) => (dy * (x - point.x) - dx * (y - point.y)) / length };
    });
    const banks = clearingBanks();
    let index = 0;
    for (const edge of edges) {
      const count = Math.ceil(edge.length / 6);
      const run = banks.slice(index, index + count);
      index += count;
      for (const [toe, , , crest] of run) {
        expect(edge.signed(toe!.x, toe!.y)).toBeGreaterThan(0);
        expect(edge.signed(toe!.x, toe!.y)).toBeLessThan(7);
        expect(edge.signed(crest!.x, crest!.y)).toBeGreaterThan(edge.signed(toe!.x, toe!.y));
        expect(crest!.lift).toBeGreaterThan(0);
      }
      if (edge.length < 50) {
        expect(run.every(section => section[3]!.lift > 2)).toBe(true);
      }
    }
    for (const lamp of TRAIL_LAMPS) {
      const bulb = trailBulb(lamp);
      expect(edges.some(edge => edge.signed(lamp.x, lamp.y) > 0)).toBe(true);
      expect(edges.some(edge => edge.signed(bulb.x, bulb.y) > 0)).toBe(true);
    }
  });

  it("projects a directional, feathered lodge shadow onto a depth-tested ground pass", () => {
    const prop = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
    const shadows = new SnowPrints(.069);
    castCover(shadows, prop);
    const mesh = shadows.mesh(winterMaterial(), "lodge shadow", -2);

    const edge = projectCourt(prop.x + prop.width / 2 + 1.8, prop.y + prop.depth / 2 + 2.2, "snowball");
    const expectedX = edge.x + 56 * ALPINE_LIGHT.shadow[0];
    const expectedY = edge.y + 56 * ALPINE_LIGHT.shadow[1];
    expect(geometryPoints(mesh).some(p => Math.hypot(p.x - expectedX, p.y - expectedY) < .01)).toBe(true);

    const alpha = mesh.geometry.getAttribute("color");
    const opacities = Array.from({ length: alpha.count }, (_, i) => alpha.getW(i));
    expect(Math.min(...opacities)).toBe(0);
    expect(Math.max(...opacities)).toBeGreaterThan(.3);
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.material.depthTest).toBe(true);
    expect(mesh.material.forceSinglePass).toBe(true);
  });
});
