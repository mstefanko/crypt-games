import { expect, it } from "vitest";
import {
  gamepadButtonAction,
  StandardGamepadReader,
} from "../../../packages/game-runtime/src/gamepad.ts";

it("applies separate stick thresholds and independent hysteresis for multiple triggers", () => {
  const buttons = Array.from({ length: 8 }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  const pad: Gamepad = {
    id: "first",
    index: 1,
    connected: true,
    mapping: "standard",
    axes: [0.15, 0.25],
    buttons,
    timestamp: 0,
    vibrationActuator: {} as GamepadHapticActuator,
  };
  const reader = new StandardGamepadReader({
    source: () => [null, pad],
    deadZones: [0.2, 0.1],
    triggers: [
      { index: 6, press: 0.65, release: 0.45 },
      { index: 7, press: 0.55, release: 0.4 },
    ],
  });
  expect(reader.poll().frames[0]).toMatchObject({ slot: 1, axes: [0, 0.25] });
  buttons[6].value = 0.7;
  buttons[7].value = 0.5;
  let frame = reader.poll().frames[0];
  expect(frame.held).toEqual(new Set([6]));
  expect(gamepadButtonAction(frame, 6, 7)).toEqual({
    held: true,
    pressed: true,
    released: false,
  });
  buttons[6].value = 0.5;
  buttons[7].value = 0.6;
  frame = reader.poll().frames[0];
  expect(frame.held).toEqual(new Set([6, 7]));
  expect(gamepadButtonAction(frame, 6, 7).pressed).toBe(false);
  buttons[6].value = 0.4;
  buttons[7].value = 0.42;
  frame = reader.poll().frames[0];
  expect(frame.held).toEqual(new Set([7]));
  expect(gamepadButtonAction(frame, 6, 7).released).toBe(false);
  buttons[7].value = 0.39;
  expect(gamepadButtonAction(reader.poll().frames[0], 6, 7).released).toBe(
    true,
  );
});
