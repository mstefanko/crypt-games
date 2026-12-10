import { afterEach, expect, it, vi } from "vitest";
import { SnowballGamepad } from "../src/snowball-gamepad";

afterEach(() => vi.unstubAllGlobals());

it("samples movement, aim and action edges and requires a neutral controller after suspension", () => {
  const buttons = Array.from({length: 16}, () => ({pressed: false}));
  vi.stubGlobal("navigator", {getGamepads: () => [{connected: true, mapping: "standard", axes: [.05, -.8, .6, 0], buttons}]});
  const pad = new SnowballGamepad();
  expect(pad.sample()).toMatchObject({ move: {x: 0, y: -.8}, aim: {x: .6, y: 0} });
  for (const i of [0, 1, 2, 4, 5]) buttons[i].pressed = true;
  expect(pad.sample()).toMatchObject({strikePressed: true, strikeHeld: true, duckHeld: true, slide: true, pack: true});
  expect(pad.sample()).toMatchObject({strikePressed: false, strikeHeld: true, duckHeld: true, slide: false, pack: false});
  buttons[0].pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: true, duckHeld: true, slide: false});
  pad.reset();
  expect(pad.sample()).toBeUndefined();
  for (const button of buttons) button.pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: false, duckHeld: false, pack: false});
});

it.each([0, 2, 4, 5])("disconnect with button %i cancels only an unfinished throw", (button) => {
  const buttons = Array.from({length: 16}, () => ({pressed: false}));
  const controller = {index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons};
  vi.stubGlobal("navigator", {getGamepads: () => [controller]});
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[button].pressed = true;
  expect(pad.sample()?.cancel).toBe(false);
  controller.connected = false;
  const disconnected = pad.sample();
  if (button === 0) expect(disconnected).toMatchObject({cancel: true, strikeReleased: false, strikeHeld: false});
  else expect(disconnected).toBeUndefined();
  expect(pad.sample()).toBeUndefined();
});

it("uses LB only for crouch and RB only for the dive edge", () => {
  const pad = new SnowballGamepad();
  const buttons = Array.from({ length: 6 }, () => ({ pressed: false }));
  vi.stubGlobal("navigator", { getGamepads: () => [{ buttons, axes: [], mapping: "standard", connected: true, index: 0 }] });
  pad.sample();
  buttons[4].pressed = true;
  expect(pad.sample()).toMatchObject({ duckHeld: true, slide: false });
  buttons[4].pressed = false;
  buttons[5].pressed = true;
  expect(pad.sample()).toMatchObject({ duckHeld: false, slide: true });
  expect(pad.sample()).toMatchObject({ duckHeld: false, slide: false });
  vi.unstubAllGlobals();
});
