import { describe, expect, it } from "vite-plus/test";

import { Dates } from "../../src/landing/schedule/dates";

const create = () => new Dates("0 9 * * 1", new Date(2026, 5, 22, 9, 0));

describe(Dates, () => {
  it("runs the job once, for the first date that it missed", () => {
    const dates = create();
    dates.pass(true);
    const first = dates.pass(false);
    dates.pass(false);

    expect(dates.catchUp()).toStrictEqual(first);
    expect(dates.passed.map(({ state }) => state)).toStrictEqual(["ran", "ran late", "missed"]);
    expect(dates.place).toBe(1);
    expect(dates.catchUp()).toBeNull();
  });

  it("finds the first missed date after its sheet is gone", () => {
    const dates = create();
    const first = dates.pass(false);
    dates.pass(false);
    dates.keep(1);

    expect(dates.catchUp()).toStrictEqual(first);
    expect(dates.passed.map(({ state }) => state)).toStrictEqual(["missed"]);
    expect(dates.place).toBe(-1);
  });

  it("keeps the first missed date when all sheets show new dates", () => {
    const dates = create();
    dates.pass(true);
    const first = dates.pass(false);
    dates.pass(false);
    dates.turn();
    dates.pass(false);

    expect(dates.catchUp()).toStrictEqual(first);
    expect(dates.passed.map(({ state }) => state)).toStrictEqual(["ran late", "missed"]);
    expect(dates.place).toBe(0);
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
