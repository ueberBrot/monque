import { Store } from "@tsed/core";
import type { Provider } from "@tsed/di";

import { MONQUE } from "@/constants";
import type { CronMetadata, JobMetadata, JobStore } from "@/decorators";

export const collectJobMetadata = (
  target: Provider["useClass"],
): ((JobMetadata | CronMetadata) & { fullName: string })[] => {
  const jobStore = Store.from(target).get<JobStore | undefined>(MONQUE);

  if (!jobStore) {
    return [];
  }

  const { namespace, jobs, cronJobs } = jobStore;

  const prefix = namespace === undefined || namespace === "" ? "" : `${namespace}.`;

  return [...jobs, ...cronJobs].map((metadata) => ({
    ...metadata,
    fullName: "definition" in metadata ? metadata.name : `${prefix}${metadata.name}`,
  }));
};
