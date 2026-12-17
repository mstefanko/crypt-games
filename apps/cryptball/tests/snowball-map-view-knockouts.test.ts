import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { AtlasLoader, Container, Sprite, Texture, type PixiStage } from "@onepage/game-runtime/pixi";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { createCryptballSession } from "../sim/session";
import { CryptballPresenter } from "../src/presenter";
import { WinterArena } from "../src/winter-arena";

vi.mock("@onepage/game-runtime/pixi", async original => {
  const runtime = await original<typeof import("@onepage/game-runtime/pixi")>();
  return { ...runtime, Text: class extends runtime.Container { text = ""; anchor = { set() {} }; } };
});

it.each(["yard", "expanded-yard"] as const)("retires the completed Teams knockout pose only on modular maps (%s)", id => {
  const map = getSnowballMap(id);
  const canvas = { dataset: {} } as HTMLCanvasElement;
  const layers = { ground: new Container(), actors: new Container(), effects: new Container(), hud: new Container() };
  const presenter = new CryptballPresenter({ canvas, layers, camera: {} } as unknown as PixiStage);
  const winterAtlas = new AtlasLoader();
  winterAtlas.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
  const winter = new WinterArena(winterAtlas, layers.actors, map);
  Object.assign(presenter, { loaded: true, newLoaded: true, sport: "snowball-teams", winter, winterAtlas });
  const inspect = presenter as unknown as { sprites: Map<string, Sprite>; labels: Map<string, Container> };
  const state = createCryptballSession({ sportId: "snowball-teams", mode: "practice", snowballMap: map }).observe();
  const target = state.players.find(p => p.id === "player-4")!;
  const ball = state.dodge!.balls.find(ball => ball.mode.holderId === target.id)!;
  const lives = state.dodge!.athletes[target.id];
  lives.lives = 0;
  state.tick = 20;
  // A stale held-ball record must not leave a snowball floating after the body disappears.
  const effects = [
    { type: "dodge-out", playerId: target.id, tick: 20, x: target.x, y: target.y },
    { type: "snow-splat", contact: "body", playerId: target.id, tick: 20, x: target.x, y: target.y },
  ];
  const impact = vi.spyOn(winter, "impact");
  const render = (events: typeof effects = []) =>
    presenter.render(state, events, false, {}, state.tick, 1, false, false, false, null, undefined, true)!;
  presenter.setDiorama(true);
  expect(render(effects).actors.find(a => a.id === target.id)?.clip).toBe("knockdown-fall");
  expect(impact).toHaveBeenCalled();
  state.tick += 6;
  const frame = render();
  const visible = id === "yard";
  expect(frame.actors.some(a => a.id === target.id)).toBe(visible);
  expect(frame.balls.some(b => b.holderId === target.id)).toBe(visible);
  presenter.setDiorama(false);
  render();
  expect(canvas.dataset.renderedPlayers).toBe(visible ? "8" : "7");
  expect(inspect.sprites.get(`shadow.${target.id}`)?.visible).toBe(visible);
  expect(inspect.sprites.get(`ball.extra.team.${ball.id}`)?.visible).toBe(visible);
  expect(!!inspect.labels.get(`player-name.winter.${target.id}`)?.visible).toBe(visible);
  expect(canvas.dataset.dodgeLives?.split(",")[4]).toBe("0");
  // A new live round can draw the same athlete again.
  lives.lives = 3;
  state.tick++;
  expect(render().actors.some(a => a.id === target.id)).toBe(true);
  presenter.dispose();
});

it("preserves the active arena after failed construction and attachment, then retries the switch", () => {
  const layers = { ground: new Container(), actors: new Container(), effects: new Container(), hud: new Container() };
  const canvas = { dataset: {} } as HTMLCanvasElement;
  const presenter = new CryptballPresenter({ canvas, layers, camera: {} } as unknown as PixiStage);
  const atlas = new AtlasLoader();
  atlas.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
  const state = presenter as unknown as {
    winterAtlas: AtlasLoader;
    winter?: WinterArena;
    actors: Container;
    replaceWinter(map: WinterArena["map"]): void;
  };
  state.winterAtlas = atlas;
  const expanded = getSnowballMap("expanded-yard");
  const yard = getSnowballMap("yard");

  try {
    state.replaceWinter(expanded);
    const current = state.winter!;
    const actorNodes = [...state.actors.children];
    const ground = current.backdrop.parent!;
    const overlay = current.weather.parent!;
    const groundNodes = [...ground.children];
    const overlayNodes = [...overlay.children];
    const expectCurrent = () => {
      expect(state.winter).toBe(current);
      expect(state.actors.children).toEqual(actorNodes);
      expect(ground.children).toEqual(groundNodes);
      expect(overlay.children).toEqual(overlayNodes);
      expect(current.backdrop.destroyed).toBe(false);
      expect(current.weather.destroyed).toBe(false);
    };

    const destroy = vi.spyOn(Container.prototype, "destroy");
    const texture = atlas.texture.bind(atlas);
    const load = vi.spyOn(atlas, "texture").mockImplementation(name => {
      if (name === "winter.spray-1") throw Error("injected winter art failure");
      return texture(name);
    });
    expect(() => state.replaceWinter(yard)).toThrow("injected winter art failure");
    expect(destroy.mock.contexts.length).toBeGreaterThan(72);
    expect(destroy.mock.contexts.every(node => (node as Container).destroyed)).toBe(true);
    load.mockRestore();
    destroy.mockRestore();
    expectCurrent();

    const add = state.actors.addChild.bind(state.actors);
    const attached: Container[] = [];
    const attach = vi.spyOn(state.actors, "addChild").mockImplementation((...children) => {
      const child = add(...children);
      attached.push(child);
      if (attached.length === 2) throw Error("injected winter attach failure");
      return child;
    });
    expect(() => state.replaceWinter(yard)).toThrow("injected winter attach failure");
    expect(attached).toHaveLength(2);
    expect(attached.every(node => node.destroyed)).toBe(true);
    attach.mockRestore();
    expectCurrent();

    const dispose = vi.spyOn(current, "dispose");
    state.replaceWinter(yard);
    expect(state.winter?.map).toBe(yard);
    expect(dispose).toHaveBeenCalledOnce();
    expect(current.backdrop.destroyed).toBe(true);
    expect(actorNodes.every(node => node.destroyed)).toBe(true);
  } finally {
    vi.restoreAllMocks();
    presenter.dispose();
  }
});
