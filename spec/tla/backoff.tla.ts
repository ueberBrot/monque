import { backoffWithRandom } from "../../packages/core/src/shared/utils/backoff.ts";

let validDelay = true;

export const retry = (
  attempt: 0 | 1 | 2 | 3 | 8 | 32 | 1024,
  base: 0 | 1 | 10 | 1000,
  cap: 1 | 5 | 100 | 86_400_000,
  jitterPercent: 0 | 25 | 100,
  sample: 0 | 500 | 999,
) => {
  const factor = jitterPercent / 100;
  const delay = backoffWithRandom(() => sample / 1000, attempt, base, cap, factor);
  const nominal = base === 0 ? 0 : Math.min(2 ** attempt * base, cap);
  const lower = Math.round(nominal * (1 - factor));
  const upper = Math.min(cap, Math.round(nominal * (1 + factor)));
  validDelay = Number.isInteger(delay) && delay >= lower && delay <= upper;
};

export const retryBounds = () => validDelay;
