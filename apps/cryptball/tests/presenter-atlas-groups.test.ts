import { readFileSync } from "node:fs";
import { TextureSource } from "pixi.js";
import { afterEach, expect, it, vi } from "vitest";
import { AtlasLoader, Container, Sprite, Texture, type AtlasManifest, type PixiStage } from "@onepage/game-runtime/pixi";
import { CryptballPresenter } from "../src/presenter";
import { createCryptballSession } from "../sim/session";

vi.mock("../src/arena-perimeter", () => ({
  ArenaPerimeter: class {
    readonly layer = new Container();
    dispose() { this.layer.destroy({ children: true }); }
  },
}));

const presenters: CryptballPresenter[] = [];
const baseAtlases = ["cryptball", "cryptball-sports", "cryptball-balls", "cryptball-banners"];

function setup() {
  const canvas = { dataset: {} } as HTMLCanvasElement;
  const stage = {
    canvas,
    layers: { ground: new Container(), actors: new Container(), effects: new Container(), hud: new Container() },
    camera: {},
    render: vi.fn(),
  } as unknown as PixiStage;
  const presenter = new CryptballPresenter(stage);
  presenters.push(presenter);
  return { presenter, stage };
}

afterEach(() => {
  for (const presenter of presenters.splice(0)) presenter.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("starts all base groups together and retries only the failed group", async () => {
  const { presenter, stage } = setup();
  let rejectBanner!: (error: Error) => void;
  const banner = new Promise<AtlasManifest>((_, reject) => { rejectBanner = reject; });
  const groups: string[] = [];
  const manifest = (id: string): AtlasManifest => JSON.parse(readFileSync(
    new URL(`../public/assets/${id}/manifest.json`, import.meta.url), "utf8",
  ));

  vi.spyOn(AtlasLoader.prototype, "texture").mockReturnValue(Texture.WHITE);
  vi.spyOn(AtlasLoader.prototype, "loadUrl").mockImplementation(async function (this: AtlasLoader, url: string) {
    const name = url.split("/").at(-2)!;
    groups.push(name);
    if (name === "cryptball-banners" && groups.length === 4) return banner;
    return this.manifest = manifest(name);
  });

  const first = presenter.init();
  const concurrent = presenter.init();
  expect(groups).toEqual(baseAtlases);
  expect(stage.canvas.dataset.sportAtlasReady).toBeUndefined();
  rejectBanner(new Error("banner page failed"));
  await expect(first).rejects.toThrow("banner page failed");
  await expect(concurrent).rejects.toThrow("banner page failed");

  await presenter.init();
  await presenter.init();
  expect(groups).toEqual([...baseAtlases, "cryptball-banners"]);
  expect(stage.canvas.dataset.sportAtlasReady).toBe("true");
});

it("warms selected page lists after a mode switch and cleans up temporary sprites if rendering throws", async () => {
  const { presenter, stage } = setup();
  const internals = presenter as unknown as {
    hud: Container;
    atlas: AtlasLoader;
    sportAtlas: AtlasLoader;
    ballAtlas: AtlasLoader;
    bannerAtlas: AtlasLoader;
    hockeyAtlas: AtlasLoader;
    newAtlas: AtlasLoader;
    winterAtlas: AtlasLoader;
  };
  const textureFor = new Map<AtlasLoader, Texture>();
  for (const atlas of [internals.atlas, internals.sportAtlas, internals.ballAtlas, internals.bannerAtlas,
    internals.hockeyAtlas, internals.newAtlas, internals.winterAtlas]) {
    const texture = new Texture({ source: new TextureSource({ width: 1, height: 1 }) });
    textureFor.set(atlas, texture);
    vi.spyOn(atlas, "pageTextures", "get").mockReturnValue([texture]);
  }
  vi.spyOn(presenter, "loadSport").mockResolvedValue(undefined);
  vi.spyOn(presenter, "render").mockImplementation(() => {});
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); });
  const warmed: Texture[][] = [];
  vi.mocked(stage.render).mockImplementation(() => {
    warmed.push(internals.hud.children.filter(child => child instanceof Sprite).map(sprite => sprite.texture));
  });
  try {
    await presenter.prewarm(createCryptballSession({ sportId: "snowball" }).observe());
    await presenter.prewarm(createCryptballSession({ sportId: "cryptcheck" }).observe());
    await presenter.prewarm(createCryptballSession({ sportId: "rift-volley" }).observe());
    await presenter.prewarm(createCryptballSession({ sportId: "crypt-dodge" }).observe());
    await presenter.prewarm(createCryptballSession({ sportId: "crypt-guardian" }).observe());
    expect(warmed.filter(textures => textures.length)).toEqual([
      [internals.atlas, internals.newAtlas, internals.winterAtlas].map(atlas => textureFor.get(atlas)),
      [internals.atlas, internals.bannerAtlas, internals.sportAtlas, internals.hockeyAtlas].map(atlas => textureFor.get(atlas)),
      [internals.atlas, internals.bannerAtlas, internals.sportAtlas, internals.ballAtlas].map(atlas => textureFor.get(atlas)),
      [internals.atlas, internals.bannerAtlas, internals.sportAtlas, internals.newAtlas].map(atlas => textureFor.get(atlas)),
      [internals.atlas, internals.bannerAtlas, internals.sportAtlas, internals.newAtlas].map(atlas => textureFor.get(atlas)),
    ]);
    vi.mocked(stage.render).mockImplementationOnce(() => { throw new Error("render failure"); });
    await expect(presenter.prewarm(createCryptballSession().observe())).rejects.toThrow("render failure");
    expect(internals.hud.children.some(child => child instanceof Sprite)).toBe(false);
  } finally {
    for (const texture of textureFor.values()) texture.destroy(true);
  }
});
