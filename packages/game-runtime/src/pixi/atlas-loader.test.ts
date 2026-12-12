import { Assets, TextureSource } from "pixi.js";
import { afterEach, expect, it, vi } from "vitest";
import { AtlasLoader, ClipPlayer, Texture, type AtlasFrame, type AtlasManifest } from "./index";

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

function atlasOf(urls: string[]): AtlasManifest {
  const pages = Object.fromEntries(urls.map((url, i) => [`page${i}`, url]));
  const frames = Object.fromEntries(Object.keys(pages).map((pageId, i) => [
    `frame${i}`, { pageId, x: 1, y: 2, width: 3, height: 4 },
  ]));
  return { pages, frames, clips: { idle: Object.keys(frames) } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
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

it("shares one global page limit across independent atlases and publishes complete frames together", async () => {
  let loading = 0;
  let peak = 0;
  const pending: (() => void)[] = [];
  const load = vi.spyOn(textureAssets, "load").mockImplementation(() => {
    peak = Math.max(peak, ++loading);
    return new Promise<Texture>(resolve => pending.push(() => {
      loading--;
      resolve(page());
    }));
  });
  vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();
  const b = loader();
  const first = a.load(atlasOf(["bounded-a", "bounded-b", "bounded-c", "bounded-d", "bounded-e"]));
  const second = b.load(atlasOf(["bounded-f", "bounded-g"]));

  await tick();
  expect(load).toHaveBeenCalledTimes(4);
  pending.shift()!();
  await tick();
  expect(load).toHaveBeenCalledTimes(5);
  expect(a.manifest).toBeUndefined();
  expect(a.texture("frame0")).toBe(Texture.EMPTY);
  expect(a.pageTextures).toHaveLength(0);
  expect(a.clip("idle").frames).toEqual([]);
  while (pending.length) {
    pending.shift()!();
    await tick();
  }

  await Promise.all([first, second]);
  expect(peak).toBe(4);
  expect(a.pageTextures).toHaveLength(5);
  expect(a.clip("idle").frames.map(frame => frame.texture)).toEqual(a.pageTextures);
  expect(b.pageTextures).toHaveLength(2);
});

it("evicts a failed page immediately and rolls back every candidate lease", async () => {
  const failingPage = deferred<Texture>();
  const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  let brokenLoads = 0;
  const load = vi.spyOn(textureAssets, "load").mockImplementation(url => {
    if (url === "retry-broken" && ++brokenLoads === 1) return failingPage.promise;
    return Promise.resolve(page());
  });
  const a = loader();
  const b = loader();
  const failed = atlasOf(["retry-first", "retry-broken"]);
  const first = expect(a.load(failed)).rejects.toThrow("page unavailable");
  const peer = expect(b.load(atlasOf(["retry-broken"]))).rejects.toThrow("page unavailable");
  await tick();
  expect(load).toHaveBeenCalledTimes(2);
  failingPage.reject(new Error("page unavailable"));
  await Promise.all([first, peer]);

  expect(a.manifest).toBeUndefined();
  expect(a.texture("frame0")).toBe(Texture.EMPTY);
  const replacement = loader();
  await replacement.load(failed);
  expect(brokenLoads).toBe(2);
  expect(unload).toHaveBeenCalledWith("retry-first");
  a.dispose();
  b.dispose();
  await tick();
  expect(unload).not.toHaveBeenCalledWith("retry-broken");
  expect(replacement.texture("frame1").destroyed).toBe(false);
  replacement.dispose();
  await tick();
  expect(unload.mock.calls.filter(([url]) => url === "retry-broken")).toHaveLength(1);
});

it("releases stale and queued pages after disposal without publishing a late result", async () => {
  const inFlight = deferred<Texture>();
  const load = vi.spyOn(textureAssets, "load").mockReturnValue(inFlight.promise);
  const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();
  const attempt = a.load(atlasOf(["dispose-a", "dispose-b", "dispose-c", "dispose-d", "dispose-queued"]));
  await tick();
  a.dispose();
  const replacement = loader();
  const next = replacement.load(atlasOf(["dispose-a"]));
  inFlight.resolve(page());
  await Promise.all([expect(attempt).rejects.toMatchObject({ name: "AbortError" }), next]);
  await expect(a.load(atlasOf([]))).rejects.toMatchObject({ name: "AbortError" });
  await tick();

  expect(a.manifest).toBeUndefined();
  expect(a.texture("frame0")).toBe(Texture.EMPTY);
  expect(load).not.toHaveBeenCalledWith("dispose-queued");
  expect(load.mock.calls.filter(([url]) => url === "dispose-a")).toHaveLength(1);
  expect(replacement.texture("frame0").destroyed).toBe(false);
  // The mock decoder returned one shared source for all of the active URLs.
  expect(unload).not.toHaveBeenCalled();
  replacement.dispose();
  await tick();
  expect(unload.mock.calls.map(([url]) => url).sort()).toEqual(["dispose-a", "dispose-b", "dispose-c", "dispose-d"]);
});

it("waits for unload before reacquiring the last released URL", async () => {
  const old = page();
  const fresh = page();
  const loaded = vi.spyOn(textureAssets, "load").mockResolvedValueOnce(old).mockResolvedValue(fresh);
  const inFlight = deferred<void>();
  const unload = vi.spyOn(Assets, "unload")
    .mockImplementationOnce(async () => { await inFlight.promise; old.destroy(true); })
    .mockResolvedValue(undefined);
  const manifest = atlasOf(["reacquire"]);
  const a = loader();
  const b = loader();
  await Promise.all([a.load(manifest), b.load(manifest)]);
  expect(loaded).toHaveBeenCalledTimes(1);
  const frame = a.texture("frame0");
  a.dispose();
  await tick();
  expect(frame.destroyed).toBe(true);
  expect(unload).not.toHaveBeenCalled();

  b.dispose();
  await tick();
  expect(unload).toHaveBeenCalledTimes(1);
  const c = loader();
  const attempt = c.load(manifest);
  await tick();
  expect(loaded).toHaveBeenCalledTimes(1);
  expect(c.manifest).toBeUndefined();

  inFlight.resolve();
  await attempt;
  expect(old.destroyed).toBe(true);
  expect(c.texture("frame0").source).toBe(fresh.source);
});

it("rejects competing sampling policies for both shared URLs and shared sources", async () => {
  const shared = page();
  const load = vi.spyOn(textureAssets, "load").mockResolvedValue(shared);
  const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();
  const b = loader();

  await a.load({ ...atlasOf(["sample-original"]), sampling: "nearest" });
  for (const url of ["sample-original", "sample-alias"])
    await expect(b.load(atlasOf([url]))).rejects.toThrow("Conflicting atlas sampling");
  expect(load).toHaveBeenCalledTimes(2);
  expect(b.manifest).toBeUndefined();
  expect(shared.source.scaleMode).toBe("nearest");
  expect(unload).not.toHaveBeenCalled();
  a.dispose();
  await tick();
  expect(unload.mock.calls.map(([url]) => url)).toEqual(["sample-original", "sample-alias"]);
});

it("unloads a non-texture page result and allows a fresh attempt", async () => {
  vi.spyOn(textureAssets, "load")
    .mockResolvedValueOnce({} as Texture)
    .mockResolvedValue(page());
  const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();
  const manifest = atlasOf(["not-a-texture"]);
  await expect(a.load(manifest)).rejects.toThrow("did not load a texture");
  expect(a.manifest).toBeUndefined();
  await a.load(manifest);
  expect(unload).toHaveBeenCalledWith("not-a-texture");
  expect(a.texture("frame0")).not.toBe(Texture.EMPTY);
});

it("keeps the published atlas usable through failures and rejects superseded loads", async () => {
  const slow = deferred<Texture>();
  vi.spyOn(textureAssets, "load").mockImplementation(url => url === "replace-slow" ? slow.promise : Promise.resolve(page()));
  const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();
  const original = atlasOf(["replace-original"]);
  await a.load(original);
  const frame = a.texture("frame0");
  const invalid = atlasOf(["replace-invalid"]);
  invalid.frames.frame0.width = 99;

  await expect(a.load(invalid)).rejects.toThrow("outside page");
  expect(a.manifest).toBe(original);
  expect(a.texture("frame0")).toBe(frame);
  expect(frame.destroyed).toBe(false);

  const superseded = a.load(atlasOf(["replace-slow"]));
  await tick();
  const final = atlasOf(["replace-final"]);
  await a.load(final);
  expect(frame.destroyed).toBe(true);
  slow.resolve(page());
  await expect(superseded).rejects.toMatchObject({ name: "AbortError" });
  await tick();
  expect(a.manifest).toBe(final);
  expect(unload).toHaveBeenCalledWith("replace-slow");
});

it.each([
  [{ pageId: "missing" }, "Unknown atlas page"],
  [{ x: -1 }, "Invalid atlas rectangle"],
  [{ width: Infinity }, "Invalid atlas rectangle"],
  [{ duration: 0 }, "Invalid atlas frame duration"],
  [{ duration: NaN }, "Invalid atlas frame duration"],
  [{ pivot: { x: Infinity, y: 3 } }, "Invalid atlas pivot"],
  [{ anchors: { hand: { x: 0, y: NaN } } }, "Invalid atlas anchors"],
] satisfies [Partial<AtlasFrame>, string][])("rejects malformed frame metadata %j before loading pages", async (changes, error) => {
  const load = vi.spyOn(textureAssets, "load");
  const manifest = atlasOf(["invalid-frame"]);
  Object.assign(manifest.frames.frame0, changes);
  await expect(loader().load(manifest)).rejects.toThrow(error);
  expect(load).not.toHaveBeenCalled();
});

it("rejects broken clip references and nonfinite clip durations", async () => {
  const load = vi.spyOn(textureAssets, "load");
  const manifest = atlasOf(["invalid-clip"]);
  manifest.clips!.idle = ["toString"];
  const a = loader();
  await expect(a.load(manifest)).rejects.toThrow("Unknown frame in atlas clip idle");
  manifest.clips!.idle = ["frame0"];
  manifest.clipMetadata = { idle: { duration: Infinity, loop: true } };
  await expect(a.load(manifest)).rejects.toThrow("Invalid atlas clip metadata duration");
  expect(load).not.toHaveBeenCalled();
});

it("retries failed manifest requests and versions the manifest and page URLs", async () => {
  vi.stubGlobal("document", { baseURI: "https://atlas.test/game/" });
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ pages: { page0: "./sheet.png?format=custom" }, frames: atlasOf(["unused"]).frames }));
  vi.stubGlobal("fetch", fetch);
  const load = vi.spyOn(textureAssets, "load").mockResolvedValue(page());
  vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
  const a = loader();

  await expect(a.loadUrl("pack/manifest.json", "sha")).rejects.toThrow("Atlas could not load");
  expect(a.manifest).toBeUndefined();
  await a.loadUrl("pack/manifest.json", "sha");

  expect(fetch.mock.calls).toEqual(Array.from({ length: 2 }, () => ["https://atlas.test/game/pack/manifest.json?v=sha", { signal: expect.any(AbortSignal) }]));
  expect(load).toHaveBeenCalledWith("https://atlas.test/game/pack/sheet.png?format=custom&v=sha");
});

