import { expect, it, vi } from "vitest";
import {
  PresentationQueue,
  validatePresentationQueueSnapshot,
} from "../../../packages/game-runtime/src/presentation/event-queue.ts";

it.each(["update", "fastForward"] as const)(
  "retains events created during %s in lane order",
  (method) => {
    const queue = new PresentationQueue();
    const order: string[] = [];
    queue.enqueue({
      id: "first",
      blocking: true,
      duration: 2,
      run() {
        order.push("first");
        expect(queue.enqueue({ id: "new", run: () => order.push("new") })).toBe(
          true,
        );
        queue.update(10);
        queue.fastForward();
      },
    });
    queue.enqueue({ id: "second", run: () => order.push("second") });
    queue.enqueue({
      id: "other",
      lane: "other",
      run: () => order.push("other"),
    });

    if (method === "update") {
      queue.update(1);
      expect(order).toEqual(["first", "other"]);
      expect(queue.snapshot().pending.map(({ id }) => id)).toEqual([
        "first",
        "second",
        "new",
      ]);
      queue.update(1);
      expect(order).toEqual(["first", "other", "second", "new"]);
    } else {
      queue.fastForward("main");
      expect(order).toEqual(["first", "second"]);
      expect(queue.snapshot().pending.map(({ id }) => id)).toEqual([
        "other",
        "new",
      ]);
      queue.fastForward();
      expect(order).toEqual(["first", "second", "other", "new"]);
    }
  },
);

it.each(["update", "fastForward"] as const)(
  "cancels detached work once when clearing during %s",
  (method) => {
    const queue = new PresentationQueue(2);
    const ease = vi.fn(),
      secondRun = vi.fn(),
      secondCancel = vi.fn(),
      newRun = vi.fn();
    const firstCancel = vi.fn(() => {
      queue.clear();
    });
    queue.enqueue({
      id: "first",
      run() {
        expect(queue.enqueue({ id: "overflow" })).toBe(false);
        queue.clear();
        expect(queue.enqueue({ id: "new", run: newRun })).toBe(true);
      },
      ease,
      cancel: firstCancel,
    });
    queue.enqueue({ id: "second", run: secondRun, cancel: secondCancel });

    if (method === "update") queue.update(1);
    else queue.fastForward();
    expect(firstCancel).toHaveBeenCalledOnce();
    expect(secondCancel).toHaveBeenCalledOnce();
    expect(secondRun).not.toHaveBeenCalled();
    expect(ease).not.toHaveBeenCalled();
    expect(newRun).not.toHaveBeenCalled();
    queue.update(1);
    expect(newRun).toHaveBeenCalledOnce();
  },
);

it("changes epoch before cancel callbacks enqueue replacement work", () => {
  const queue = new PresentationQueue();
  const oldCancel = vi.fn();
  const replacement = vi.fn();
  queue.enqueue({
    id: "first",
    epoch: 0,
    condition() {
      queue.cancelEpoch(2);
      return true;
    },
    cancel() {
      expect(queue.enqueue({ id: "stale", epoch: 0 })).toBe(false);
      expect(queue.enqueue({ id: "first", epoch: 2, run: replacement })).toBe(
        true,
      );
    },
  });
  queue.enqueue({ id: "second", epoch: 0, cancel: oldCancel });
  queue.update(1);
  expect(oldCancel).toHaveBeenCalledOnce();
  expect(replacement).not.toHaveBeenCalled();
  expect(queue.snapshot().epoch).toBe(2);
  queue.fastForward();
  expect(replacement).toHaveBeenCalledOnce();
});

it("restores effective delay and duration at 2× with the same completion phase", () => {
  const uninterrupted = new PresentationQueue();
  const restored = new PresentationQueue();
  const left = vi.fn(),
    right = vi.fn(),
    run = vi.fn();
  const descriptor = { id: "reveal", delay: 0.5, duration: 1, run };
  uninterrupted.enqueue({ ...descriptor, ease: left }, 2);
  uninterrupted.update(0.5);
  const saved = validatePresentationQueueSnapshot(
    JSON.parse(JSON.stringify(uninterrupted.snapshot())),
  );
  expect(saved.pending).toEqual([
    {
      id: "reveal",
      time: 0.5,
      started: true,
      timing: { delay: 0.25, duration: 0.5 },
    },
  ]);
  restored.restore(saved, [{ ...descriptor, ease: right }]);
  uninterrupted.update(0.125);
  restored.update(0.125);
  expect(right).toHaveBeenLastCalledWith(0.75);
  expect(right.mock.lastCall).toEqual(left.mock.lastCall);
  uninterrupted.update(0.125);
  restored.update(0.125);
  expect(restored.snapshot()).toEqual(uninterrupted.snapshot());
  expect(restored.snapshot().pending).toEqual([]);
  expect(run).toHaveBeenCalledOnce();
});

it("keeps default-speed snapshots compatible and rejects invalid timing before changing state", () => {
  const queue = new PresentationQueue();
  const run = vi.fn();
  const descriptor = { id: "old", delay: 1, duration: 1, run };
  expect(queue.enqueue(descriptor, Infinity)).toBe(false);
  expect(queue.enqueue({ ...descriptor, delay: NaN })).toBe(false);
  expect(queue.enqueue(descriptor)).toBe(true);
  queue.update(0.5);
  const legacy = {
    epoch: 0,
    paused: [],
    seen: ["old"],
    pending: [{ id: "old", time: 0.5, started: false }],
  };
  expect(queue.snapshot()).toEqual(legacy);
  queue.restore(legacy, [descriptor]);
  const invalid = {
    ...legacy,
    pending: [{ ...legacy.pending[0], timing: { delay: 0, duration: -1 } }],
  };
  expect(() => queue.restore(invalid, [descriptor])).toThrow(
    "Invalid presentation queue checkpoint",
  );
  queue.update(NaN);
  expect(queue.snapshot()).toEqual(legacy);
  queue.update(0.5);
  expect(run).toHaveBeenCalledOnce();
});
