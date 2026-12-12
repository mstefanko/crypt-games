import { expect, it } from "vitest";
import { sampleAtlasAnimation } from "../presentation/sprites";
import { ClipPlayer, Texture } from "./index";

it("matches Canvas holds at every phase boundary and emits the skipped markers once", () => {
  const frames = [2, 1, 7, 2].map((durationTicks, index) => ({
    id: String(index),
    texture: Texture.WHITE,
    durationTicks,
    duration: durationTicks,
    pivot: { x: 12 + index, y: 30 },
    trim: { x: 4, y: 6 },
    anchors: { hand: { x: 24, y: 20 } },
    markers: [String(index)],
  }));
  const player = new ClipPlayer();
  const clip = { frames };
  const markers: string[] = [];
  for (const tick of [0, 1.99, 2, 2.01, 3, 9.9, 10, 11.99, 12]) {
    markers.push(...player.sample(clip, tick / 12, "held", true));
    const pose = sampleAtlasAnimation(frames, tick, false)!;
    expect(player.sampledPivot).toEqual(pose.pivot);
    expect(player.sampledAnchors).toEqual(pose.anchors);
    expect(player.sprite.pivot.x).toBe(pose.pivot.x - pose.trim.x);
    expect(player.sprite.pivot.y).toBe(pose.pivot.y - pose.trim.y);
    expect(player.sprite.scale.x).toBe(-1);
  }
  expect(markers).toEqual(["0", "1", "2", "3"]);
  expect(player.sample(clip, 1, "another")).toEqual(markers);
  expect(player.sample(clip, 1, "another")).toEqual([]);
  player.sprite.destroy();
});

it("refreshes both time tables when an author retimes a frame in place", () => {
  const frames = [1, 1].map((durationTicks, i) => ({
    id: String(i), texture: Texture.WHITE, durationTicks, duration: durationTicks,
    pivot: { x: i, y: 0 },
  }));
  const player = new ClipPlayer();
  const clip = { frames };
  player.sample(clip, 0.5, "preview");
  expect(player.sampledPivot.x).toBe(1);
  expect(sampleAtlasAnimation(frames, 1)).toBe(frames[1]);
  frames[0].duration = frames[0].durationTicks = 3;
  player.sample(clip, 0.5, "preview");
  expect(player.sampledPivot.x).toBe(0);
  expect(sampleAtlasAnimation(frames, 1)).toBe(frames[0]);
  frames[0].durationTicks = 0;
  expect(sampleAtlasAnimation(frames, 1)).toBeUndefined();
  player.sprite.destroy();
});
