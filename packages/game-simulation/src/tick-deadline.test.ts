import { checkedIncrement } from "./counters";
import { describe, it, expect } from "vitest";
import {
  armDeadline,
  cancelDeadline,
  deadlineReady,
  remainingTicks,
  secondsToTicks,
} from "@onepage/game-simulation/tick-deadline";
describe("tick deadline contract", () => {
  it("converts every authored centisecond through 60 seconds without floating overshoot", () => {
    for (let cents = 1; cents <= 6000; cents++) {
      // Rational integer oracle avoids repeating the floating implementation.
      expect(secondsToTicks(cents / 100, 60), `centiseconds=${cents}`).toBe(
        Math.ceil((cents * 3) / 5),
      );
    }
    expect(secondsToTicks(4.15, 60)).toBe(249);
    expect(secondsToTicks(1 / 60 + 1e-12, 60)).toBe(2);
    expect(secondsToTicks(1 / 60 - 1e-12, 60)).toBe(1);
    expect(secondsToTicks(Number.MIN_VALUE, 60)).toBe(1);
    expect(secondsToTicks(2 ** 50 + 0.25, 1)).toBe(2 ** 50 + 1);
    expect(secondsToTicks(2 ** 40 + 0.25, 1)).toBe(2 ** 40 + 1);
    expect(() => secondsToTicks(Number.MAX_SAFE_INTEGER, 2)).toThrow();
  });
  it("increments counters independently of scheduling and rejects overflow", () => {
    expect(checkedIncrement(0)).toBe(1);
    expect(checkedIncrement(Number.MAX_SAFE_INTEGER - 1)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    for (const value of [
      -1,
      0.5,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(() => checkedIncrement(value)).toThrow();
  });

  it("inclusive expiry, cancellation and ceiling conversion", () => {
    const d = armDeadline(10, 3);
    expect([12, 13, 14].map((t) => deadlineReady(t, d))).toEqual([
      false,
      true,
      true,
    ]);
    expect(remainingTicks(12, d)).toBe(1);
    expect(deadlineReady(4, armDeadline(4, 0))).toBe(true);
    expect(deadlineReady(20, cancelDeadline())).toBe(false);
    expect(remainingTicks(20, null)).toBe(0);
    expect(secondsToTicks(0.021, 60)).toBe(2);
  });
  it("rejects invalid ticks, rates and arithmetic overflow", () => {
    for (const n of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => armDeadline(n, 1)).toThrow();
    expect(() => armDeadline(Number.MAX_SAFE_INTEGER, 1)).toThrow();
    for (const [s, r] of [
      [-1, 60],
      [1, 0],
      [1, 1.5],
      [Infinity, 60],
      [Number.MAX_VALUE, 60],
    ])
      expect(() => secondsToTicks(s!, r!)).toThrow();
  });
});
