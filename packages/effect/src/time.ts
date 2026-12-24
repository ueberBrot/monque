import type { MonqueClock } from "@monque/core";
import type * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** Let an Effect clock drive the scheduler. */
export const toMonqueClock = (clock: Clock.Clock): MonqueClock => ({
  now: () => clock.currentTimeMillisUnsafe(),
  monotonicNow: () => Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000,
  setTimer: (run, ms) => {
    const timer = Effect.runFork(
      clock.sleep(Duration.millis(ms)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            try {
              run();
            } catch (error) {
              // A native timer reports this to the process. A detached fiber would hide it.
              queueMicrotask(() => {
                throw error;
              });
            }
          }),
        ),
      ),
    );

    return () => {
      timer.interruptUnsafe();
    };
  },
});
