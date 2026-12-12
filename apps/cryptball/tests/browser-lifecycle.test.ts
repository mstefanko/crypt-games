import { expect, it, vi } from "vitest";
import { BrowserLifecycle } from "../../../packages/game-runtime/src/session/browser-lifecycle";
import { SnowballGamepad } from "../src/snowball-gamepad";

function fixture(releaseWhileVisible = false, hidden = false) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden });
  const cancelInput = vi.fn(),
    onInputSuspension = vi.fn(),
    onPause = vi.fn();
  const lifecycle = new BrowserLifecycle(
    {
      tick() {},
      frame() {},
      cancelInput,
      onPause,
      onDebt() {},
      onPageExit() {},
      interruptionPolicy: "suspend-input",
      releaseInputWhileVisible: () => releaseWhileVisible,
      onInputSuspension,
    },
    { window, document, requestFrame: () => 1, cancelFrame() {} },
  );
  lifecycle.resume();
  return { window, document, lifecycle, cancelInput, onInputSuspension };
}

it("releases visible blur without suspending, then suspends hidden until focus returns", () => {
  const f = fixture(true);
  f.window.dispatchEvent(new Event("blur"));
  expect(f.cancelInput).toHaveBeenCalledOnce();
  expect(f.lifecycle.inputSuspended).toBe(false);
  expect(f.lifecycle.paused).toBe(false);
  expect(f.onInputSuspension).not.toHaveBeenCalled();
  f.document.hidden = true;
  f.document.dispatchEvent(new Event("visibilitychange"));
  expect(f.lifecycle.inputSuspended).toBe(true);
  f.document.hidden = false;
  f.document.dispatchEvent(new Event("visibilitychange"));
  expect(f.lifecycle.inputSuspended).toBe(true);
  f.window.dispatchEvent(new Event("focus"));
  expect(f.lifecycle.inputSuspended).toBe(false);
  expect(f.onInputSuspension.mock.calls.map(([s]) => s)).toEqual([true, false]);
  f.lifecycle.dispose();
});

it("preserves default blur interruption for existing hosts", () => {
  const f = fixture();
  f.window.dispatchEvent(new Event("blur"));
  expect(f.lifecycle.inputSuspended).toBe(true);
  f.lifecycle.dispose();
});

it("releases visible rotation for opted-in hosts but suspends hidden rotation", () => {
  const f = fixture(true);
  f.window.dispatchEvent(new Event("orientationchange"));
  expect(f.cancelInput).toHaveBeenCalledOnce();
  expect(f.onInputSuspension).not.toHaveBeenCalled();
  expect(f.lifecycle.paused).toBe(false);
  f.document.hidden = true;
  f.window.dispatchEvent(new Event("orientationchange"));
  expect(f.lifecycle.inputSuspended).toBe(true);
  f.lifecycle.dispose();
});

it("keeps the default visible orientation interruption", () => {
  const f = fixture();
  f.window.dispatchEvent(new Event("orientationchange"));
  expect(f.onInputSuspension.mock.calls.map(([s]) => s)).toEqual([true, false]);
  f.lifecycle.dispose();
});

it("reports a visible return when mounted in an already hidden document", () => {
  const f = fixture(true, true);
  expect(f.lifecycle.inputSuspended).toBe(true);
  f.document.hidden = false;
  f.document.dispatchEvent(new Event("visibilitychange"));
  expect(f.onInputSuspension).toHaveBeenCalledWith(false, undefined);
  f.lifecycle.dispose();
});

it("keeps advancing simulation frames when Snowball controller access is denied", () => {
  const pad = new SnowballGamepad(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  const callbacks = new Map<number, FrameRequestCallback>();
  let handle = 0;
  const tick = vi.fn(() => {
    pad.sample();
  });
  const onFrameError = vi.fn();
  const lifecycle = new BrowserLifecycle(
    {
      tick,
      frame(time) {
        lifecycle.advance(time);
        lifecycle.schedule();
      },
      cancelInput() {},
      onPause() {},
      onDebt() {},
      onPageExit() {},
      onFrameError,
    },
    {
      window: new EventTarget(),
      document: Object.assign(new EventTarget(), { hidden: false }),
      requestFrame(callback) {
        callbacks.set(++handle, callback);
        return handle;
      },
      cancelFrame(id) {
        callbacks.delete(id);
      },
    },
  );
  lifecycle.resume();
  lifecycle.schedule();
  for (const time of [0, 17, 34, 51]) {
    const callback = callbacks.get(handle)!;
    callbacks.delete(handle);
    callback(time);
  }
  expect(tick).toHaveBeenCalledTimes(3);
  expect(onFrameError).not.toHaveBeenCalled();
  expect(callbacks.size).toBe(1);
  lifecycle.dispose();
  expect(callbacks.size).toBe(0);
});

it.each(["tick", "render"])(
  "terminates after an unexpected %s exception",
  (phase) => {
    const error = new Error("partially executed frame");
    const window = new EventTarget();
    const cancelInput = vi.fn();
    const onFrameError = vi.fn();
    const tick = vi.fn(() => {
      if (phase === "tick") throw error;
    });
    let callback!: FrameRequestCallback;
    const requestFrame = vi.fn((next: FrameRequestCallback) => {
      callback = next;
      return 1;
    });
    const cancelFrame = vi.fn();
    const lifecycle = new BrowserLifecycle(
      {
        tick,
        cancelInput,
        onFrameError,
        frame(time) {
          lifecycle.schedule();
          lifecycle.advance(time);
          if (phase === "render" && time > 0) throw error;
        },
        onPause() {},
        onDebt() {},
        onPageExit() {},
      },
      {
        window,
        document: Object.assign(new EventTarget(), { hidden: false }),
        requestFrame,
        cancelFrame,
      },
    );
    lifecycle.resume();
    lifecycle.schedule();
    callback(0);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cleanupError = new Error("input unavailable");
    if (phase === "render") cancelInput.mockImplementationOnce(() => { throw cleanupError; });
    try {
      callback(50);
      if (phase === "render") expect(log).toHaveBeenCalledWith(expect.any(String), cleanupError);
    } finally {
      log.mockRestore();
    }
    const stale = callback;
    expect(lifecycle.paused).toBe(true);
    expect(lifecycle.rafOwned).toBe(0);
    expect(cancelFrame).toHaveBeenCalledOnce();
    expect(cancelInput).toHaveBeenCalledExactlyOnceWith("frame-error");
    expect(onFrameError).toHaveBeenCalledExactlyOnceWith(error);
    expect(tick).toHaveBeenCalledTimes(phase === "tick" ? 1 : 3);
    window.dispatchEvent(new Event("blur"));
    lifecycle.resume();
    lifecycle.schedule();
    stale(60);
    lifecycle.dispose();
    lifecycle.dispose();
    expect(lifecycle.paused).toBe(true);
    expect(requestFrame).toHaveBeenCalledTimes(3);
    expect(cancelFrame).toHaveBeenCalledOnce();
    expect(cancelInput).toHaveBeenCalledOnce();
    expect(onFrameError).toHaveBeenCalledOnce();
  },
);
