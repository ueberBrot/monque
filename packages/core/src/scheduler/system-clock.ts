import type { MonqueClock } from "./types.js";

/** The clock and timers of Node.js. */
export const systemClock: MonqueClock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimer: (callback, ms) => {
    const timer = setTimeout(callback, ms);

    return () => {
      clearTimeout(timer);
    };
  },
};

export const systemRandom = (): number => Math.random();
