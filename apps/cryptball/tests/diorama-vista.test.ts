import { readFileSync } from "node:fs";
import { disposeTree } from "@onepage/game-runtime-three";
import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, Mesh, MirroredRepeatWrapping, Scene, ShaderMaterial, SRGBColorSpace } from "three";
import { afterEach, expect, it, vi } from "vitest";
import { addVista, loadVista } from "../src/diorama/vista";
import { VIEW } from "../src/projection";

afterEach(() => vi.unstubAllGlobals());

it.each([
  { winter: true, asset: "alpenglow", wrap: ClampToEdgeWrapping },
  { winter: false, asset: "vault", wrap: MirroredRepeatWrapping },
])("loads and releases only the $asset painting for this court", async ({ winter, asset, wrap }) => {
  const decode = vi.fn(async () => {});
  vi.stubGlobal("Image", class { decode = decode; });
  const texture = await loadVista(winter);
  expect(decode).toHaveBeenCalledOnce();
  expect(texture.image.src).toMatch(new RegExp("/assets/diorama/" + asset + "\\.webp$"));
  expect(texture.colorSpace).toBe(SRGBColorSpace);
  expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
  expect(texture.magFilter).toBe(LinearFilter);
  expect(texture.generateMipmaps).toBe(true);
  expect(texture.wrapS).toBe(wrap);
  expect(texture.wrapT).toBe(ClampToEdgeWrapping);

  const scene = new Scene();
  const dispose = vi.spyOn(texture, "dispose");
  const move = addVista(scene, texture, winter);
  move({ x: 0, y: 6, width: 640, height: 400 });
  move({ x: 275, y: -180, width: 336, height: 728 });
  expect(scene.children).toHaveLength(1);
  const [backdrop] = scene.children;
  if (!(backdrop instanceof Mesh) || !(backdrop.material instanceof ShaderMaterial)) throw new Error("Missing vista");
  expect(backdrop.material.uniforms.view.value.toArray()).toEqual([275, -180, 336, 728]);
  if (!winter) expect(Number(backdrop.material.defines.HALL_RAIL)).toBe(VIEW.farY - 13);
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
