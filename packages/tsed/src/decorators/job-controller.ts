import { Store } from "@tsed/core";
import { Injectable } from "@tsed/di";

import { MONQUE, ProviderTypes } from "@/constants";

import type { JobStore } from "./types.js";

/**
 * Marks a class whose methods use `@Job` or `@Cron`, and registers it as a Ts.ED provider.
 *
 * @param namespace - First part of each job name, for example `email` for `email.send`
 */
export const JobController = function JobController(namespace?: string): ClassDecorator {
  const registerProvider = Injectable({ type: ProviderTypes.JOB_CONTROLLER });

  return (target) => {
    registerProvider(target);
    const store = Store.from(target);
    const existing = store.get<JobStore | undefined>(MONQUE);

    store.set(MONQUE, {
      type: "controller",
      ...(namespace !== undefined && { namespace }),
      jobs: existing?.jobs ?? [],
      cronJobs: existing?.cronJobs ?? [],
    } satisfies JobStore);
  };
};
