import { readFileSync } from "node:fs";
import { Assets, TextureSource } from "pixi.js";
import { afterEach, expect, it, vi } from "vitest";
import { AtlasLoader, Texture } from "@onepage/game-runtime/pixi";

const owners: AtlasLoader[] = [];
const textureAssets: { load(url: string): Promise<Texture> } = Assets;

function loader() {
  const atlas = new AtlasLoader();
  owners.push(atlas);
  return atlas;
}

function page(width = 16, height = 16) {
  return new Texture({ source: new TextureSource({ width, height }) });
}

function tick() {
  return new Promise<void>(resolve => setTimeout(resolve, 0));
}

afterEach(async () => {
  for (const atlas of owners.splice(0)) atlas.dispose();
  await tick();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("validates each delivered manifest against the dimensions of its actual PNG pages", async () => {
  const directories = ["cryptball", "cryptball-balls", "cryptball-banners", "cryptball-hockey",
    "cryptball-new-modes", "cryptball-sports", "snowball"];
  const publicAssets = new URL("../public/assets/", import.meta.url);
  vi.stubGlobal("document", { baseURI: publicAssets.href });
  vi.stubGlobal("fetch", async (url: string) => {
    return Response.json(JSON.parse(readFileSync(new URL(url), "utf8")));
  });
  vi.spyOn(textureAssets, "load").mockImplementation(async url => {
    const header = readFileSync(new URL(String(url)));
    return page(header.readUInt32BE(16), header.readUInt32BE(20));
  });
  vi.spyOn(Assets, "unload").mockResolvedValue(undefined);

  await Promise.all(directories.map(async dir => {
    const a = loader();
    const manifest = await a.loadUrl(`${dir}/manifest.json`, "fixture");
    expect(a.manifest).toBe(manifest);
    expect(a.pageTextures).toHaveLength(Object.keys(manifest.pages).length);
    expect(a.texture(Object.keys(manifest.frames)[0])).not.toBe(Texture.EMPTY);
  }));
});
