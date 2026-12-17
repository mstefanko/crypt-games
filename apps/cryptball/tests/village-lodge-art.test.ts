import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getSnowballMap, YARD_MAP } from "../sim/modes/snowball/maps";
import { FIXED } from "../sim/rules";
import { lodgeLayout, lodgeCoverType, lodgeWallSections, villageProjection } from "../src/snowball-lodge-layout";
import { winterImpactDepth } from "../src/winter-arena";
import { snowballOpeningFootprint } from "../src/snowball-map-view";

const runtime = new URL("../public/assets/snowball-village/", import.meta.url);
const fixture = new URL("./village-art/assets/", import.meta.url);
const read = (path: string, root = runtime) => readFileSync(new URL(path, root));
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("Lantern Lodge presentation", () => {
  it("uses both compiled thresholds, their matching jambs and the authored interior", () => {
    const map = getSnowballMap("lantern-lodge");
    const layout = lodgeLayout(map)!;
    expect(lodgeLayout(YARD_MAP)).toBeUndefined();
    expect(lodgeLayout(getSnowballMap("open-yard"))).toBeUndefined();
    expect(layout.walls).toEqual(map.cover.filter(prop => lodgeCoverType(prop) === "wall"));
    expect(layout.openings).toHaveLength(2);
    const compiledStove = map.cover.find(prop => lodgeCoverType(prop) === "stove")!;
    expect(compiledStove.x).toBeGreaterThan(layout.interior.west);
    expect(compiledStove.y).toBeLessThan(layout.interior.south);
    const project = villageProjection(map);
    for (const opening of layout.openings) {
      const { center, width, outward } = opening;
      const gap = width / FIXED;
      const cx = center.x / FIXED, cy = center.y / FIXED;
      const projected = snowballOpeningFootprint(opening).map(({ x, y }) => project(x, y));
      expect(new Set(projected.map(point => point.y)).size).toBe(2);
      expect(gap).toBe(36);
      const west = !!outward.x;
      const jambs = layout.walls.filter(prop => prop.kind.includes(west ? ".jamb-west." : ".jamb-south."));
      const edges = jambs.flatMap(prop => west ? [prop.y - prop.depth / 2, prop.y + prop.depth / 2]
        : [prop.x - prop.width / 2, prop.x + prop.width / 2]).sort((a, b) => a - b);
      const middle = west ? cy : cx;
      expect(edges.slice(1, -1)).toEqual([middle - gap / 2, middle + gap / 2]);
    }
  });

  it("splits wall art into full collision-height sections and sorts near-wall impacts", () => {
    const map = getSnowballMap("lantern-lodge");
    for (const wall of lodgeLayout(map)!.walls) {
      const sections = lodgeWallSections(wall);
      expect(sections.every(section => section.height === wall.height)).toBe(true);
      expect(sections.reduce((area, section) => area + section.width * section.depth, 0))
        .toBeCloseTo(wall.width * wall.depth);
      const front = winterImpactDepth(wall.x, wall.y + wall.depth / 2, wall.id, map);
      const rear = winterImpactDepth(wall.x, wall.y - wall.depth / 2 - 1, wall.id, map);
      expect(front - rear).toBe(2);
    }
  });

  it("stages only calibrated runtime pieces and their referenced WebPs", () => {
    const lodge = JSON.parse(read("manifest.json").toString("utf8"));
    const manifest = JSON.parse(read("timber-pass.json").toString("utf8"));
    const classic = JSON.parse(read("classic.json").toString("utf8"));
    expect(manifest.textureProfile).toBe("mobile");
    expect(Object.keys(lodge.models).sort()).toEqual(["chimney", "door-trim", "floor", "log", "roof", "wall", "window"]);
    expect(manifest).toMatchObject({ models: lodge.models, textures: lodge.textures, textureProfile: lodge.textureProfile });
    expect(Object.keys(manifest.models).sort()).toEqual([...Object.keys(lodge.models), "barrel", "pine", "rock", "stall"].sort());
    const texturePaths = new Set<string>();
    for (const model of Object.values(manifest.models) as { uri: string; sha256: string; textures: string[] }[]) {
      const bytes = read(model.uri);
      expect(digest(bytes)).toBe(model.sha256);
      expect(bytes.equals(read(model.uri, fixture))).toBe(true);
      const jsonLength = bytes.readUInt32LE(12);
      const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8"));
      const refs = (json.images ?? []).map(({ uri }: { uri: string }) => uri.replace("../full/", "mobile/"));
      expect(refs.sort()).toEqual(model.textures.map(path => "mobile/" + path).sort());
      for (const ref of refs) texturePaths.add(ref);
    }
    for (const path of Object.values(classic) as string[]) expect(texturePaths.has(path)).toBe(true);
    for (const ref of texturePaths) {
      const id = ref.split("/").at(-1)!.replace(".webp", "");
      expect(digest(read(ref))).toBe(manifest.textures[id].sha256);
    }
    const staged = readdirSync(new URL("mobile/textures/", runtime)).map(file => "mobile/textures/" + file);
    expect(staged.sort()).toEqual([...texturePaths].sort());
  });
});
