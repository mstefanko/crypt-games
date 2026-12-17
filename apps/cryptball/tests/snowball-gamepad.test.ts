import { afterEach, expect, it, vi } from "vitest";
import { SnowballGamepad } from "../src/snowball-gamepad";

afterEach(() => vi.unstubAllGlobals());

it("samples movement, aim and action edges and requires a neutral controller after suspension", () => {
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  vi.stubGlobal("navigator", {getGamepads: () => [{connected: true, mapping: "standard", id: "controller", index: 0, axes: [.05, -.8, .6, 0], buttons}]});
  const pad = new SnowballGamepad();
  expect(pad.sample()).toMatchObject({ move: {x: 0, y: -.8}, aim: {x: .6, y: 0} });
  for (const i of [0, 1, 2, 4, 5]) buttons[i].pressed = true;
  expect(pad.sample()).toMatchObject({strikePressed: true, strikeHeld: true, duckHeld: true, slide: true, pack: true});
  expect(pad.sample()).toMatchObject({strikePressed: false, strikeHeld: true, duckHeld: true, slide: false, pack: false});
  buttons[0].pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: true, duckHeld: true, slide: false});
  pad.reset();
  expect(pad.sample()).toMatchObject({ move: { x: 0, y: -.8 }, aim: { x: .6, y: 0 },
    strikePressed: false, strikeReleased: false, duckHeld: false, slide: false, pack: false });
  for (const button of buttons) button.pressed = false;
  expect(pad.sample()).toMatchObject({strikeReleased: false, duckHeld: false, pack: false});
});

it.each([0, 2, 4, 5])("disconnect with button %i cancels only an unfinished throw", (button) => {
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const controller = {index: 0, connected: true, mapping: "standard", id: "controller", axes: [0, 0, 0, 0], buttons};
  vi.stubGlobal("navigator", {getGamepads: () => [controller]});
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[button].pressed = true;
  expect(pad.sample()?.cancel).toBe(false);
  controller.connected = false;
  const disconnected = pad.sample();
  expect(disconnected).toMatchObject({lost: true, cancel: button === 0, strikeReleased: false, strikeHeld: false});
  expect(pad.sample()).toBeUndefined();
});

it("holds L3 for sprint and clears it on loss and suspension", () => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  const controller = { index: 0, connected: true, mapping: "standard", id: "controller", axes: [0, 0, 0, 0], buttons };
  vi.stubGlobal("navigator", { getGamepads: () => [controller] });
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[10].pressed = true;
  for (let i = 0; i < 2; i++)
    expect(pad.sample()).toMatchObject({ sprintHeld: true, slide: false });
  pad.suspend();
  expect(pad.sample()?.sprintHeld).toBe(false);
  buttons[10].pressed = false;
  pad.sample();
  buttons[10].pressed = true;
  expect(pad.sample()?.sprintHeld).toBe(true);
  controller.connected = false;
  expect(pad.sample()).toMatchObject({ lost: true, sprintHeld: false, cancel: false });
});

it("uses LB only for crouch and RB only for the dive edge", () => {
  const pad = new SnowballGamepad();
  const buttons = Array.from({ length: 6 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal("navigator", { getGamepads: () => [{ buttons, axes: [], mapping: "standard", connected: true, index: 0, id: "controller" }] });
  pad.sample();
  buttons[4].pressed = true;
  expect(pad.sample()).toMatchObject({ duckHeld: true, slide: false });
  buttons[4].pressed = false;
  buttons[5].pressed = true;
  expect(pad.sample()).toMatchObject({ duckHeld: false, slide: true });
  expect(pad.sample()).toMatchObject({ duckHeld: false, slide: false });
  vi.unstubAllGlobals();
});

it("uses RT analog hysteresis and emits one primary edge across overlapping A and RT", () => {
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal("navigator", { getGamepads: () => [{ connected: true, mapping: "standard", index: 0, id: "controller", axes: [], buttons }] });
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[7].value = 0.51;
  expect(pad.sample()?.strikePressed).toBe(false);
  buttons[7].value = 0.58;
  expect(pad.sample()).toMatchObject({ strikePressed: true, strikeHeld: true });
  buttons[0].pressed = true;
  buttons[7].value = 0.42;
  expect(pad.sample()).toMatchObject({ strikePressed: false, strikeReleased: false, strikeHeld: true });
  buttons[0].pressed = false;
  expect(pad.sample()).toMatchObject({ strikeReleased: false, strikeHeld: true });
  buttons[7].value = 0.39;
  expect(pad.sample()).toMatchObject({ strikeReleased: true, strikeHeld: false });
  expect(pad.sample()?.strikeReleased).toBe(false);
});

it("cancels an RT hold on same-slot replacement and re-arms after the replacement goes neutral", () => {
  const makePad = (id: string) => ({
    id, index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })),
  });
  let controller = makePad("first");
  vi.stubGlobal("navigator", { getGamepads: () => [controller] });
  const pad = new SnowballGamepad();
  pad.sample();
  controller.buttons[7].value = 0.9;
  expect(pad.sample()?.strikePressed).toBe(true);
  controller = makePad("replacement");
  controller.buttons[7].value = 0.42;
  expect(pad.sample()).toMatchObject({ lost: true, cancel: true, strikeReleased: false });
  expect(pad.sample()).toMatchObject({ strikeHeld: false, strikePressed: false, strikeReleased: false });
  controller.buttons[7].value = 0.2;
  expect(pad.sample()).toMatchObject({ strikePressed: false, strikeReleased: false, strikeHeld: false });
  controller.buttons[7].value = 0.9;
  expect(pad.sample()?.strikePressed).toBe(true);
  controller.connected = false;
  expect(pad.sample()).toMatchObject({ lost: true, cancel: true, strikeReleased: false });
});

