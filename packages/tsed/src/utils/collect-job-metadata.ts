import { Store } from "@tsed/core";
import type { Provider } from "@tsed/di";

import { MONQUE } from "@/constants";
import type { CronDecoratorOptions, JobDecoratorOptions, JobStore } from "@/decorators";

interface CollectedMethod {
  /** Job name, including the controller namespace. */
  readonly fullName: string;
  readonly method: string | symbol;
}

interface CollectedJob extends CollectedMethod {
  readonly isCron: false;
  readonly opts: JobDecoratorOptions;
}

interface CollectedCronJob extends CollectedMethod {
  readonly isCron: true;
  readonly cronPattern: string;
  readonly opts: CronDecoratorOptions;
}

/** Collect every `@Job` and `@Cron` method of a `@JobController` class. */
export const collectJobMetadata = (
  target: Provider["useClass"],
): (CollectedJob | CollectedCronJob)[] => {
  const jobStore = Store.from(target).get<JobStore | undefined>(MONQUE);

  if (!jobStore) {
    return [];
  }

  const { namespace } = jobStore;

  const qualify = (name: string) =>
    namespace === undefined || namespace === "" ? name : `${namespace}.${name}`;

  return [
    ...jobStore.jobs.map(({ name, method, opts }) => ({
      method,
      opts,
      fullName: qualify(name),
      isCron: false as const,
    })),
    ...jobStore.cronJobs.map(({ name, method, opts, pattern }) => ({
      method,
      opts,
      fullName: qualify(name),
      isCron: true as const,
      cronPattern: pattern,
    })),
  ];
};
