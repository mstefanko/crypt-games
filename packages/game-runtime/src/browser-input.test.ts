import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserInput } from "./input.ts";

function setup(getGamepads: () => (Gamepad | null)[] = () => []) {
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("navigator", { getGamepads });
  const input = new BrowserInput(
    { querySelectorAll: () => [] } as unknown as HTMLElement,
    () => {},
  );
  const key = (
    type: string,
    code: string,
    modifiers: Record<string, boolean> = {},
  ) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      code,
      repeat: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      ...modifiers,
    });
    events.dispatchEvent(event);
    return event;
  };
  return { input, key };
}
afterEach(() => vi.unstubAllGlobals());
describe("browser device boundaries", () => {
  it("preserves browser shortcuts and cancels a held key when Command suppresses its keyup", () => {
    const { input, key } = setup();
    key("keydown", "KeyX");
    input.queue.consume();
    expect(key("keydown", "MetaLeft", { metaKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(key("keydown", "KeyC", { metaKey: true }).defaultPrevented).toBe(
      false,
    );
    const frame = input.queue.consume().slots[0];
    expect(frame.held.attack).toBe(false);
    expect(frame.held.heavy).toBe(false);
    expect(frame.edges).toEqual([{ action: "attack", kind: "cancel" }]);
    key("keyup", "MetaLeft");
    expect(input.queue.consume().slots[0].held.attack).toBe(false);
    input.dispose();
  });
  it("ignores Control and Alt chords without preventing their native action", () => {
    const { input, key } = setup();
    for (const modifier of ["ctrlKey", "altKey"]) {
      expect(
        key("keydown", "KeyX", { [modifier]: true }).defaultPrevented,
      ).toBe(false);
    }
    expect(input.queue.consume().slots[0].edges).toEqual([]);
    input.dispose();
  });
  it("reports controller permission failure once and keeps keyboard input available", () => {
    const denied = vi.fn(() => {
      throw new Error("Permissions Policy denies gamepad");
    });
    const { input, key } = setup(denied);
    expect(() => input.poll()).toThrow("Gamepad input unavailable");
    input.poll();
    input.poll();
    expect(denied).toHaveBeenCalledTimes(1);
    key("keydown", "ArrowRight");
    expect(input.queue.consume().slots[0].held.right).toBe(true);
    input.dispose();
  });
});

it("cancels a lost pad once while preserving keyboard holds", () => {
  const axes = [0];
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { connected: true, id: "legacy", index: 0, mapping: "", axes, buttons } as unknown as Gamepad;
  const getGamepads = vi.fn(() => [pad]);
  const { input, key } = setup(getGamepads);
  input.poll();
  buttons[2].pressed = true;
  input.poll();
  key("keydown", "KeyC");
  input.queue.consume();

  axes[0] = Infinity;
  expect(() => input.poll()).toThrow("Invalid controller axis");
  expect(input.queue.consume().slots[0]).toMatchObject({
    held: { attack: false, heavy: true },
    edges: [{ action: "attack", kind: "cancel" }],
  });
  input.poll();
  expect(getGamepads).toHaveBeenCalledTimes(3);
  expect(input.queue.consume().slots[0].edges).toEqual([]);
  input.dispose();
});

it("cancels lost pointer capture once and releases remaining capture on idempotent disposal", () => {
  class TouchButton extends EventTarget {
    dataset = { action: "attack" };
    captured = new Set<number>();
    hasPointerCapture(id: number) { return this.captured.has(id); }
    setPointerCapture(id: number) { this.captured.add(id); }
    releasePointerCapture = vi.fn((id: number) => {
      this.captured.delete(id);
      this.dispatchEvent(Object.assign(new Event("lostpointercapture"), { pointerId: id }));
    });
  }
  vi.stubGlobal("window", new EventTarget());
  const button = new TouchButton();
  const input = new BrowserInput({ querySelectorAll: () => [button] } as unknown as HTMLElement, () => {});
  const pointer = (type: string, pointerId: number) =>
    button.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId }));

  pointer("pointerdown", 1);
  input.queue.consume();
  button.releasePointerCapture(1);
  pointer("pointerup", 1);
  expect(input.queue.consume().slots[0].edges).toEqual([{ action: "attack", kind: "cancel" }]);

  pointer("pointerdown", 2);
  input.queue.consume();
  input.dispose();
  input.dispose();
  expect(button.releasePointerCapture.mock.calls).toEqual([[1], [2]]);
  expect(input.queue.consume().slots[0].edges.filter(({ action }) => action === "attack")).toEqual([
    { action: "attack", kind: "cancel" },
  ]);
});
