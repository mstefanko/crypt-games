import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { LinearMipmapLinearFilter, Scene, SRGBColorSpace } from "three";
import { disposeTree } from "@onepage/game-runtime-three";
import { createArena } from "../src/diorama/arena";
import { createWinter } from "../src/diorama/winter";
import { loadCourtPaint } from "../src/diorama/court-paint";

afterEach(() => vi.unstubAllGlobals());

const halls = ["cryptball", "crypt-dodge", "crypt-guardian"] as const;
it.each([
  ...halls.map(sport => [sport, "slate", "gallery"] as const),
  ["rift-volley", "wood", "gallery"],
  ["cryptcheck", "ice", "gallery"],
  ["cryptkick", "turf", "gallery"],
  ["snowball", "snow", "grove", "lodge"],
  ["snowball-teams", "snow", "grove", "lodge"],
] as const)("loads only the paintings used by %s", async (sport, ...names) => {
  vi.stubGlobal("Image", class { decode = async () => {}; });
  const textures = Object.values(await loadCourtPaint(sport));
  expect(textures.map(texture => texture.image.src.split("/").pop())).toEqual(names.map(name => name + ".webp"));
  for (const texture of textures) {
    expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    texture.dispose();
  }
  let pixels = 0;
  const size = [sport.startsWith("snowball") ? "alpenglow" : "vault", ...names].reduce((sum, name) => {
    const file = readFileSync(new URL(`../public/assets/diorama/${name}.webp`, import.meta.url));
    expect(file.toString("ascii", 8, 12)).toBe("WEBP");
    // Transparent plates use the extended header. Opaque ones use VP8.
    if (file.toString("ascii", 12, 16) === "VP8X") {
      pixels += (1 + file.readUIntLE(24, 3)) * (1 + file.readUIntLE(27, 3));
    } else {
      expect(file.toString("ascii", 12, 16)).toBe("VP8 ");
      pixels += (file.readUInt16LE(26) & 0x3fff) * (file.readUInt16LE(28) & 0x3fff);
    }
    return sum + file.length;
  }, 0);
  expect(size).toBeLessThan(512 * 1024);
  expect(pixels * 4 * 4 / 3).toBeLessThan(28 * 1024 * 1024); // RGBA with mipmaps
});

it("aborts every pending paint decode when a court is retired", async () => {
  let started = 0, cancelled = 0;
  vi.stubGlobal("Image", class {
    reject?: (error: Error) => void;
    decode() {
      started++;
      return new Promise<void>((_, reject) => { this.reject = reject; });
    }
    removeAttribute(name: string) {
      expect(name).toBe("src");
      cancelled++;
      this.reject?.(new DOMException("Aborted", "AbortError"));
    }
  });
  const controller = new AbortController();
  const load = loadCourtPaint("snowball", controller.signal);
  controller.abort();
  await expect(load).rejects.toMatchObject({ name: "AbortError" });
  expect(started).toBe(3);
  expect(cancelled).toBe(started);
  await expect(loadCourtPaint("cryptball", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(started).toBe(3);
});

it.each(["snowball", "cryptcheck"] as const)("releases every %s paint through scene disposal", async sport => {
  vi.stubGlobal("Image", class { decode = async () => {}; });
  const paint = await loadCourtPaint(sport);
  const resources = Object.values(paint).map(texture => vi.spyOn(texture, "dispose"));
  const scene = new Scene();
  if ("snow" in paint) createWinter(scene, new Map(), paint);
  else createArena(scene, sport, paint);
  disposeTree(scene);
  for (const dispose of resources) expect(dispose).toHaveBeenCalledOnce();
});
