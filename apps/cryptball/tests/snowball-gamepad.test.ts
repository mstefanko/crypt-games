import { afterEach, expect, it, vi } from "vitest";
import { SnowballGamepad } from "../src/snowball-gamepad";

afterEach(() => vi.unstubAllGlobals());

it("samples movement, aim and action edges and requires a neutral controller after suspension", () => {
  const buttons = Array.from({length: 16}, () => ({pressed: false}));
  vi.stubGlobal("navigator", {getGamepads: () => [{connected: true, mapping: "standard", axes: [.05, -.8, .6, 0], buttons}]});
  const pad = new SnowballGamepad();
  expect(pad.sample()).toMatchObject({ move: {x: 0, y: -.8}, aim: {x: .6, y: 0} });
  for (const i of [0, 1, 2, 4, 5]) buttons[i].pressed = true;
  expect(pad.sample()).toMatchObject({strikePressed: true, strikeHeld: true, duckHeld: true, dash: true});
  expect(pad.sample()).toMatchObject({strikePressed: false, strikeHeld: true, duckHeld: true, dash: false});
  buttons[0].pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: true, duckHeld: true});
  pad.reset();
  expect(pad.sample()).toBeUndefined();
  for (const button of buttons) button.pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: false, duckHeld: false});
});

it("cancels a held primary when the active controller disconnects", () => {
  const buttons = Array.from({length: 16}, () => ({pressed: false}));
  const controller = {index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons};
  vi.stubGlobal("navigator", {getGamepads: () => [controller]});
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[0].pressed = true;
  expect(pad.sample()).toMatchObject({strikePressed: true, strikeHeld: true});
  controller.connected = false;
  expect(pad.sample()).toMatchObject({cancel: true, strikeReleased: false, strikeHeld: false});
  expect(pad.sample()).toBeUndefined();
});
