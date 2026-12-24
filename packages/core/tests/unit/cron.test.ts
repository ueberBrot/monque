import { describe, expect, it } from "vite-plus/test";

import { getNextCronDate, validateCronExpression } from "@/shared";
import {
  anyMatcher,
  objectContainingMatcher,
  stringMatchingMatcher,
} from "@tests/setup/matchers.js";

// A Wednesday
const NOW = new Date("2025-01-01T10:30:00.000Z");

describe("cron", () => {
  it.each([
    { expression: "* * * * *", next: "2025-01-01T10:31:00.000Z" },
    { expression: "*/5 * * * * *", next: "2025-01-01T10:30:05.000Z" },
    { expression: "*/15 * * * *", next: "2025-01-01T10:45:00.000Z" },
    { expression: "0 9-17 * * *", next: "2025-01-01T11:00:00.000Z" },
    { expression: "0 9,12,18 * * *", next: "2025-01-01T12:00:00.000Z" },
    { expression: "30 9 * * 1", next: "2025-01-06T09:30:00.000Z" },
    { expression: "0 12 1 * *", next: "2025-01-01T12:00:00.000Z" },
    { expression: "@daily", next: "2025-01-02T00:00:00.000Z" },
  ])("runs $expression at $next", ({ expression, next }) => {
    expect(getNextCronDate(expression, NOW, "UTC")).toStrictEqual(new Date(next));
    expect(() => {
      validateCronExpression(expression);
    }).not.toThrow();
  });

  it("uses the current time and the timezone of the server by default", () => {
    const before = Date.now();
    const next = getNextCronDate("0 9 * * *");
    expect(next.getHours()).toBe(9);
    expect(next.getTime() - before).toBeGreaterThan(0);
    expect(next.getTime() - before).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
  });

  it.each(["", " ", "\t\n", "invalid", "60 * * * *", "* 25 * * *", "x x x x x"])(
    "rejects the expression %j and names it",
    (expression) => {
      const rejection = objectContainingMatcher({
        expression,
        name: "InvalidCronError",
        message: stringMatchingMatcher(
          /^Invalid cron expression ".*": .+Expected 5-field format: .+Example: "0 9 \* \* 1"/su,
        ),
      });

      expect(() => getNextCronDate(expression)).toThrow(rejection);
      expect(() => {
        validateCronExpression(expression);
      }).toThrow(rejection);
    },
  );

  it.each(["Bad/Zone", "local", "+02:00", "-02:00", ""])("rejects the timezone %j", (timezone) => {
    expect(() => getNextCronDate("0 9 * * *", NOW, timezone)).toThrow(
      objectContainingMatcher({
        name: "InvalidCronError",
        message: stringMatchingMatcher(/^Invalid timezone ".*"\. Expected an IANA timezone/u),
        cause: anyMatcher(RangeError),
      }),
    );
  });
});
