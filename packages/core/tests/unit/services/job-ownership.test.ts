import { fromPartial } from "@total-typescript/shoehorn";
import { MongoServerError, MongoServerSelectionError } from "mongodb";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { anyMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";

const ownedJobFilter = (job: PersistedJob) => ({
  _id: job._id,
  status: JobStatus.PROCESSING,
  claimedBy: "test-instance-id",
  claimId: null,
});

const RETRY = { maxAttempts: 3, baseRetryInterval: 100 };

describe(JobOwnership, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let ownership: JobOwnership;
  beforeEach(() => {
    ctx = createMockContext();
    ownership = new JobOwnership(ctx);
  });
  it("claims the due job with the highest priority", async () => {
    const claimed = JobFactoryHelpers.processing({ name: "email" });
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(claimed);
    await expect(ownership.claim("email", ["claim-1"])).resolves.toStrictEqual({
      jobs: [claimed],
      foundLast: false,
    });
    expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledExactlyOnceWith(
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
      { sort: { priority: -1, nextRunAt: 1, _id: 1 }, returnDocument: "after" },
    );
  });
  it("finds nothing if no job is due", async () => {
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
    await expect(ownership.claim("email", ["claim-1"])).resolves.toStrictEqual({
      jobs: [],
      foundLast: true,
    });
  });
  it("repeats a failed release, unless the driver found no server", async () => {
    ctx.mockCollection.updateMany.mockRejectedValueOnce(new Error("Failover"));
    await ownership.releaseClaims(["claim-1"]);
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(2);
    const failure = new MongoServerSelectionError("No server", fromPartial({}));
    ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);
    await expect(ownership.releaseClaims(["claim-1"])).rejects.toBe(failure);
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(3);
  });
  it("keeps a failed claim as it is and does not repeat it", async () => {
    const failure = new MongoServerError({ message: "Claim unavailable", code: 91 });
    failure.addErrorLabel("RetryableWriteError");
    ctx.mockCollection.findOneAndUpdate.mockRejectedValue(failure);
    await expect(ownership.claim("work", ["claim-1"])).rejects.toBe(failure);
    expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
  });
  describe.each([
    {
      operation: "completeOwned",
      change: "completes a job",
      overrides: {},
      set: { status: JobStatus.COMPLETED },
    },
    {
      operation: "completeOwned",
      change: "schedules the next run of a recurring job",
      overrides: { repeatInterval: "0 * * * *", failCount: 2 },
      set: { status: JobStatus.PENDING, failCount: 0 },
    },
    {
      operation: "failOwned",
      change: "schedules a retry",
      overrides: { failCount: 1 },
      set: { status: JobStatus.PENDING, failCount: 2, failReason: "Test failure" },
    },
    {
      operation: "failOwned",
      change: "fails a job without a retry left",
      overrides: { failCount: 2 },
      set: { status: JobStatus.FAILED, failCount: 3, failReason: "Test failure" },
    },
  ])("$operation", ({ operation, change, overrides, set }) => {
    const finish = async (job: PersistedJob) =>
      operation === "completeOwned"
        ? await ownership.completeOwned(job)
        : await ownership.failOwned(job, new Error("Test failure"), RETRY);

    it(`${change} with one write, and returns the stored job`, async () => {
      const job = JobFactoryHelpers.processing(overrides);
      const stored = { ...job, ...set };
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(stored);
      await expect(finish(job)).resolves.toStrictEqual(stored);
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledExactlyOnceWith(
        ownedJobFilter(job),
        objectContainingMatcher({ $set: objectContainingMatcher(set) }),
        { returnDocument: "after", projection: { data: 0 } },
      );
    });

    it("returns null if another scheduler has the job", async () => {
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      await expect(finish(JobFactoryHelpers.processing(overrides))).resolves.toBeNull();
    });
  });

  describe("completeOwned", () => {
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
  });
});
