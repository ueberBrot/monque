import { ObjectId } from "mongodb";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";

let sequence = 0;

const build = (overrides: Partial<Job> = {}): Job => {
  sequence += 1;

  return {
    _id: new ObjectId(sequence.toString(16).padStart(24, "0")),
    name: "test-job",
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
  buildList: (count: number, overrides?: Partial<Job>) =>
    Array.from({ length: count }, () => build(overrides)),
};

export const JobFactoryHelpers = {
  pending: build,
  processing: (overrides?: Partial<Job>) =>
    build({
      status: JobStatus.PROCESSING,
      lockedAt: new Date(),
      claimedBy: "test-instance-id",
      lastHeartbeat: new Date(),
      ...overrides,
    }),
  completed: (overrides?: Partial<Job>) => build({ status: JobStatus.COMPLETED, ...overrides }),
  failed: (overrides?: Partial<Job>) =>
    build({
      status: JobStatus.FAILED,
      failCount: 10,
      failReason: "Max retries exceeded",
      ...overrides,
    }),
  cancelled: (overrides?: Partial<Job>) => build({ status: JobStatus.CANCELLED, ...overrides }),
};
