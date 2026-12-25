import type { MonqueClock } from "./types.js";

/** Node.js runs a timer with a longer delay after 1 ms. */
export const MAX_TIMER_DELAY = 2_147_483_647;

const IN_BACKGROUND = { keepAlive: false } as const;

/**
 * Run `action` after `delay` and then in every interval, as long as something else keeps the process
 * running. Returns a function that stops it.
 */
export const setRepeatingTimer = (
  clock: Pick<MonqueClock, "setTimer">,
  action: () => void,
  delay: number,
  interval: number,
): (() => void) => {
  let cancel: (() => void) | null;

  const tick = (): void => {
    cancel = clock.setTimer(tick, interval, IN_BACKGROUND);
    action();
  };

  cancel = clock.setTimer(tick, Math.max(delay, 0), IN_BACKGROUND);

  return () => {
    cancel?.();
    cancel = null;
  };
};

/** Wait at most `ms` for work to settle. This includes the time that `start` itself takes. */
export const waitAtMost = async (
  clock: Pick<MonqueClock, "setTimer">,
  ms: number,
  start: () => readonly Promise<void>[],
): Promise<void> => {
  const timeout: PromiseWithResolvers<void> = Promise.withResolvers();
  const cancel = clock.setTimer(timeout.resolve, ms);

  try {
    await Promise.race([Promise.allSettled(start()), timeout.promise]);
  } finally {
    cancel();
  }
};
