import { describe, expect, it, vi } from "vitest";
import { createCryptballSession } from "../sim/session";
import { CourtController, courtPreference, courtView } from "../src/diorama/controller";
import type { CourtFrame, CourtSurface } from "../src/diorama/types";

class Canvas extends EventTarget {
  readonly dataset: Record<string, string> = {};
  readonly style = { width: "950px", height: "565px" };
  readonly ownerDocument = { createElement: () => new Canvas(), defaultView: { devicePixelRatio: 1 } };
  width = 950;
  height = 565;
  parentNode?: Canvas;
  next?: Canvas;
  after(canvas: Canvas) {
    canvas.parentNode = this;
    this.next = canvas;
  }
  remove() {
    if (this.parentNode) this.parentNode.next = undefined;
    this.parentNode = undefined;
  }
  setAttribute() {}
}

const nextMicrotask = async () => { await Promise.resolve(); await Promise.resolve(); };
const view = { x: -25, y: 13, width: 950, height: 565 };
const frame = (sportId: CourtFrame["state"]["sportId"] = "cryptball"): CourtFrame =>
  ({ state: createCryptballSession({ sportId }).observe(), tick: 0, reduced: false, events: [], actors: [], balls: [] });

describe("diorama court lifecycle", () => {
  it("loads only in an eligible match and inserts one underlay after its first successful draw", async () => {
    const canvas = new Canvas();
    canvas.style.width = "1001px";
    canvas.style.height = "595px";
    const surface = { draw: vi.fn(), dispose: vi.fn() };
    const createCourt = vi.fn(async () => surface);
    const load = vi.fn(async () => ({ createCourt }));
    const changed = vi.fn();
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, load);
    controller.select(null, "three");
    controller.select("cryptball", "classic");
    expect(load).not.toHaveBeenCalled();
    controller.select("cryptball", "auto");
    await nextMicrotask();
    expect(canvas.next).toBeUndefined();
    expect(canvas.dataset.courtRenderer).toBe("classic");
    const first = frame();
    controller.draw(first, view);
    expect(canvas.next?.style).toEqual(canvas.style);
    expect(canvas.dataset.courtRenderer).toBe("three");
    expect(surface.draw).toHaveBeenCalledWith(first, view, 1000, 595);
    canvas.width = 407;
    canvas.height = 715;
    canvas.style.width = "402px";
    canvas.style.height = "706px";
    controller.draw(first, view);
    expect(canvas.next?.style).toEqual(canvas.style);
    expect(surface.draw).toHaveBeenLastCalledWith(first, view, 407, 715);
    controller.select("cryptball", "three");
    expect(createCourt).toHaveBeenCalledTimes(1);
    controller.select(null, "three");
    expect(surface.dispose).toHaveBeenCalledTimes(1);
    expect(canvas.next).toBeUndefined();
    expect(canvas.dataset.courtRenderer).toBe("classic");
  });

  it.each([
    [640, 400, 1280, 800, 1, 1280, 800],
    [640, 400, 640, 400, 2, 1280, 800],
    [640, 400, 640, 400, 1, 640, 400],
    [336, 728, 390, 844, 2, 443, 960],
    [800, 500, 1440, 900, 3, 1280, 800],
    [300, 200, 800, 500, 3, 600, 400],
    [500, 400, 300, 250, 1, 500, 400],
    [333, 961, 390, 844, 2, 333, 960],
  ])("uses bounded world pixels for %i×%i Pixi, %i×%i CSS and DPR %i",
    async (width, height, cssWidth, cssHeight, dpr, worldWidth, worldHeight) => {
      const canvas = new Canvas();
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      canvas.ownerDocument.defaultView.devicePixelRatio = dpr;
      const surface = { draw: vi.fn(), dispose: vi.fn() };
      const controller = new CourtController(canvas as unknown as HTMLCanvasElement, vi.fn(), async () =>
        ({ createCourt: async () => surface }));
      controller.select("cryptball", "auto");
      await nextMicrotask();
      const state = frame();
      controller.draw(state, view);
      expect(surface.draw).toHaveBeenCalledExactlyOnceWith(state, view, worldWidth, worldHeight);
      expect(canvas.next?.style).toEqual({ width: `${cssWidth}px`, height: `${cssHeight}px` });
      expect([canvas.width, canvas.height]).toEqual([width, height]);
      controller.dispose();
    });

  it("keeps a failed view retired across title and sport changes until retry or preference change", async () => {
    const canvas = new Canvas();
    const createCourt = vi.fn(async () => ({ draw() {}, dispose() {} }));
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, vi.fn(), async () => ({ createCourt }));
    controller.select("snowball", "auto");
    await nextMicrotask();
    controller.draw(frame("snowball"), view);
    canvas.next!.dispatchEvent(new Event("webglcontextlost"));
    controller.select(null, "auto");
    controller.select("cryptball", "auto");
    await nextMicrotask();
    expect(createCourt).toHaveBeenCalledTimes(1);
    controller.retry();
    await nextMicrotask();
    controller.draw(frame(), view);
    expect(canvas.next).toBeDefined();
    controller.draw(frame("snowball"), view);
    expect(canvas.next).toBeUndefined();
    expect(canvas.dataset.courtRenderer).toBe("classic");
    controller.draw(frame(), view);
    expect(canvas.dataset.courtRenderer).toBe("three");
    controller.noteDebt(10);
    controller.noteDebt(500);
    controller.select("snowball", "auto");
    await nextMicrotask();
    expect(createCourt).toHaveBeenCalledTimes(2);
    controller.select("snowball", "three");
    await nextMicrotask();
    expect(createCourt).toHaveBeenCalledTimes(3);
  });

  it("cancels stale startup and disposes its context before allocating another sport", async () => {
    const canvas = new Canvas();
    const oldSurface = { draw: vi.fn(), dispose: vi.fn() };
    const nextSurface = { draw: vi.fn(), dispose: vi.fn() };
    let finish!: (value: CourtSurface) => void;
    const loading = new Promise<CourtSurface>(resolve => { finish = resolve; });
    const createCourt = vi.fn((_canvas, _sport, signal?: AbortSignal) => {
      if (createCourt.mock.calls.length === 1) return loading;
      expect(oldSurface.dispose).toHaveBeenCalledTimes(1);
      expect(signal?.aborted).toBe(false);
      return Promise.resolve(nextSurface);
    });
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, vi.fn(), async () => ({ createCourt }));
    controller.select("cryptball", "auto");
    await nextMicrotask();
    controller.select("snowball", "auto");
    expect(createCourt).toHaveBeenCalledTimes(1);
    expect(createCourt.mock.calls[0][2]?.aborted).toBe(true);
    finish(oldSurface);
    await nextMicrotask();
    await nextMicrotask();
    controller.draw(frame(), view);
    expect(nextSurface.draw).not.toHaveBeenCalled();
    controller.draw(frame("snowball"), view);
    expect(nextSurface.draw).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it("restores Classic after a draw error and another time after context loss", async () => {
    const canvas = new Canvas();
    const surface = { draw: vi.fn(), dispose: vi.fn() };
    const changed = vi.fn();
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, async () =>
      ({ createCourt: async () => surface }));
    controller.select("cryptball", "three");
    await nextMicrotask();
    surface.draw.mockImplementationOnce(() => { throw Error("draw failed"); });
    controller.draw(frame(), view);
    expect(changed).toHaveBeenLastCalledWith("unavailable");
    expect(canvas.next).toBeUndefined();
    controller.retry();
    await nextMicrotask();
    controller.draw(frame(), view);
    canvas.next?.dispatchEvent(new Event("webglcontextlost"));
    expect(changed).toHaveBeenLastCalledWith("unavailable");
    expect(canvas.dataset.courtRenderer).toBe("classic");
    expect(canvas.next).toBeUndefined();
    expect(surface.dispose).toHaveBeenCalledTimes(2);
  });

  it("falls back after sustained slow frames and excludes paused and warmup frames", async () => {
    const canvas = new Canvas();
    const changed = vi.fn();
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, async () =>
      ({ createCourt: async () => ({ draw() {}, dispose() {} }) }));
    controller.select("cryptball", "auto");
    await nextMicrotask();
    const state = frame();
    for (let i = 0; i < 60; i++) controller.draw(state, view);
    for (let i = 0; i < 19; i++) controller.draw(state, view, i * 40);
    expect(changed).toHaveBeenLastCalledWith("three");
    controller.suspendMeasurement();
    for (let i = 0; i < 44; i++) controller.draw(state, view, 60_000 + i * 40);
    expect(changed).toHaveBeenLastCalledWith("three");
    for (let i = 44; i < 52; i++) controller.draw(state, view, 60_000 + i * 40);
    expect(changed).toHaveBeenLastCalledWith("slow");
    expect(canvas.next).toBeUndefined();
  });

  it("bounds the startup gate and handles repeated frame-debt pauses", async () => {
    const canvas = new Canvas();
    const changed = vi.fn();
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, async () =>
      ({ createCourt: async () => ({ draw() {}, dispose() {} }) }));
    controller.select("cryptball", "auto");
    await nextMicrotask();
    controller.draw(frame(), view);
    for (let i = 0; i < 36; i++) expect(controller.warmed(60, false)).toBe(false);
    expect(changed).toHaveBeenLastCalledWith("slow");
    for (let i = 0; i < 35; i++) expect(controller.warmed(60, false)).toBe(false);
    expect(controller.warmed(60, false)).toBe(true);
    controller.retry();
    await nextMicrotask();
    controller.draw(frame(), view);
    controller.noteDebt(500);
    controller.noteDebt(15000);
    expect(changed).toHaveBeenLastCalledWith("three");
    controller.noteDebt(17000);
    expect(changed).toHaveBeenLastCalledWith("slow");
  });

  it.each(["frames", "warmup", "debt"] as const)("steps down on slow %s before retiring", async trigger => {
    const canvas = new Canvas();
    canvas.width = 640;
    canvas.height = 400;
    canvas.ownerDocument.defaultView.devicePixelRatio = 2;
    const surface = { draw: vi.fn(), dispose: vi.fn() };
    const changed = vi.fn();
    const createCourt = vi.fn(async () => surface);
    const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, async () => ({ createCourt }));
    controller.select("cryptball", "auto");
    await nextMicrotask();
    const state = frame();
    const draw = (sample?: number) => controller.draw(state, view, sample);
    draw();
    expect(surface.draw).toHaveBeenLastCalledWith(state, view, 1280, 800);
    const slow = (at: number) => {
      if (trigger === "frames") {
        for (let i = 0; i < 57; i++) draw(at + i * 40);
        expect(changed).toHaveBeenLastCalledWith("three");
        draw(at + 57 * 40);
      } else if (trigger === "warmup") {
        for (let i = 0; i < 35; i++) expect(controller.warmed(60, false)).toBe(false);
        expect(changed).toHaveBeenLastCalledWith("three");
        expect(controller.warmed(60, false)).toBe(false);
      } else {
        controller.noteDebt(at);
        expect(changed).toHaveBeenLastCalledWith("three");
        controller.noteDebt(at + 500);
      }
    };
    slow(0);
    expect(changed.mock.calls).toEqual([["loading"], ["three"]]);
    expect(createCourt).toHaveBeenCalledTimes(1);
    expect(surface.dispose).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) draw();
    expect(surface.draw).toHaveBeenLastCalledWith(state, view, 640, 400);
    canvas.width = 330;
    canvas.height = 570;
    draw();
    expect(surface.draw).toHaveBeenLastCalledWith(state, view, 330, 570);
    slow(5000);
    expect(changed).toHaveBeenLastCalledWith("slow");
    expect(surface.dispose).toHaveBeenCalledTimes(1);
    controller.retry();
    await nextMicrotask();
    draw();
    expect(changed).toHaveBeenLastCalledWith("three");
    expect(surface.draw).toHaveBeenLastCalledWith(state, view, 556, 960);
    controller.dispose();
  });

  it("bounds a stalled import and permits an immediate retry without an existing context", async () => {
    vi.useFakeTimers();
    try {
      const canvas = new Canvas();
      const changed = vi.fn();
      const load = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(
        { createCourt: async () => ({ draw() {}, dispose() {} }) },
      );
      const controller = new CourtController(canvas as unknown as HTMLCanvasElement, changed, load);
      controller.select("cryptball", "auto");
      await vi.advanceTimersByTimeAsync(8_000);
      expect(changed).toHaveBeenLastCalledWith("unavailable");
      controller.retry();
      await nextMicrotask();
      controller.draw(frame(), view);
      expect(changed).toHaveBeenLastCalledWith("three");
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

it("uses the displayed camera inverse on both corners including zoom and shake", () => {
  const camera = { inverse: (x: number, y: number) => ({ x: (x - 2) / 1.5 + 11, y: (y + 3) / 1.5 - 9 }) };
  expect(courtView(camera, 600, 300)).toEqual({ x: 11 - 2 / 1.5, y: -7, width: 400, height: 200 });
  expect(["auto", "classic", "three", "unknown", null].map(courtPreference))
    .toEqual(["auto", "classic", "three", "auto", "auto"]);
});
