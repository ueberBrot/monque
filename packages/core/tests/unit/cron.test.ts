import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { getNextCronDate, validateCronExpression } from "@/shared";
import {
  anyMatcher,
  objectContainingMatcher,
  stringMatchingMatcher,
} from "@tests/setup/matchers.js";

// A Wednesday
const NOW = new Date("2025-01-01T10:30:00.000Z");

describe("cron", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    { expression: "30 9 * * 1", timezone: "UTC", next: "2025-01-06T09:30:00.000Z" },
    { expression: "30 9 * * 1", timezone: "Asia/Tokyo", next: "2025-01-06T00:30:00.000Z" },
    { expression: "@daily", timezone: "UTC", next: "2025-01-02T00:00:00.000Z" },
    { expression: " 0  9 * MAR THU ", timezone: "UTC", next: "2025-03-06T09:00:00.000Z" },
  ])("runs $expression in $timezone at $next", ({ expression, timezone, next }) => {
    expect(getNextCronDate(expression, NOW, timezone)).toStrictEqual(new Date(next));
    expect(() => {
      validateCronExpression(expression);
    }).not.toThrow();
  });

  it.each([
    {
      expression: "30 2 * * *",
      timezone: "Europe/Berlin",
      finishedAt: "2026-10-25T01:05:00.000Z",
      next: "2026-10-26T01:30:00.000Z",
    },
    {
      expression: "30 0 * * *",
      timezone: "America/Havana",
      finishedAt: "2026-11-01T05:05:00.000Z",
      next: "2026-11-02T05:30:00.000Z",
    },
    {
      expression: "0 0 1 11 *",
      timezone: "America/Havana",
      finishedAt: "2026-10-31T12:00:00.000Z",
      next: "2026-11-01T04:00:00.000Z",
    },
    {
      expression: "30 * * * *",
      timezone: "Europe/Berlin",
      finishedAt: "2026-10-25T01:05:00.000Z",
      next: "2026-10-25T01:30:00.000Z",
    },
  ])(
    "runs $expression in $timezone at $next, if a run ends at $finishedAt",
    ({ expression, timezone, finishedAt, next }) => {
      expect(getNextCronDate(expression, new Date(finishedAt), timezone)).toStrictEqual(
        new Date(next),
      );
    },
  );

  it("uses the current time and the timezone of the server by default", () => {
    vi.stubEnv("TZ", "America/New_York");
    const before = Date.now();
    const next = getNextCronDate("0 9 * * *");
    expect(next.getHours()).toBe(9);
    expect(next.getTime() - before).toBeGreaterThan(0);
    expect(next.getTime() - before).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
  });

  it.each([
    "",
    " ",
    "60 * * * *",
    "9 * * 1",
    "* * * * * *",
    "@secondly",
    "H H * * *",
    "H(0-7) 0 * * *",
    "0,H(3-10) * * * *",
    "0H * * * *",
  ])("rejects the expression %j and names it", (expression) => {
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
  });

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
