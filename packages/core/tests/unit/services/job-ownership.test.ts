import { fromAny } from "@total-typescript/shoehorn";
import { MongoServerError } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { createMockContext, JobFactory, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { anyMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";

const ownedJobFilter = (job: PersistedJob) => ({
  _id: job._id,
  status: JobStatus.PROCESSING,
  claimedBy: "test-instance-id",
  claimId: null,
});

describe(JobOwnership, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let ownership: JobOwnership;
  beforeEach(() => {
    ctx = createMockContext();
    ownership = new JobOwnership(ctx);
  });
  describe("claimNext acquisition", () => {
    it("claims the highest-priority due pending job for this scheduler instance", async () => {
      const pendingJob = JobFactory.build({ name: "email" });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(pendingJob);
      const job = await ownership.claimNext("email", "claim-1");
      expect(job?.name).toBe("email");
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        objectContainingMatcher({
          name: "email",
          status: JobStatus.PENDING,
          nextRunAt: { $lte: anyMatcher(Date) },
        }),
        [
          {
            $set: objectContainingMatcher({
              status: JobStatus.PROCESSING,
              claimedBy: { $literal: "test-instance-id" },
              heartbeatInterval: ctx.options.heartbeatInterval,
              leaseExpiresAt: { $add: ["$$NOW", ctx.options.leaseDuration] },
            }),
          },
        ],
        {
          sort: { priority: -1, nextRunAt: 1, _id: 1 },
          returnDocument: "after",
        },
      );
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalledWith(
        objectContainingMatcher({ $or: anyMatcher(Array) }),
        anyMatcher(Object),
        anyMatcher(Object),
      );
    });
  });
  it("keeps a failed claim as it is and does not repeat it", async () => {
    const failure = new MongoServerError({ message: "Claim unavailable", code: 91 });
    failure.addErrorLabel("RetryableWriteError");
    ctx.mockCollection.findOneAndUpdate.mockRejectedValue(failure);
    await expect(ownership.claimNext("work", "claim-1")).rejects.toBe(failure);
    expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
  });
  it("removes the claim from a released job", async () => {
    const job = JobFactoryHelpers.processing();
    await ownership.releaseOwnedClaim(job);
    expect(ctx.mockCollection.updateOne).toHaveBeenCalledExactlyOnceWith(ownedJobFilter(job), {
      $set: { status: JobStatus.PENDING, updatedAt: anyMatcher(Date) },
      $unset: { lockedAt: "", claimedBy: "", claimId: "", leaseExpiresAt: "", lastHeartbeat: "" },
    });
  });
  describe("completeOwned ownership", () => {
    it("returns null and skips notification when recurring completion loses ownership", async () => {
      const job = JobFactoryHelpers.processing({
        repeatInterval: "0 * * * *",
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      const result = await ownership.completeOwned(job);
      expect({
        result,
        notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
      }).toStrictEqual({
        result: null,
        notifyPendingJobMockCallsLength: 0,
      });
    });
  });
  describe("claimNext", () => {
    it("should return null when no jobs available", async () => {
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      const job = await ownership.claimNext("test-job", "claim-1");
      expect(job).toBeNull();
    });
  });
  describe("completeOwned", () => {
    it("should atomically mark one-time job as completed", async () => {
      const job = JobFactoryHelpers.processing();

      const completedJob = JobFactoryHelpers.completed({
        _id: job._id,
        name: job.name,
        data: job.data,
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(completedJob);
      const result = await ownership.completeOwned(job);
      expect(result).not.toBeNull();
      expect({
        resultStatus: result?.status,
        notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
      }).toStrictEqual({
        resultStatus: JobStatus.COMPLETED,
        notifyPendingJobMockCallsLength: 0,
      });
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        objectContainingMatcher({
          $set: objectContainingMatcher({ status: JobStatus.COMPLETED }),
        }),
        { returnDocument: "after" },
      );
    });
    it("should atomically reschedule recurring job with next cron date", async () => {
      const job = JobFactoryHelpers.processing({ repeatInterval: "0 * * * *" });

      const rescheduledJob = JobFactoryHelpers.pending({
        _id: job._id,
        name: job.name,
        data: job.data,
        repeatInterval: "0 * * * *",
        failCount: 0,
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(rescheduledJob);
      const result = await ownership.completeOwned(job);
      expect(result).not.toBeNull();
      expect(result?.status).toBe(JobStatus.PENDING);
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        objectContainingMatcher({
          $set: objectContainingMatcher({ status: JobStatus.PENDING, failCount: 0 }),
        }),
        { returnDocument: "after" },
      );
    });
    it("schedules the next run in the timezone of the job", async () => {
      const { clock } = createManualClock(Date.parse("2026-01-15T12:00:00.000Z"));
      ownership = new JobOwnership({ ...ctx, clock });
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      await ownership.completeOwned(
        JobFactoryHelpers.processing({
          repeatInterval: "0 9 * * *",
          timezone: "America/New_York",
        }),
      );
      expect(ctx.mockCollection.findOneAndUpdate.mock.calls[0]?.[1]).toMatchObject({
        $set: { status: JobStatus.PENDING, nextRunAt: new Date("2026-01-15T14:00:00.000Z") },
      });
    });
    it("completes a job whose cron expression is empty", async () => {
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      await ownership.completeOwned(JobFactoryHelpers.processing({ repeatInterval: "" }));
      expect(ctx.mockCollection.findOneAndUpdate.mock.calls[0]?.[1]).toMatchObject({
        $set: { status: JobStatus.COMPLETED },
      });
    });
    it("should return null when job is no longer in PROCESSING state", async () => {
      const job = JobFactoryHelpers.processing();
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      const result = await ownership.completeOwned(job);
      expect(result).toBeNull();
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        anyMatcher(Object),
        { returnDocument: "after" },
      );
    });
    it("should return null for non-persisted jobs (no _id)", async () => {
      // oxlint-disable-next-line sonarjs/no-unused-vars -- Destructuring excludes this property from the rest object.
      const { _id: _, ...jobWithoutId } = JobFactory.build();

      const nonPersistedJob = fromAny<Parameters<typeof ownership.completeOwned>[0], unknown>(
        jobWithoutId,
      );

      const result = await ownership.completeOwned(nonPersistedJob);
      expect({
        result,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
      }).toStrictEqual({
        result: null,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
      });
    });
  });
  describe("failOwned", () => {
    it("should atomically schedule retry with increased failCount when retries remain", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });

      const retriedJob = JobFactoryHelpers.pending({
        _id: job._id,
        name: job.name,
        data: job.data,
        failCount: 1,
        failReason: "Test failure",
      });

      const error = new Error("Test failure");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(retriedJob);
      const result = await ownership.failOwned(job, error);
      expect(result).not.toBeNull();
      expect({
        resultStatus: result?.status,
        resultFailCount: result?.failCount,
      }).toStrictEqual({
        resultStatus: JobStatus.PENDING,
        resultFailCount: 1,
      });
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        objectContainingMatcher({
          $set: objectContainingMatcher({
            status: JobStatus.PENDING,
            failCount: 1,
            failReason: "Test failure",
          }),
        }),
        { returnDocument: "after" },
      );
    });
    it("should atomically mark job as failed when max retries exceeded", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 2 });

      const failedJob = JobFactoryHelpers.failed({
        _id: job._id,
        name: job.name,
        data: job.data,
        failCount: 3,
        failReason: "Final failure",
      });

      const error = new Error("Final failure");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(failedJob);
      const result = await ownership.failOwned(job, error);
      expect(result).not.toBeNull();
      expect({
        resultStatus: result?.status,
        resultFailCount: result?.failCount,
        notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
      }).toStrictEqual({
        resultStatus: JobStatus.FAILED,
        resultFailCount: 3,
        notifyPendingJobMockCallsLength: 0,
      });
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        objectContainingMatcher({
          $set: objectContainingMatcher({
            status: JobStatus.FAILED,
            failCount: 3,
            failReason: "Final failure",
          }),
        }),
        { returnDocument: "after" },
      );
    });
    it("should return null when job is no longer in PROCESSING state", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });
      const error = new Error("Test failure");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      const result = await ownership.failOwned(job, error);
      expect({
        result,
        notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
      }).toStrictEqual({
        result: null,
        notifyPendingJobMockCallsLength: 0,
      });
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        ownedJobFilter(job),
        anyMatcher(Object),
        { returnDocument: "after" },
      );
    });
    it("should return null for non-persisted jobs (no _id)", async () => {
      // oxlint-disable-next-line sonarjs/no-unused-vars -- Destructuring excludes this property from the rest object.
      const { _id: _, ...jobWithoutId } = JobFactory.build();

      const nonPersistedJob = fromAny<Parameters<typeof ownership.failOwned>[0], unknown>(
        jobWithoutId,
      );

      const error = new Error("Test error");
      const result = await ownership.failOwned(nonPersistedJob, error);
      expect({
        result,
        notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
      }).toStrictEqual({
        result: null,
        notifyPendingJobMockCallsLength: 0,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
      });
    });
  });
});
