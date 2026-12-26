import * as fc from "fast-check";
import { assert, describe, expect, it } from "vite-plus/test";

import { calculateBackoffDelay } from "@/shared";

const noJitter = () => 0.5;
const shortest = () => 0;
const longest = () => 1 - Number.EPSILON;

describe(calculateBackoffDelay, () => {
  it("doubles the delay after each failure", () => {
    expect(
      [0, 1, 2, 3, 26].map((failures) => calculateBackoffDelay(noJitter, failures, 1)),
    ).toStrictEqual([1, 2, 4, 8, 67_108_864]);
  });

  it("retries at once when the base interval is zero", () => {
    expect(calculateBackoffDelay(longest, 1024, 0)).toBe(0);
  });

  it("stops at the maximum, or at 24 hours without one", () => {
    expect(calculateBackoffDelay(noJitter, 10, 1000, 60_000)).toBe(60_000);
    expect(calculateBackoffDelay(noJitter, 20, 1000)).toBe(86_400_000);
  });

  it.each([
    { random: shortest, expected: 7500 },
    { random: longest, expected: 12_500 },
  ])("moves a delay of 10 seconds by up to 25%, to $expected ms", ({ random, expected }) => {
    expect(calculateBackoffDelay(random, 0, 10_000)).toBe(expected);
  });

  it("doubles up to the maximum and stays within the jitter range", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1100 }),
        fc.integer({ min: 1, max: 60_000 }),
        fc.integer({ min: 1, max: 86_400_000 }),
        fc.integer({ min: 0, max: 9999 }),
        (failures, base, max, sample) => {
          const delay = calculateBackoffDelay(noJitter, failures, base, max);
          const next = calculateBackoffDelay(noJitter, failures + 1, base, max);
          const jittered = calculateBackoffDelay(() => sample / 10_000, failures, base, max);

          assert.isAtLeast(delay, Math.min(base, max));
          assert.strictEqual(next, Math.min(delay * 2, max));
          assert.isTrue(Number.isInteger(jittered));
          assert.isAtLeast(jittered, Math.round(delay * 0.75));
          assert.isAtMost(jittered, Math.min(max, Math.round(delay * 1.25)));
        },
      ),
      { numRuns: 250 },
    );
  });
});
