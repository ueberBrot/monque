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

/** Wait for `ms`, or until the signal aborts. This does not keep the process running. */
export const waitUnlessAborted = async (
  clock: Pick<MonqueClock, "setTimer">,
  ms: number,
  signal: AbortSignal,
): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();

  const end = (): void => {
    resolve();
  };

  const cancel = clock.setTimer(end, signal.aborted ? 0 : ms, IN_BACKGROUND);
  signal.addEventListener("abort", end, { once: true });

  try {
    await promise;
  } finally {
    cancel();
    signal.removeEventListener("abort", end);
  }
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
