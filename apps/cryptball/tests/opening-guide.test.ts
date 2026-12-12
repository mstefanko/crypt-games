import { describe, expect, it } from "vitest";
import { openingPlacement, snowballHints } from "../src/opening-guide";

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

it("teaches tap and charge, controller trigger and the swapped touch halves", () => {
  expect(snowballHints("gamepad", false)).toContainEqual(["Tap to throw. Hold and release for speed.", "A", "RT"]);
  expect(snowballHints("gamepad", false)).toContainEqual(["Press as you stop to pack", "A", "RT", "X"]);
  expect(snowballHints("gamepad", false)).toContainEqual(["Fake while charging", "Y"]);
  expect(snowballHints("keyboard", false)).toContainEqual(["Fake while charging", "F"]);
  expect(snowballHints("touch", true)).toContainEqual(["Drag to run", "Right half"]);
  expect(snowballHints("touch", true)).toContainEqual(["Tap to throw. Hold and release for speed.", "Left half"]);
  expect(snowballHints("touch", true)).toContainEqual(["Hold to crouch behind low cover", "Duck"]);
  expect(snowballHints("touch", true)).toContainEqual(["Tap to dive", "Dive"]);
  expect(snowballHints("touch", true)).toContainEqual(["Fake while charging", "Fake"]);
});
