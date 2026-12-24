import type { MonqueClock } from "../types.js";

type TimerClock = Pick<MonqueClock, "setTimer">;

/** Node.js runs a timer with a longer delay after 1 ms. */
const MAX_TIMER_DELAY = 2_147_483_647;

/** Run `action` once after any delay. Returns a function that cancels it. */
export const setTimer = (clock: TimerClock, action: () => void, ms: number): (() => void) => {
  let cancel: () => void;

  const wait = (remaining: number): void => {
    const delay = Math.min(Math.max(remaining, 0), MAX_TIMER_DELAY);

    cancel = clock.setTimer(() => {
      if (remaining > delay) {
        wait(remaining - delay);
      } else {
        action();
      }
    }, delay);
  };

  wait(ms);

  return () => {
    cancel();
  };
};

/** Run `action` after `delay` and then in every interval. Returns a function that stops it. */
export const setRepeatingTimer = (
  clock: TimerClock,
  action: () => void,
  delay: number,
  interval: number,
): (() => void) => {
  let cancel: () => void;

  const tick = (): void => {
    cancel = setTimer(clock, tick, interval);
    action();
  };

  cancel = setTimer(clock, tick, delay);

  return () => {
    cancel();
  };
};
