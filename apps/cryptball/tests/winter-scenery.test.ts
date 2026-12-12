import { Group, Mesh, MeshBasicMaterial, Raycaster, Texture } from "three";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { describe, expect, it } from "vitest";
import { SNOW_CLEARING, SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";
import { ALPINE_LIGHT } from "../src/diorama/lighting";
import { buildCover } from "../src/diorama/winter-cover";
import { WinterMesh } from "../src/diorama/winter-mesh";
import { cabinChimney, lodgePoint } from "../src/diorama/winter-painting";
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
  it("fits the static target of 14 draws and 30,000 triangles with painted scenery", () => {
    const yard = new Group();
    const paint = { snow: new Texture(), grove: new Texture(), lodge: new Texture() };
    buildWinterYard(yard, paint);
    yard.add(...SNOW_COVER.map(coverMesh));
    expect(yard.children.length).toBeLessThanOrEqual(14);
    const draws = yard.children.map(child => {
      expect(child).toBeInstanceOf(Mesh);
      const { geometry, material } = child as Mesh;
      expect(geometry.groups).toHaveLength(0);
      expect(Array.isArray(material)).toBe(false);
      return geometry.getAttribute("position").count / 3;
    });
    expect(draws.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(30_000);

    const snow = yard.getObjectByName("alpine snowfield") as Mesh;
    expect((snow.material as MeshBasicMaterial).map).toBe(paint.snow);
    const terrain = geometryPoints(snow);
    const snowUV = snow.geometry.getAttribute("uv");
    for (let i = 0; i < terrain.length; i++) {
      expect(snowUV.getX(i)).toBeCloseTo(terrain[i]!.x / 640);
      expect(snowUV.getY(i)).toBeCloseTo(1 - (terrain[i]!.y - 112) / 329);
    }

    const grove = yard.getObjectByName("alpine painted grove") as Mesh;
    expect((grove.material as MeshBasicMaterial).map).toBe(paint.grove);
    const atlas = grove.geometry.getAttribute("uv");
    expect(atlas.count / 3).toBe(15 * 4);
    const sourceX = Array.from({ length: atlas.count }, (_, i) => Math.round(atlas.getX(i) * 1536));
    const sourceY = Array.from({ length: atlas.count }, (_, i) => Math.round((1 - atlas.getY(i)) * 1024));
    for (const [left, right, top, bottom] of [[12, 468, 81, 997], [511, 1041, 4, 1002], [1089, 1527, 157, 997]]) {
      expect(sourceX).toContain(left);
      expect(sourceX).toContain(right);
      expect(sourceY).toContain(top);
      expect(sourceY).toContain(bottom);
    }
  });

  it.each(SNOW_COVER)("preserves the $kind height cue", prop => {
    const model = geometryPoints(coverMesh(prop));
    // The painted silhouettes have four transparent source pixels above their crowns.
    const tolerance = prop.kind === "yard-spruce" || prop.kind === "yard-cabin" ? .5 : .25;
    expect(Math.abs(Math.max(...model.map(p => p.h)) - prop.height)).toBeLessThan(tolerance);
  });

  it("puts the painted cabin facade on the near face and the cap on the steam anchor", () => {
    const prop = SNOW_COVER.find(item => item.kind === "yard-cabin")!;
    const mesh = coverMesh(prop);
    const front = projectCourt(prop.x, prop.y + prop.depth / 2, "snowball").y;
    const [x, y, lift] = cabinChimney(prop);
    const top = projectCourt(x, y, "snowball");
    for (const [screenX, screenY, depth, sourceY] of [
      [top.x, top.y - lift, top.y, 74],
      [top.x, front + (495 - 964) / (964 - 74) * (front - top.y + lift), front, 495],
      [top.x, front + (780 - 964) / (964 - 74) * (front - top.y + lift), front, 780],
    ]) {
      const target = artPoint(screenX, screenY);
      const eye = artPoint(screenX, screenY + 120, 120);
      const ray = new Raycaster(eye, target.sub(eye).normalize());
      const hit = ray.intersectObject(mesh)[0]!;
      expect(hit.point.z / DEPTH_SCALE).toBeCloseTo(depth, 4);
      expect(hit.uv?.x).toBeCloseTo(.25, 4);
      expect(hit.uv?.y).toBeCloseTo(1 - sourceY / 1024, 4);
    }
    const points = geometryPoints(mesh), uv = mesh.geometry.getAttribute("uv");
    expect(points.every((point, i) => point.h <= 1.5 || uv.getX(i) >= 0)).toBe(true);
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
    const details = ["alpine trails and sideline woods", "alpine painted grove"]
      .flatMap(name => geometryPoints(yard.getObjectByName(name) as Mesh));
    const back = projectCourt(0, -SNOW_HALF_WIDTH, "snowball").y;
    const front = projectCourt(0, SNOW_HALF_WIDTH, "snowball").y;
    const obstruction = details.find(point => {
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

    const [x, y, lift] = lodgePoint(prop, 1525, 495);
    const edge = projectCourt(x, y, "snowball");
    const expectedX = edge.x + lift * ALPINE_LIGHT.shadow[0];
    const expectedY = edge.y + lift * ALPINE_LIGHT.shadow[1];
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
