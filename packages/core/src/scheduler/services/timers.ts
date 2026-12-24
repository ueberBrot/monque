import type { MonqueClock } from "../types.js";

/** Node.js runs a timer with a longer delay after 1 ms. */
export const MAX_TIMER_DELAY = 2_147_483_647;

/** Run `action` after `delay` and then in every interval. Returns a function that stops it. */
export const setRepeatingTimer = (
  clock: Pick<MonqueClock, "setTimer">,
  action: () => void,
  delay: number,
  interval: number,
): (() => void) => {
  let cancel: (() => void) | null;

  const tick = (): void => {
    cancel = clock.setTimer(tick, interval);
    action();
  };

  cancel = clock.setTimer(tick, Math.max(delay, 0));

  return () => {
    cancel?.();
    cancel = null;
  };
};
