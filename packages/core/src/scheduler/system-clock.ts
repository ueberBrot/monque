import type { MonqueClock } from "./types.js";

/** The clock and timers of Node.js. */
export const systemClock: MonqueClock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimer: (callback, ms, { keepAlive = true } = {}) => {
    const timer = setTimeout(callback, ms);

    if (!keepAlive) {
      timer.unref();
    }

    return () => {
      clearTimeout(timer);
    };
  },
};

export const systemRandom = (): number => Math.random();
