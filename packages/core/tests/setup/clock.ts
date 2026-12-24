import type * as Clock from "effect/Clock";
import type * as Effect from "effect/Effect";

import type { MonqueClock } from "@/scheduler/types.js";

/** Follows the global timers, so `vi.useFakeTimers()` controls every reading. */
export const globalTimerClock: MonqueClock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimer: (callback, ms) => {
    const timer = setTimeout(callback, ms);

    return () => {
      clearTimeout(timer);
    };
  },
};

/** Override wall time while retaining the source clock's elapsed time and sleep behavior. */
export const clockWithWallTime = (
  clock: Clock.Clock,
  currentTimeMillis: Effect.Effect<number>,
  currentTimeMillisUnsafe: () => number,
): Clock.Clock => ({
  currentTimeMillis,
  currentTimeMillisUnsafe,
  currentTimeNanos: clock.currentTimeNanos,
  currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
  monotonicTimeNanos: clock.monotonicTimeNanos,
  monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
  sleep: (duration) => clock.sleep(duration),
});

/** A clock that moves only when a test calls `advance`, and never touches the global timers. */
export const createManualClock = (start: number) => {
  let elapsed = 0;
  const timers = new Set<{ readonly callback: () => void; readonly dueAt: number }>();

  const clock: MonqueClock = {
    now: () => start + elapsed,
    monotonicNow: () => elapsed,
    setTimer: (callback, ms) => {
      const timer = { callback, dueAt: elapsed + ms };
      timers.add(timer);

      return () => {
        timers.delete(timer);
      };
    },
  };

  const advance = (ms: number): void => {
    const end = elapsed + ms;

    const nextDue = () =>
      [...timers]
        .filter(({ dueAt }) => dueAt <= end)
        .toSorted((left, right) => left.dueAt - right.dueAt)[0];

    for (let timer = nextDue(); timer; timer = nextDue()) {
      timers.delete(timer);
      elapsed = timer.dueAt;
      timer.callback();
    }

    elapsed = end;
  };

  return { clock, advance, pendingTimers: () => timers.size };
};
