import { ObjectId } from "mongodb";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { TEST_CONSTANTS } from "@tests/setup/constants.js";

let sequence = 0;

const build = (overrides: Partial<PersistedJob> = {}): PersistedJob => {
  sequence += 1;

  return {
    _id: new ObjectId(sequence.toString(16).padStart(24, "0")),
    name: TEST_CONSTANTS.JOB_NAME,
    data: {},
    status: JobStatus.PENDING,
    priority: 0,
    failCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    nextRunAt: new Date(),
    ...overrides,
  };
};

export const JobFactory = {
  build,
  buildList: (count: number, overrides?: Partial<PersistedJob>) =>
    Array.from({ length: count }, () => build(overrides)),
};

export const JobFactoryHelpers = {
  pending: build,
  processing: (overrides?: Partial<PersistedJob>) =>
    build({
      status: JobStatus.PROCESSING,
      lockedAt: new Date(),
      claimedBy: "test-instance-id",
      lastHeartbeat: new Date(),
      ...overrides,
    }),
  completed: (overrides?: Partial<PersistedJob>) =>
    build({ status: JobStatus.COMPLETED, ...overrides }),
  failed: (overrides?: Partial<PersistedJob>) =>
    build({
      status: JobStatus.FAILED,
      failCount: 10,
      failReason: "Max retries exceeded",
      ...overrides,
    }),
  cancelled: (overrides?: Partial<PersistedJob>) =>
    build({ status: JobStatus.CANCELLED, ...overrides }),
  withData: <T extends object>(data: T, overrides?: Partial<PersistedJob<T>>): PersistedJob<T> => ({
    ...build(overrides),
    data,
  }),
};
