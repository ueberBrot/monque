import type { JobDefinition, JobReference } from "@monque/core";
import { Store } from "@tsed/core";

import { MONQUE } from "@/constants";

import type { CronMetadata, JobDecoratorTarget, JobMetadata, JobStore } from "./types.js";

/** The name of a job, and its definition if it has one. */
export const nameOf = <Input>(
  job: JobReference<Input>,
): { name: string; definition?: JobDefinition<Input, unknown> } =>
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- A job is a name or a definition, and only this tells them apart.
  typeof job === "string" ? { name: job } : { name: job.name, definition: job };

export const appendJobMetadata = function appendJobMetadata(
  target: JobDecoratorTarget,
  metadata: JobMetadata | CronMetadata,
): void {
  const store = Store.from(target.constructor);

  const existing = store.get<JobStore | undefined>(MONQUE) ?? {
    jobs: [],
    cronJobs: [],
  };

  const registrations =
    "pattern" in metadata
      ? { cronJobs: [...existing.cronJobs, metadata] }
      : { jobs: [...existing.jobs, metadata] };

  store.set(MONQUE, { ...existing, ...registrations });
};
