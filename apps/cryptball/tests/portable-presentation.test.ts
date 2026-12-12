import { expect, it } from "vitest";
import {
  boundedBackingScale, clientToPresentedWorld, createClipTimeline, followCameraAxis,
  MonotonicSampleBuffer, sampleClipPhase, sampleClipTime, spriteScale, transformSpriteSocket, trimmedSpritePivot,
} from "../../../packages/game-runtime/src/canvas/index";

it("keeps continuous phase boundaries and ordered marker crossings separate from elapsed time", () => {
  const clip = createClipTimeline([2, 3, 5])!;
  expect(sampleClipPhase(clip, 0)).toEqual({ index: 0, phase: 0, entered: [0] });
  expect(sampleClipPhase(clip, 0.199, 0)).toEqual({ index: 0, phase: 0.199, entered: [] });
  expect(sampleClipPhase(clip, 0.2, 0)).toEqual({ index: 1, phase: 0.2, entered: [1] });
  expect(sampleClipPhase(clip, 1, 0)).toEqual({ index: 2, phase: 1, entered: [1, 2] });
  expect(sampleClipPhase(clip, 0.3, 0.6)?.entered).toEqual([]);
  expect([1.99, 2, 4.99, 5, 10, -0.1].map(at => sampleClipTime(clip, at)))
    .toEqual([0, 1, 1, 2, 0, 2]);
  expect(sampleClipTime(clip, 10, false)).toBe(2);
  expect(sampleClipTime(clip, -1, false)).toBe(0);
  expect(sampleClipTime(clip, NaN)).toBeUndefined();
  for (const invalid of [[], [1, 0], [1, Infinity], [1, -2]]) {
    expect(createClipTimeline(invalid)).toBeUndefined();
  }
});

it("transforming a socket with signed scale is independent of trimming", () => {
  const pivot = { x: 8, y: 16 }, trim = { x: 2, y: 3 }, hand = { x: 20, y: 10 };
  const origin = { x: 40, y: 70 }, scale = spriteScale(2, true);
  expect(trimmedSpritePivot(pivot, trim)).toEqual({ x: 6, y: 13 });
  expect(transformSpriteSocket(hand, pivot, origin, scale)).toEqual({ x: 16, y: 58 });
  expect(transformSpriteSocket(trimmedSpritePivot(hand, trim), trimmedSpritePivot(pivot, trim), origin, scale))
    .toEqual({ x: 16, y: 58 });
});

it("maps input through the presented frame when a resize changes the CSS bounds", () => {
  const camera = { x: 50, y: 70, zoom: 2, offsetX: 5, offsetY: -5, width: 800, height: 400 };
  const bounds = { left: 20, top: 10, width: 400, height: 800 };
  expect(clientToPresentedWorld(camera, bounds, { x: 122.5, y: 200 })).toEqual({ x: 150, y: 120 });
  expect(clientToPresentedWorld(camera, { ...bounds, height: 0 }, { x: 1, y: 1 })).toBeNull();
  expect(followCameraAxis(40, 31, 10, 0, 100)).toBe(31);
  expect(followCameraAxis(40, 29, 10, 0, 100)).toBe(30);
  expect(followCameraAxis(60, undefined, 10, 0, 50)).toBe(50);
  expect(boundedBackingScale(390, 844, 3, 4096, 4096, 8388608)).toBe(3);
  expect(boundedBackingScale(3840, 2160, 3, 4096, 4096, 8388608)).toBeCloseTo(1.0057, 4);
});

it("bounds authoritative history, holds on underrun and resets the cursor only on request", () => {
  const buffer = new MonotonicSampleBuffer<string>(3);
  expect(buffer.read(0)).toBeUndefined();
  for (const time of [0, 25, 75, 100]) expect(buffer.push(time, String(time))).toBe(true);
  expect(buffer.push(30, "late")).toBe(false);
  expect(buffer.read(0)?.previous).toBe("25");
  expect(buffer.read(50)).toMatchObject({ time: 50, previous: "25", next: "75", blend: 0.5 });
  expect(buffer.read(40)?.time).toBe(50);
  expect(buffer.read(110)).toMatchObject({ time: 100, underrun: true, caughtUp: true });
  expect(buffer.push(100, "updated")).toBe(true);
  expect(buffer.read(40)?.next).toBe("updated");
  buffer.reset();
  buffer.push(0, "new epoch");
  expect(buffer.read(40)?.time).toBe(0);
});
