import { afterEach, expect, it, vi } from "vitest";
import { AtlasLoader, Container, Sprite, Texture, type PixiStage } from "@onepage/game-runtime/pixi";
import { CryptballPresenter } from "../src/presenter";
import { TEAMS, TEAM_IDS } from "../sim/team-identities";

const firstClip = `hockey.${TEAMS[TEAM_IDS[0]].assetPrefix}.idle.E`;

function setup() {
  const canvas = { dataset: {} } as HTMLCanvasElement;
  const stage = {
    canvas,
    layers: { ground: new Container(), actors: new Container(), effects: new Container(), hud: new Container() },
    camera: {},
  } as unknown as PixiStage;
  const presenter = new CryptballPresenter(stage);
  const internals = presenter as unknown as {
    ground: Container;
    sprites: Map<string, Sprite>;
    clipCache: Map<string, ReturnType<AtlasLoader["clip"]>>;
  };
  const court = internals.ground.addChild(new Sprite());
  internals.sprites.set("arena.polished", court);
  return { presenter, canvas, internals, court };
}

afterEach(() => vi.restoreAllMocks());

it("shares a failed hockey page attempt and retries on the same presenter", async () => {
  const { presenter, canvas, internals, court } = setup();
  const dispose = vi.spyOn(AtlasLoader.prototype, "dispose");
  const load = vi.spyOn(AtlasLoader.prototype, "loadUrl")
    .mockRejectedValueOnce(new Error("page unavailable"))
    .mockResolvedValue({ pages: {}, frames: {} });
  vi.spyOn(AtlasLoader.prototype, "clip").mockReturnValue({ frames: [{ texture: Texture.WHITE }] });
  vi.spyOn(AtlasLoader.prototype, "texture").mockReturnValue(Texture.WHITE);

  try {
    const first = presenter.loadSport("cryptcheck");
    const concurrent = presenter.loadSport("cryptcheck");
    await expect(first).rejects.toThrow("page unavailable");
    await expect(concurrent).rejects.toThrow("page unavailable");
    expect(load).toHaveBeenCalledTimes(1);
    expect(dispose.mock.instances).toContain(load.mock.instances[0]);
    expect(canvas.dataset.hockeyAtlasReady).toBeUndefined();

    await presenter.loadSport("cryptcheck");
    await presenter.loadSport("cryptcheck");
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.instances[1]).not.toBe(load.mock.instances[0]);
    expect(canvas.dataset.hockeyAtlasReady).toBe("true");
    expect(internals.ground.getChildAt(internals.ground.getChildIndex(court) + 1))
      .toBe(internals.sprites.get("hockey.floor"));
  } finally {
    presenter.dispose();
  }
});

it("discards partially validated hockey clips before publishing a successful retry", async () => {
  const { presenter, canvas, internals } = setup();
  const load = vi.spyOn(AtlasLoader.prototype, "loadUrl").mockResolvedValue({ pages: {}, frames: {} });
  const stale = new Texture({ source: Texture.WHITE.source });
  vi.spyOn(AtlasLoader.prototype, "clip").mockImplementation(function (this: AtlasLoader, id: string) {
    if (this === load.mock.instances[0])
      return { frames: id === firstClip ? [{ texture: stale }] : [] };
    return { frames: [{ texture: Texture.WHITE }] };
  });
  vi.spyOn(AtlasLoader.prototype, "texture").mockImplementation(function (this: AtlasLoader, id: string) {
    return this === load.mock.instances[1] && id === "hockey.floor" ? Texture.EMPTY : Texture.WHITE;
  });

  try {
    await expect(presenter.loadSport("cryptcheck")).rejects.toThrow("Missing hockey clip");
    expect(internals.clipCache.has(firstClip)).toBe(false);
    expect(internals.sprites.has("hockey.floor")).toBe(false);
    expect(canvas.dataset.hockeyAtlasReady).toBeUndefined();

    await expect(presenter.loadSport("cryptcheck")).rejects.toThrow("Missing hockey floor");
    expect(internals.clipCache.has(firstClip)).toBe(false);
    expect(internals.sprites.has("hockey.floor")).toBe(false);
    await presenter.loadSport("cryptcheck");
    expect(internals.clipCache.get(firstClip)?.frames[0].texture).toBe(Texture.WHITE);
  } finally {
    presenter.dispose();
    stale.destroy();
  }
});
