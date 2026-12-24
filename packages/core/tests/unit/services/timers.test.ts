import { describe, expect, it, vi } from "vite-plus/test";

import { setRepeatingTimer, setTimer } from "@/scheduler/services/timers.js";
import type { MonqueClock } from "@/scheduler/types.js";
import { createManualClock } from "@tests/setup/clock.js";

const MAX_DELAY = 2_147_483_647;

describe(setTimer, () => {
  it("splits a delay that is too long for Node.js, and can cancel every part of it", () => {
    const { clock, advance, pendingTimers } = createManualClock(0);
    const delays = vi.spyOn(clock, "setTimer");
    const action = vi.fn<() => void>();
    setTimer(clock, action, MAX_DELAY * 2 + 5);
    const cancel = setTimer(clock, action, MAX_DELAY * 2 + 5);
    advance(MAX_DELAY);
    cancel();
    advance(MAX_DELAY + 4);
    expect(action).not.toHaveBeenCalled();
    advance(1);
    expect(action).toHaveBeenCalledOnce();
    expect(Math.max(...delays.mock.calls.map(([, ms]) => ms))).toBe(MAX_DELAY);
    expect(pendingTimers()).toBe(0);
  });

  it("asks the clock for no delay when the time has passed", () => {
    const startTimer = vi.fn<MonqueClock["setTimer"]>(() => () => {});
    setTimer({ setTimer: startTimer }, () => {}, -5);
    expect(startTimer.mock.calls[0]?.[1]).toBe(0);
  });
});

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
