import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { timeAndRandomServices } from "@/scheduler/effects.js";
import { createManualClock } from "@tests/setup/clock.js";

const MAX_TIMER_DELAY = 2_147_483_647;

describe("clock setting", () => {
  it("splits a sleep that is longer than one timer allows", async () => {
    const { clock, advance } = createManualClock(0);
    const delays: number[] = [];

    const services = timeAndRandomServices({
      clock: {
        ...clock,
        setTimer: (callback, ms) => {
          delays.push(ms);

          return clock.setTimer(callback, ms);
        },
      },
    });

    const sleeping = Effect.runPromise(
      Effect.sleep(MAX_TIMER_DELAY + 5).pipe(Effect.provideContext(services)),
    );

    advance(MAX_TIMER_DELAY);
    await Promise.resolve();
    advance(5);
    await sleeping;
    expect(delays).toStrictEqual([MAX_TIMER_DELAY, 5]);
  });
});
