import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { MonqueClock } from "@/scheduler/types.js";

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

/** The clock of the running Effect, for example a `TestClock`, as a `MonqueClock`. */
export const effectClock = Effect.gen(function* readEffectClock() {
  const clock = yield* Clock.Clock;
  const runFork = Effect.runForkWith(yield* Effect.context());

  const monqueClock: MonqueClock = {
    now: () => clock.currentTimeMillisUnsafe(),
    monotonicNow: () => Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000,
    setTimer: (callback, ms) => {
      const timer = runFork(
        clock.sleep(Duration.millis(ms)).pipe(Effect.andThen(Effect.sync(callback))),
      );

      return () => {
        timer.interruptUnsafe();
      };
    },
  };

  return monqueClock;
});
