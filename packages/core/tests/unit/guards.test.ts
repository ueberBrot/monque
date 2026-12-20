import { it } from "@effect/vitest";
import { fromAny } from "@total-typescript/shoehorn";
import { Schema } from "effect";
import type { ObjectId } from "mongodb";
import { beforeEach, assert, describe, expect } from "vite-plus/test";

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
import { objectIdBytes, seed, toObjectId } from "@tests/factories/arbitrary.js";

describe("job guards", () => {
  let baseJob: Job;
  beforeEach(() => {
    baseJob = JobFactory.build();
  });
  describe(isPersistedJob, () => {
    it("should return true for job with _id", () => {
      const persistedJob = JobFactory.build();
      expect(isPersistedJob(persistedJob)).toBe(true);
    });

    it("should return false for job without _id", () => {
      const jobWithoutId = { ...baseJob };
      delete jobWithoutId._id;
      expect(isPersistedJob(jobWithoutId)).toBe(false);
    });

    it("should return false when _id is undefined", () => {
      const job = { ...baseJob };
      Object.defineProperty(job, "_id", { value: undefined });
      expect(isPersistedJob(job)).toBe(false);
    });

    it("should return false when _id is null", () => {
      const jobWithNullId = {
        ...baseJob,
        _id: fromAny<ObjectId, unknown>(null),
      };

      expect(isPersistedJob(jobWithNullId)).toBe(false);
    });
  });
  describe(isValidJobStatus, () => {
    it.each(["pending", "processing", "completed", "failed", "cancelled"])(
      "accepts %s",
      (status) => {
        expect(isValidJobStatus(status)).toBe(true);
      },
    );

    it("should return false for invalid string", () => {
      expect({
        isValidJobStatusInvalid: isValidJobStatus("invalid"),
        isValidJobStatusPENDING: isValidJobStatus("PENDING"),
        isValidJobStatus: isValidJobStatus(""),
      }).toStrictEqual({
        isValidJobStatusInvalid: false,
        isValidJobStatusPENDING: false,
        isValidJobStatus: false,
      });
    });

    it("should return false for non-string types", () => {
      expect({
        isValidJobStatus123: isValidJobStatus(123),
        isValidJobStatusNull: isValidJobStatus(null),
        isValidJobStatusUndefined: isValidJobStatus(undefined),
        isValidJobStatus: isValidJobStatus({}),
        isValidJobStatus2: isValidJobStatus([]),
        isValidJobStatusTrue: isValidJobStatus(true),
      }).toStrictEqual({
        isValidJobStatus123: false,
        isValidJobStatusNull: false,
        isValidJobStatusUndefined: false,
        isValidJobStatus: false,
        isValidJobStatus2: false,
        isValidJobStatusTrue: false,
      });
    });
  });
  it.prop(
    "only the guard for the current status matches, regardless of payload and ID",
    [objectIdBytes, Schema.String],
    ([bytes, data]) => {
      const guards = {
        pending: isPendingJob,
        processing: isProcessingJob,
        completed: isCompletedJob,
        failed: isFailedJob,
        cancelled: isCancelledJob,
      };

      for (const status of Object.values(JobStatus)) {
        const job = JobFactory.build({ _id: toObjectId(bytes), status, data });
        const matches = Object.entries(guards).filter(([, accepts]) => accepts(job));
        assert.deepStrictEqual(
          matches.map(([name]) => name),
          [status],
        );
      }
    },
    { arbitrary: { seed } },
  );
  describe(isRecurringJob, () => {
    it("should return true when repeatInterval is defined", () => {
      const job = JobFactory.build({ repeatInterval: "0 * * * *" });
      expect(isRecurringJob(job)).toBe(true);
    });

    it("should return false when repeatInterval is undefined", () => {
      const job = JobFactory.build();
      expect(isRecurringJob(job)).toBe(false);
    });

    it("should return false when repeatInterval is null", () => {
      const job = JobFactory.build({ repeatInterval: fromAny<string, unknown>(null) });
      expect(isRecurringJob(job)).toBe(false);
    });

    it("should return true for empty string repeatInterval", () => {
      // Even empty string means it's defined as recurring (though invalid cron)
      const job = JobFactory.build({ repeatInterval: "" });
      expect(isRecurringJob(job)).toBe(true);
    });
  });
});
