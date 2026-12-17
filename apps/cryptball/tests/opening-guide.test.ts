import { describe, expect, it } from "vitest";
import { openingPlacement, snowballOpeningHints } from "../src/opening-guide";

describe("multiplayer opening guide placement", () => {
  it("chooses the farther edge even when the player overlaps both card positions", () => {
    const point = { x: 149, y: 235, scale: 1 };
    const countdown = { left: 129, right: 171, top: 48, bottom: 90 };
    const left = { left: 8, right: 142, top: 170, bottom: 255 };
    const right = { left: 158, right: 292, top: 170, bottom: 255 };
    expect(openingPlacement(point, { center: 150, countdown, guide: left, preferredSide: "left" }).guide).toBe("right");
    expect(openingPlacement(point, { center: 150, countdown, guide: right, preferredSide: "right" }).guide).toBe("right");
  });

  it("returns the countdown to center when resized geometry clears the spawn", () => {
    const point = { x: 149, y: 125, scale: 1 };
    const countdown = { left: 129, right: 171, top: 48, bottom: 90 };
    const guide = { left: 158, right: 292, top: 170, bottom: 255 };
    expect(openingPlacement(point, { center: 150, countdown, guide, preferredSide: "right" }).countdown).toBe("right");
    const wider = { ...countdown, left: 229, right: 271 };
    expect(openingPlacement(point, { center: 250, countdown: wider, guide, preferredSide: "right" }).countdown).toBe("center");
  });
});

it("teaches only movement and a quick throw, including the trigger and swapped touch halves", () => {
  expect(snowballOpeningHints("gamepad", false)).toEqual([["to move", "Left stick"], ["to throw", "Tap RT"], ["to sprint", "Hold L3"]]);
  expect(snowballOpeningHints("keyboard", false)).toEqual([["to move", "WASD"], ["to throw", "J / Click"], ["to sprint", "Hold Shift"]]);
  expect(snowballOpeningHints("touch", false)).toEqual([["to move", "Drag left half"], ["to throw", "Tap right half"], ["to sprint", "Outer stick"]]);
  expect(snowballOpeningHints("touch", true)).toEqual([["to move", "Drag right half"], ["to throw", "Tap left half"], ["to sprint", "Outer stick"]]);
});
