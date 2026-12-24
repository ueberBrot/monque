import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";

import type { MonqueOptions } from "../types.js";

type OptionWithoutDefault =
  | "maxBackoffDelay"
  | "jobRetention"
  | "instanceConcurrency"
  | "maxPayloadSize";

/** Deliver an event to every listener before it returns. */
export type EmitEvent = <K extends keyof MonqueEventMap>(
  event: K,
  payload: MonqueEventMap[K],
) => boolean;

/** Monque options after defaults apply. Options without a default stay optional. */
export interface ResolvedMonqueOptions
  extends
    Required<Omit<MonqueOptions, OptionWithoutDefault | "instrumentation" | "clock" | "random">>,
    Pick<MonqueOptions, OptionWithoutDefault> {
  /** A tenth of `leaseDuration`, at most 30 seconds. */
  heartbeatInterval: number;
}

export const RETRYABLE_JOB_STATUSES = [JobStatus.FAILED, JobStatus.CANCELLED] as const;

export type RetryableJobStatusType = (typeof RETRYABLE_JOB_STATUSES)[number];
