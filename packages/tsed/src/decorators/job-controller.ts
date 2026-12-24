import { Store } from "@tsed/core";
import { Injectable } from "@tsed/di";

import { MONQUE, ProviderTypes } from "@/constants";

import type { JobStore } from "./types.js";

/**
 * Marks a class as containing job methods and registers it with the Ts.ED DI container.
 * Jobs in the class will have their job names prefixed with the namespace.
 *
 * @param namespace - Optional prefix for all job names in this controller.
 *                    When set, job names become "{namespace}.{name}".
 *
 * @example
 * ```typescript
 * @JobController("email")
 * export class EmailJobs {
 *   @Job("send")  // Registered as "email.send"
 *   async send(job: Job<EmailPayload>) { }
 * }
 * ```
 */
export const JobController = function JobController(namespace?: string): ClassDecorator {
  const registerProvider = Injectable({ type: ProviderTypes.JOB_CONTROLLER });

  return (target) => {
    registerProvider(target);
    const store = Store.from(target);
    const existing = store.get<Partial<JobStore> | undefined>(MONQUE) ?? {};

    store.set(MONQUE, {
      type: "controller",
      ...(namespace !== undefined && { namespace }),
      jobs: existing.jobs ?? [],
      cronJobs: existing.cronJobs ?? [],
    } satisfies JobStore);
  };
};