it("resets a missing clip's visual state while preserving marker progress", () => {
  const player = new ClipPlayer();
  const clip = { frames: [{
    texture: Texture.WHITE, pivot: { x: 8, y: 3 }, trim: { x: 2, y: 1 },
    anchors: { hand: { x: 4, y: 3 } }, markers: ["start"],
  }] };
  player.sprite.scale.set(2, 3);
  expect(player.sample(clip, 0, "run", true)).toEqual(["start"]);
  expect(player.sprite.pivot.x).toBe(6);
  expect(player.sprite.scale.x).toBe(-2);
  expect(player.sample({ frames: [] }, 0.5, "run")).toEqual([]);
  expect(player.sprite.texture).toBe(Texture.EMPTY);
  expect(player.sampledAnchors).toBeUndefined();
  expect(player.sampledPivot).toEqual({ x: 0, y: 0 });
  expect([player.sprite.pivot.x, player.sprite.pivot.y]).toEqual([0, 0]);
  expect(player.sample(clip, 0.5, "run")).toEqual([]);
  expect([player.sprite.scale.x, player.sprite.scale.y]).toEqual([2, 3]);
  expect(player.sample(clip, 0, "next run")).toEqual(["start"]);
  player.sprite.destroy();
});

it("frees hung slots and isolates a retry from the late Pixi cache entry", async () => {
  vi.useFakeTimers();
  try {
    const stalled = deferred<Texture>();
    const load = vi.spyOn(textureAssets, "load").mockReturnValue(stalled.promise);
    const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
    const a = loader();
    const urls = ["slow.png?v=1", "b.png", "c.png", "d.png"];
    const failed = expect(a.load(atlasOf(urls))).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(0);
    load.mockImplementation(async () => page());
    const queued = loader().load(atlasOf(["queued.png"]));
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all([failed, queued]);
    await a.load(atlasOf([urls[0]]));
    expect(load).toHaveBeenCalledWith(expect.stringMatching(/^slow\.png\?v=1&atlasRetry=\d+$/));
    stalled.resolve(page());
    await vi.advanceTimersByTimeAsync(0);
    expect(unload).toHaveBeenCalledWith(urls[0]);
    expect(unload).toHaveBeenCalledTimes(4);
    expect(a.texture("frame0").destroyed).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a late decoder alias alive until the replacement releases the source", async () => {
  vi.useFakeTimers();
  try {
    const slow = deferred<Texture>();
    const shared = page();
    vi.spyOn(textureAssets, "load").mockReturnValueOnce(slow.promise).mockResolvedValue(shared);
    const unload = vi.spyOn(Assets, "unload").mockResolvedValue(undefined);
    const a = loader();
    const manifest = atlasOf(["alias.png"]);
    const failed = expect(a.load(manifest)).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    await a.load(manifest);
    slow.resolve(shared);
    await vi.advanceTimersByTimeAsync(0);
    expect(unload).not.toHaveBeenCalled();
    a.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(unload).toHaveBeenCalledTimes(2);
    expect(unload).toHaveBeenCalledWith("alias.png");
    expect(unload).toHaveBeenCalledWith(expect.stringMatching(/^alias\.png\?atlasRetry=/));
  } finally {
    vi.useRealTimers();
  }
});
