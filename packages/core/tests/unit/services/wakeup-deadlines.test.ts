import { describe, expect, it } from "vite-plus/test";

import { WakeupDeadlines } from "@/scheduler/services/wakeup-deadlines.js";

const LIMIT = 1024;

describe(WakeupDeadlines, () => {
  it("takes every deadline that is due, including the current time", () => {
    const deadlines = new WakeupDeadlines();
    deadlines.add(300, "late");
    deadlines.add(100, "early");
    deadlines.add(200, "now");
    expect(deadlines.next).toBe(100);
    expect(deadlines.takeDue(200)).toStrictEqual(new Set(["early", "now"]));
    expect(deadlines.next).toBe(300);
  });

  it("asks for a full poll only while too many names wait", () => {
    const deadlines = new WakeupDeadlines();

    for (let index = 0; index < LIMIT; index += 1) {
      deadlines.add(100, `worker-${index}`);
    }

    deadlines.add(200, "one-too-many");
    expect(deadlines.takeDue(100)?.size).toBe(LIMIT);
    deadlines.add(300, "email");
    expect(deadlines.takeDue(200)).toBeUndefined();
    expect(deadlines.takeDue(300)).toStrictEqual(new Set(["email"]));
  });

  it("does not count the names of a deadline that needs a full poll", () => {
    const deadlines = new WakeupDeadlines();

    for (let index = 0; index <= LIMIT; index += 1) {
      deadlines.add(100, `worker-${index}`);
    }

    deadlines.add(200, "email");
    expect(deadlines.takeDue(100)).toBeUndefined();
    expect(deadlines.takeDue(200)).toStrictEqual(new Set(["email"]));
  });

  it("keeps the earliest deadlines, and forgets the names of the dropped ones", () => {
    const deadlines = new WakeupDeadlines();

    for (let time = LIMIT * 4; time > 0; time -= 1) {
      deadlines.add(time, "email");
      deadlines.add(LIMIT * 5, "sms");
    }

    expect(deadlines.takeDue(LIMIT - 1)).toStrictEqual(new Set(["email"]));
    expect(deadlines.next).toBe(LIMIT);
    expect(deadlines.takeDue(LIMIT)).toStrictEqual(new Set(["email"]));
    expect(deadlines.next).toBeUndefined();
  });

  it("does not count the names of a deadline that it does not keep", () => {
    const deadlines = new WakeupDeadlines();

    for (let time = 1; time <= LIMIT; time += 1) {
      deadlines.add(time, undefined);
    }

    for (let index = 0; index < LIMIT; index += 1) {
      deadlines.add(LIMIT + 1, `worker-${index}`);
    }

    expect(deadlines.takeDue(LIMIT)).toBeUndefined();
    expect(deadlines.next).toBeUndefined();
    deadlines.add(LIMIT + 2, "email");
    expect(deadlines.takeDue(LIMIT + 2)).toStrictEqual(new Set(["email"]));
  });
});
