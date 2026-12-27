import { describe, expect, it } from "vite-plus/test";

import { Dates } from "../../src/landing/schedule/dates";

const create = () => new Dates("0 9 * * 1", new Date(2026, 5, 22, 9, 0));

describe(Dates, () => {
  it("runs the job once after missed dates, also if the number of sheets changed", () => {
    const dates = create();
    dates.pass(false);
    dates.pass(false);
    dates.keep(1);

    expect(dates.passed.map(({ state }) => state)).toStrictEqual(["missed"]);
    expect(dates.catchUp()).toBe(2);
    expect(dates.passed.map(({ state }) => state)).toStrictEqual(["ran late"]);
    expect(dates.catchUp()).toBe(0);
  });

  it("goes on after the last date when all sheets show new dates", () => {
    const dates = create();
    dates.pass(true);
    const last = dates.pass(true);
    dates.turn();

    expect(dates.passed).toHaveLength(0);
    expect(dates.next(1)[0].getTime()).toBeGreaterThan(last.getTime());
  });
});
