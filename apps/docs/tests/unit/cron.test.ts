import { describe, expect, it } from "vite-plus/test";

import { nextDates } from "../../src/landing/schedule/cron";

const text = (date: Date) =>
  [date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()].join(" ");

describe(nextDates, () => {
  it("finds the Mondays, also in the next month", () => {
    const dates = nextDates("0 9 * * 1", new Date(2026, 5, 22, 9, 0), 3);

    expect(dates.map(text)).toStrictEqual(["6 29 9 0", "7 6 9 0", "7 13 9 0"]);
  });

  it("leaves out the weekend", () => {
    const dates = nextDates("0 8 * * 1-5", new Date(2026, 5, 25, 7, 59), 3);

    expect(dates.map(text)).toStrictEqual(["6 25 8 0", "6 26 8 0", "6 29 8 0"]);
  });

  it("repeats every six hours, also on the next day", () => {
    const dates = nextDates("0 */6 * * *", new Date(2026, 5, 22, 11, 30), 4);

    expect(dates.map(text)).toStrictEqual(["6 22 12 0", "6 22 18 0", "6 23 0 0", "6 23 6 0"]);
  });
});
