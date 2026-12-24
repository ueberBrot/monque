import { describe, expect, it, vi } from "vite-plus/test";

import { setRepeatingTimer } from "@/scheduler/services/timers.js";
import type { MonqueClock } from "@/scheduler/types.js";
import { createManualClock } from "@tests/setup/clock.js";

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

  it("cancels its timer once", () => {
    const cancel = vi.fn<() => void>();
    const stop = setRepeatingTimer({ setTimer: () => cancel }, () => {}, 100, 100);
    stop();
    stop();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("asks the clock for no delay when the first time has passed", () => {
    const startTimer = vi.fn<MonqueClock["setTimer"]>(() => () => {});
    setRepeatingTimer({ setTimer: startTimer }, () => {}, -5, 100);
    expect(startTimer.mock.calls[0]?.[1]).toBe(0);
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