it("maps Y to a one-shot practice fake trigger", () => {
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal("navigator", { getGamepads: () => [{ connected: true, mapping: "standard", index: 0, id: "controller", axes: [], buttons }] });
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[3].pressed = true;
  expect(pad.sample()).toMatchObject({ fake: true, strikePressed: false, slide: false });
  expect(pad.sample()?.fake).toBe(false);
});

it.each([false, true])("handles controller denial with an active throw: %s", (holding) => {
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  const controller = { connected: true, mapping: "standard", index: 0, id: "controller", axes: [], buttons };
  let denied = !holding;
  const getGamepads = vi.fn(() => {
    if (denied) throw new DOMException("Controller access blocked", "SecurityError");
    return [controller];
  });
  vi.stubGlobal("navigator", { getGamepads });
  const pad = new SnowballGamepad();
  if (holding) {
    pad.sample();
    buttons[7].value = 0.9;
    expect(pad.sample()?.strikePressed).toBe(true);
    denied = true;
  }
  const firstFailure = pad.sample();
  if (holding) expect(firstFailure).toMatchObject({ lost: true, cancel: true, strikeReleased: false });
  else expect(firstFailure).toBeUndefined();
  const calls = getGamepads.mock.calls.length;
  expect(pad.sample()).toBeUndefined();
  expect(getGamepads).toHaveBeenCalledTimes(calls);

  denied = false;
  buttons[7].value = 0.9;
  pad.reset();
  expect(pad.sample()).toMatchObject({ strikeHeld: false, strikeReleased: false });
  buttons[7].value = 0;
  pad.sample();
  buttons[7].value = 0.9;
  expect(pad.sample()?.strikePressed).toBe(true);
});

it.each(["axis", "button"])("treats a malformed controller %s as loss without releasing a charge", (control) => {
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  const axes = [0, 0, 0, 0];
  const controller = { connected: true, mapping: "standard", index: 0, id: "controller", axes, buttons };
  const getGamepads = vi.fn(() => [controller]);
  vi.stubGlobal("navigator", { getGamepads });
  const pad = new SnowballGamepad();
  pad.sample();
  buttons[7].value = .8;
  expect(pad.sample()?.strikePressed).toBe(true);
  if (control === "axis") axes[2] = NaN;
  else buttons[7].value = Infinity;
  expect(pad.sample()).toMatchObject({ lost: true, cancel: true, strikeReleased: false });
  pad.suspend();
  expect(pad.sample()).toBeUndefined();
  expect(getGamepads).toHaveBeenCalledTimes(3);
});

it("maps LT to Slide with hysteresis and rearms both LT and B from neutral", () => {
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
  vi.stubGlobal("navigator", { getGamepads: () => [{ connected: true, mapping: "standard", index: 0, id: "controller", axes: [], buttons }] });
  const pad = new SnowballGamepad();
  buttons[6].value = 0.5;
  expect(pad.sample()?.skid).toBe(false);
  buttons[6].value = 0.7;
  buttons[1].pressed = true;
  expect(pad.sample()).toMatchObject({ skid: false, jump: false });
  buttons[1].pressed = false;
  buttons[6].value = 0.39;
  pad.sample();
  buttons[6].value = 0.56;
  buttons[1].pressed = true;
  expect(pad.sample()).toMatchObject({ skid: true, jump: true, strikePressed: false });
  buttons[6].value = 0.42;
  expect(pad.sample()).toMatchObject({ skid: false, jump: false });
  buttons[6].value = 0.56;
  expect(pad.sample()?.skid).toBe(false);
  buttons[6].value = 0.39;
  pad.sample();
  buttons[6].value = 0.56;
  expect(pad.sample()?.skid).toBe(true);
});
