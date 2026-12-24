import * as Schema from "effect/Schema";

import { MonqueError } from "@/shared";
import type { RetryOptions } from "@/workers";

import { MAX_TIMER_DELAY } from "./services/timers.js";
import type { ResolvedMonqueOptions } from "./services/types.js";

const isNonNegativeSafeInteger = Schema.is(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));

export const validateIntegerOption = (name: string, value: number | undefined): void => {
  if (value !== undefined && !isNonNegativeSafeInteger(value)) {
    throw new MonqueError(`${name} must be a non-negative safe integer`);
  }
};

const numberRange = (min: number, max: number) => ({
  min,
  max,
  isValid: Schema.is(Schema.Finite.check(Schema.isBetween({ minimum: min, maximum: max }))),
});

const nonNegativeNumber = numberRange(0, Number.MAX_VALUE);

const validateNumberOption = (
  name: string,
  value: number | undefined,
  range = nonNegativeNumber,
): void => {
  if (value !== undefined && !range.isValid(value)) {
    throw new MonqueError(`${name} must be a finite number between ${range.min} and ${range.max}`);
  }
};

export const validateRetryOptions = (options: RetryOptions): void => {
  validateIntegerOption("maxRetries", options.maxRetries);
  validateNumberOption("baseRetryInterval", options.baseRetryInterval);
  validateNumberOption("maxBackoffDelay", options.maxBackoffDelay);
};

const positiveTimerDelay = numberRange(1, MAX_TIMER_DELAY);

/** Ten heartbeats of at least one millisecond each. */
const leaseDurationRange = numberRange(10, MAX_TIMER_DELAY);
const nonNegativeTimerDelay = numberRange(0, MAX_TIMER_DELAY);

export const validateOptions = (options: ResolvedMonqueOptions): void => {
  validateNumberOption("pollInterval", options.pollInterval, positiveTimerDelay);
  validateNumberOption("safetyPollInterval", options.safetyPollInterval, positiveTimerDelay);
  validateNumberOption("shutdownTimeout", options.shutdownTimeout, nonNegativeTimerDelay);
  validateIntegerOption("workerConcurrency", options.workerConcurrency);
  validateIntegerOption("instanceConcurrency", options.instanceConcurrency);
  validateRetryOptions(options);
  validateIntegerOption("maxPayloadSize", options.maxPayloadSize);
  validateNumberOption("leaseDuration", options.leaseDuration, leaseDurationRange);
  validateNumberOption("statsCacheTtlMs", options.statsCacheTtlMs);
  validateNumberOption("jobRetention.completed", options.jobRetention?.completed);
  validateNumberOption("jobRetention.failed", options.jobRetention?.failed);
  validateNumberOption("jobRetention.cancelled", options.jobRetention?.cancelled);
  validateNumberOption("jobRetention.interval", options.jobRetention?.interval, positiveTimerDelay);
};
