import { readFileSync } from "node:fs";
import { disposeTree } from "@onepage/game-runtime-three";
import { LinearMipmapLinearFilter, NearestFilter, Scene, SRGBColorSpace } from "three";
import { afterEach, expect, it, vi } from "vitest";
import { addVista, loadVista } from "../src/diorama/vista";

afterEach(() => vi.unstubAllGlobals());

it.each([
  { winter: true, asset: "alpenglow", filter: LinearMipmapLinearFilter },
  { winter: false, asset: "hall", filter: NearestFilter },
])("loads and releases only the $asset painting for this court", async ({ winter, asset, filter }) => {
  const decode = vi.fn(async () => {});
  vi.stubGlobal("Image", class { decode = decode; });
  const texture = await loadVista(winter);
  expect(decode).toHaveBeenCalledOnce();
  expect(texture.image.src).toMatch(new RegExp("/assets/diorama/" + asset + "\\.webp$"));
  expect(texture.colorSpace).toBe(SRGBColorSpace);
  expect(texture.minFilter).toBe(filter);
  expect(texture.generateMipmaps).toBe(winter);

  const scene = new Scene();
  const dispose = vi.spyOn(texture, "dispose");
  const move = addVista(scene, texture, winter);
  move({ x: 0, y: 6, width: 640, height: 400 });
  move({ x: 275, y: -180, width: 336, height: 728 });
  expect(scene.children).toHaveLength(1);
  disposeTree(scene);
  expect(dispose).toHaveBeenCalledOnce();
});

it("keeps the alpine vista within the mobile transfer and texture budgets", () => {
  const plate = readFileSync(new URL("../public/assets/diorama/alpenglow.webp", import.meta.url));
  expect(plate.length).toBeLessThanOrEqual(350 * 1024);
  // The packer emits a lossy VP8 key frame. Its dimensions are 14-bit fields.
  expect(plate.toString("ascii", 8, 16)).toBe("WEBPVP8 ");
  const width = plate.readUInt16LE(26) & 0x3fff;
  const height = plate.readUInt16LE(28) & 0x3fff;
  expect(width / height).toBeCloseTo(3, 1);
  expect(width * height * 4 * 4 / 3).toBeLessThan(12 * 1024 * 1024);
});
