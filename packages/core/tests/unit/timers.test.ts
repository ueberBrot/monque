import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it, vi } from "vite-plus/test";

import { systemClock } from "@/scheduler/system-clock.js";
import { setRepeatingTimer, waitAtMost } from "@/scheduler/timers.js";
import type { MonqueClock } from "@/scheduler/types.js";
import { createManualClock } from "@tests/setup/clock.js";

/** The timers that keep the process running. */
const countTimers = () =>
  process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;

describe(setRepeatingTimer, () => {
  it("runs after its first delay and then in every interval until it is stopped", () => {
    const { clock, advance, pendingTimers } = createManualClock(0);
    const times: number[] = [];

    const stop = setRepeatingTimer(
      clock,
      () => {
        times.push(clock.now());

        if (times.length === 3) {
          stop();
        }
      },
      30,
      100,
    );

    advance(1000);
    expect(times).toStrictEqual([30, 130, 230]);
    expect(pendingTimers()).toBe(0);
  });

  it("asks the clock for no delay when the first time has passed", () => {
    const startTimer = vi.fn<MonqueClock["setTimer"]>(() => () => {});
    setRepeatingTimer({ setTimer: startTimer }, () => {}, -5, 100);
    expect(startTimer.mock.calls[0]?.[1]).toBe(0);
  });

  it("does not keep the process running", () => {
    const before = countTimers();
    const stop = setRepeatingTimer(systemClock, () => {}, 1000, 1000);
    expect(countTimers()).toBe(before);
    const cancel = systemClock.setTimer(() => {}, 1000);
    expect(countTimers()).toBe(before + 1);
    stop();
    cancel();
  });

  it("keeps its interval after an action that throws", () => {
    const { clock, advance } = createManualClock(0);
    const failure = new Error("Listener failed");

    const action = vi.fn<() => void>().mockImplementationOnce(() => {
      throw failure;
    });

    setRepeatingTimer(clock, action, 100, 100);
    expect(() => {
      advance(100);
    }).toThrow(failure);
    advance(100);
    expect(action).toHaveBeenCalledTimes(2);
  });
});

describe(waitAtMost, () => {
  it("waits until all work has settled", async () => {
    const { clock, pendingTimers } = createManualClock(0);
    const work: PromiseWithResolvers<void> = Promise.withResolvers();
    const onDone = vi.fn<() => void>();
    const failed = Promise.reject(new Error("offline"));
    const waiting = waitAtMost(clock, 100, () => [failed, work.promise]).then(onDone);
    await nextTurn();
    expect(onDone).not.toHaveBeenCalled();
    work.resolve();
    await waiting;
    expect(pendingTimers()).toBe(0);
  });

  it("stops waiting at the limit, which includes the time to start the work", async () => {
    const { clock, advance } = createManualClock(0);
    const onDone = vi.fn<() => void>();

    const waiting = waitAtMost(clock, 100, () => {
      advance(40);

      return [Promise.withResolvers<undefined>().promise];
    }).then(onDone);

    advance(59);
    await nextTurn();
    expect(onDone).not.toHaveBeenCalled();
    advance(1);
    await waiting;
  });
});
