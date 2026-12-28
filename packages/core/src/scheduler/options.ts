import { randomUUID } from "node:crypto";

import { MonqueError } from "@/shared";

import { MAX_TIMER_DELAY } from "./timers.js";
import type { MonqueOptions, RetryOptions } from "./types.js";

type OptionWithoutDefault = "maxBackoffDelay" | "instanceConcurrency";

type JobRetention = {
  readonly [Key in keyof NonNullable<MonqueOptions["jobRetention"]>]?: number | undefined;
};

/** Monque options after defaults apply. Options without a default stay optional. */
export interface ResolvedMonqueOptions
  extends
    Required<
      Omit<
        MonqueOptions,
        OptionWithoutDefault | "jobRetention" | "instrumentation" | "clock" | "random"
      >
    >,
    Pick<MonqueOptions, OptionWithoutDefault> {
  maxPayloadSize: number;
  jobRetention: JobRetention | undefined;
  /** A tenth of `leaseDuration`, at most 30 seconds. */
  heartbeatInterval: number;
}

/**
 * A document of MongoDB has at most 16 MB. The rest is for the fields of a claim and of a failure,
 * because a job without room for them could never run or fail.
 */
const MAX_PAYLOAD_SIZE = 16 * 1024 * 1024 - 64 * 1024;

/** Bounds how long a crashed instance ID stays blocked, also with a long lease. */
const MAX_HEARTBEAT_INTERVAL = 30_000;

/** Options of 1.x, and what to do about each one. */
const REMOVED_OPTIONS = {
  workerConcurrency: "Replace workerConcurrency with defaultWorkerConcurrency.",
  defaultConcurrency: "Replace defaultConcurrency with defaultWorkerConcurrency.",
  maxConcurrency: "Replace maxConcurrency with instanceConcurrency.",
  maxRetries: "Replace maxRetries with maxAttempts, and the value 0 with 1.",
  lockTimeout: "Remove lockTimeout. A job can now run longer than its lease, see leaseDuration.",
  statsCacheTtlMs: "Replace statsCacheTtlMs with statsCacheTtl.",
  heartbeatInterval: "Remove heartbeatInterval.",
  recoverStaleJobs: "Remove recoverStaleJobs.",
};

/** TypeScript accepts these names in a variable, and their values would be lost without a sign. */
const rejectRemovedOptions = (options: MonqueOptions): void => {
  const steps = Object.entries(REMOVED_OPTIONS)
    .filter(([name]) => name in options)
    .map(([, step]) => step);

  if (steps.length > 0) {
    throw new MonqueError(`Some options of 1.x are gone. ${steps.join(" ")}`);
  }
};

export const validateIntegerOption = (name: string, value: number | undefined, min = 0): void => {
  if (value !== undefined && !(Number.isSafeInteger(value) && value >= min)) {
    throw new MonqueError(`${name} must be a safe integer of at least ${min}`);
  }
};

interface NumberRange {
  readonly min: number;
  readonly max: number;
}

const NON_NEGATIVE: NumberRange = { min: 0, max: Number.MAX_VALUE };

const validateNumberOption = (
  name: string,
  value: number | undefined,
  { min, max } = NON_NEGATIVE,
): void => {
  if (value !== undefined && !(Number.isFinite(value) && value >= min && value <= max)) {
    throw new MonqueError(`${name} must be a finite number between ${min} and ${max}`);
  }
};

export const validateRetryOptions = (options: RetryOptions): void => {
  validateIntegerOption("maxAttempts", options.maxAttempts, 1);
  validateNumberOption("baseRetryInterval", options.baseRetryInterval);
  validateNumberOption("maxBackoffDelay", options.maxBackoffDelay);
};

const POSITIVE_DELAY: NumberRange = { min: 1, max: MAX_TIMER_DELAY };

/** Ten heartbeats of at least one millisecond each. */
const LEASE_DURATION: NumberRange = { min: 10, max: MAX_TIMER_DELAY };
const NON_NEGATIVE_DELAY: NumberRange = { min: 0, max: MAX_TIMER_DELAY };

const applyDefaults = (options: MonqueOptions): ResolvedMonqueOptions => {
  const leaseDuration = options.leaseDuration ?? 300_000;
  const { jobRetention } = options;

  return {
    leaseDuration,
    heartbeatInterval: Math.min(MAX_HEARTBEAT_INTERVAL, Math.floor(leaseDuration / 10)),
    collectionName: options.collectionName ?? "monque_jobs",
    schedulerInstanceId: options.schedulerInstanceId ?? randomUUID(),
    pollInterval: options.pollInterval ?? 1000,
    safetyPollInterval: options.safetyPollInterval ?? 30_000,
    maxAttempts: options.maxAttempts ?? 10,
    baseRetryInterval: options.baseRetryInterval ?? 1000,
    shutdownTimeout: options.shutdownTimeout ?? 30_000,
    defaultWorkerConcurrency: options.defaultWorkerConcurrency ?? 5,
    statsCacheTtl: options.statsCacheTtl ?? 5000,
    skipIndexCreation: options.skipIndexCreation ?? false,
    maxBackoffDelay: options.maxBackoffDelay,
    instanceConcurrency: options.instanceConcurrency,
    // A spread would lose the getters of a class instance.
    jobRetention: jobRetention && {
      completed: jobRetention.completed,
      failed: jobRetention.failed,
      cancelled: jobRetention.cancelled,
      interval: jobRetention.interval,
    },
    maxPayloadSize: options.maxPayloadSize ?? MAX_PAYLOAD_SIZE,
  };
};

/** Apply the defaults, and reject values that the scheduler cannot use. */
export const resolveOptions = (input: MonqueOptions): ResolvedMonqueOptions => {
  rejectRemovedOptions(input);

  const options = applyDefaults(input);
  validateNumberOption("pollInterval", options.pollInterval, POSITIVE_DELAY);
  validateNumberOption("safetyPollInterval", options.safetyPollInterval, POSITIVE_DELAY);
  validateNumberOption("shutdownTimeout", options.shutdownTimeout, NON_NEGATIVE_DELAY);
  validateIntegerOption("defaultWorkerConcurrency", options.defaultWorkerConcurrency);
  validateIntegerOption("instanceConcurrency", options.instanceConcurrency);
  validateRetryOptions(options);
  validateIntegerOption("maxPayloadSize", options.maxPayloadSize);
  validateNumberOption("maxPayloadSize", options.maxPayloadSize, {
    min: 0,
    max: MAX_PAYLOAD_SIZE,
  });
  validateNumberOption("leaseDuration", options.leaseDuration, LEASE_DURATION);
  validateNumberOption("statsCacheTtl", options.statsCacheTtl);
  validateNumberOption("jobRetention.completed", options.jobRetention?.completed);
  validateNumberOption("jobRetention.failed", options.jobRetention?.failed);
  validateNumberOption("jobRetention.cancelled", options.jobRetention?.cancelled);
  validateNumberOption("jobRetention.interval", options.jobRetention?.interval, POSITIVE_DELAY);

  return options;
};
