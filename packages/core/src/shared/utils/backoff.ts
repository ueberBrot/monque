/** Longest retry delay when no other maximum is set: 24 hours. */
export const DEFAULT_MAX_BACKOFF_DELAY = 24 * 60 * 60 * 1000;

/** Spread retries by 25% either way, so that jobs that failed together do not retry together. */
const JITTER_FACTOR = 0.25;

/**
 * Calculate the delay before the next retry in milliseconds.
 *
 * The delay doubles with every failure, stays within `maxDelay` and gets random jitter.
 *
 * @param random - Returns a number from 0 up to, but not including, 1
 */
export const calculateBackoffDelay = (
  random: () => number,
  failCount: number,
  baseInterval: number,
  maxDelay: number = DEFAULT_MAX_BACKOFF_DELAY,
): number => {
  if (baseInterval === 0) {
    return 0;
  }

  const delay = Math.min(2 ** failCount * baseInterval, maxDelay);
  const offset = (random() * 2 - 1) * delay * JITTER_FACTOR;

  return Math.min(Math.round(delay + offset), maxDelay);
};
