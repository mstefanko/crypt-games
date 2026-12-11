import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { SNOWBALL_COLORS, SNOWBALL_UNIFORMS } from "../sim/snowball-colors";

const atlas = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
const directions = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"];

it("packs six distinct distance phases with matching carry poses and grounded pivots", () => {
  for (const skin of SNOWBALL_SKINS) for (const color of SNOWBALL_COLORS) {
    const prefix = `winter.${skin}.${SNOWBALL_UNIFORMS[color].assetPrefix}`;
    for (const direction of directions) {
      const run: string[] = atlas.clips[`${prefix}.run.${direction}`];
      expect(new Set(run).size).toBe(6);
      expect(atlas.clips[`${prefix}.carry-run.${direction}`]).toEqual(run);
      const actions: string[] = ["throw-coil", "low-release", "low-follow", "charged-release", "charged-follow"]
        .flatMap(clip => atlas.clips[`${prefix}.${clip}.${direction}`]);
      expect(actions).toHaveLength(8);
      expect(atlas.frames[actions[1]].originalSize.height).toBeLessThan(atlas.frames[actions[0]].originalSize.height);
      for (const name of [...run, ...actions]) {
        const frame = atlas.frames[name];
        const { x, y } = frame.anchors.heldProjectile;
        const { width, height } = frame.originalSize;
        expect(frame.pivot.y, name).toBe(height);
        expect(x, name).toBeGreaterThan(0);
        expect(x, name).toBeLessThan(width);
        expect(y, name).toBeGreaterThan(0);
        expect(y, name).toBeLessThan(height);
      }
    }
    for (const [right, left] of [["E", "W"], ["SE", "SW"], ["NE", "NW"]]) {
      for (const clip of ["run", "throw-coil", "low-release"]) {
        const frames = (direction: string) => atlas.clips[`${prefix}.${clip}.${direction}`];
        for (const [index, id] of frames(right).entries()) {
          const original = atlas.frames[id];
          const mirrored = atlas.frames[frames(left)[index]];
          expect(mirrored.originalSize).toEqual(original.originalSize);
          expect(mirrored.anchors.hand.x + original.anchors.hand.x).toBe(original.originalSize.width);
          expect(mirrored.anchors.hand.y).toBe(original.anchors.hand.y);
          expect(mirrored.pivot.x + original.pivot.x).toBe(original.originalSize.width);
        }
      }
    }
  }
});

it("packs sixteen centered powder frames at their row's logical size", () => {
  expect(atlas.recipeId).toBe("snowball-v4");
  for (const [effect, size] of [["burst", 32], ["spray", 32], ["chip", 32], ["steam", 20]] as const) {
    for (let index = 1; index <= 4; index++) {
      const name = `winter.${effect}-${index}`;
      const frame = atlas.frames[name];
      expect(frame.originalSize, name).toEqual({ width: size, height: size });
      expect(frame.pivot, name).toEqual({ x: size / 2, y: size / 2 });
      expect(frame.width, name).toBeGreaterThan(0);
      expect(frame.height, name).toBeGreaterThan(0);
      expect(frame.trim.x + frame.width, name).toBeLessThan(size);
      expect(frame.trim.y + frame.height, name).toBeLessThan(size);
    }
  }
});
