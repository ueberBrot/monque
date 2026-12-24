import { Store } from "@tsed/core";
import type { Provider } from "@tsed/di";

import { MONQUE } from "@/constants";
import type { CronMetadata, JobMetadata, JobStore } from "@/decorators";

/** Collect every `@Job` and `@Cron` method of a `@JobController` class. */
export const collectJobMetadata = (
  target: Provider["useClass"],
): ((JobMetadata | CronMetadata) & { fullName: string })[] => {
  const jobStore = Store.from(target).get<JobStore | undefined>(MONQUE);

  if (!jobStore) {
    return [];
  }

  const { namespace, jobs, cronJobs } = jobStore;

  const qualify = <T extends { name: string }>(metadata: T) => ({
    ...metadata,
    fullName:
      namespace === undefined || namespace === "" ? metadata.name : `${namespace}.${metadata.name}`,
  });

  return [...jobs.map(qualify), ...cronJobs.map(qualify)];
};
