import { calculateBackoffDelay } from "../../src/shared/utils/backoff.ts";

type Attempt = 0 | 1 | 2 | 3 | 8 | 32 | 1024;

type BaseDelay = 0 | 1 | 10 | 1000;

type DelayCap = 1 | 5 | 100 | 86_400_000;

let validDelay = true;

export const retry = (attempt: Attempt, base: BaseDelay, cap: DelayCap, sample: 0 | 500 | 999) => {
  const delay = calculateBackoffDelay(() => sample / 1000, attempt, base, cap);
  const nominal = base === 0 ? 0 : Math.min(2 ** attempt * base, cap);
  const lower = Math.round(nominal * 0.75);
  const upper = Math.min(cap, Math.round(nominal * 1.25));
  validDelay = Number.isInteger(delay) && delay >= lower && delay <= upper;
};

export const retryBounds = () => validDelay;
