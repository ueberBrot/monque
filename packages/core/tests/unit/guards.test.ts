import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { ObjectId } from "mongodb";
import { assert, describe, expect, it } from "vite-plus/test";

import {
  isCancelledJob,
  isCompletedJob,
  isFailedJob,
  isPendingJob,
  isPersistedJob,
  isProcessingJob,
  isRecurringJob,
  isValidJobStatus,
  JobStatus,
} from "@/jobs";
import type { Job } from "@/jobs";
import { JobFactory } from "@tests/factories";
import { objectId } from "@tests/factories/arbitrary.js";

describe("job guards", () => {
  it.each([
    { job: { _id: new ObjectId() }, persisted: true },
    { job: {}, persisted: false },
    { job: { _id: undefined }, persisted: false },
    { job: { _id: null }, persisted: false },
  ])("a job with the ID of $job is persisted: $persisted", ({ job, persisted }) => {
    expect(isPersistedJob(fromAny<Job, unknown>(job))).toBe(persisted);
  });

  it.each([
    { job: { repeatInterval: "0 * * * *" }, recurring: true },
    { job: { repeatInterval: "" }, recurring: false },
    { job: {}, recurring: false },
    { job: { repeatInterval: null }, recurring: false },
  ])("$job is recurring: $recurring", ({ job, recurring }) => {
    expect(isRecurringJob(fromAny<Job, unknown>(job))).toBe(recurring);
  });

  it("knows the five statuses and nothing else", () => {
    const values = ["pending", "processing", "completed", "failed", "cancelled", "PENDING", "", 1];
    expect([...values, null, undefined, {}, ["pending"]].filter(isValidJobStatus)).toStrictEqual(
      values.slice(0, 5),
    );
  });

  it("only the guard for the current status matches, regardless of payload and ID", async () => {
    const guards = {
      pending: isPendingJob,
      processing: isProcessingJob,
      completed: isCompletedJob,
      failed: isFailedJob,
      cancelled: isCancelledJob,
    };

    await fc.assert(
      fc.property(objectId(), fc.string(), (_id, data) => {
        for (const status of Object.values(JobStatus)) {
          const job = JobFactory.build({ _id, status, data });
          const matches = Object.entries(guards).filter(([, accepts]) => accepts(job));
          assert.deepStrictEqual(
            matches.map(([name]) => name),
            [status],
          );
        }
      }),
    );
  });
});
