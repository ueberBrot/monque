import { fromPartial } from "@total-typescript/shoehorn";
import { MongoBulkWriteError, MongoServerError, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { JobManager } from "@/scheduler/services/job-manager.js";
import { ConnectionError, JobStateError } from "@/shared";
import { createMockContext, JobFactory, JobFactoryHelpers } from "@tests/factories";
import {
  anyMatcher,
  anythingMatcher,
  arrayContainingMatcher,
  objectContainingMatcher,
} from "@tests/setup/matchers.js";
import { rejectionOf } from "@tests/setup/rejection.js";

/** The first read finds no jobs with a unique key, and the second reads the retried jobs. */
const mockNotificationCursor = (
  context: ReturnType<typeof createMockContext>,
  cursor: AsyncIterable<unknown>,
): void => {
  const noUniqueJobs = {
    async *[Symbol.asyncIterator]() {
      yield* [];
    },
  };

  for (const result of [noUniqueJobs, cursor]) {
    context.mockCollection.find.mockReturnValueOnce(
      fromPartial<ReturnType<typeof context.mockCollection.find>>(result),
    );
  }
};

const mockRetryNotificationDocs = (
  context: ReturnType<typeof createMockContext>,
  docs = JobFactory.buildList(1),
): void => {
  const mockCursor = {
    async *[Symbol.asyncIterator]() {
      yield* docs;
    },
  };

  mockNotificationCursor(context, mockCursor);
};

const mockRetriedCount = (
  context: ReturnType<typeof createMockContext>,
  modifiedCount: number,
): void => {
  context.mockCollection.updateMany.mockResolvedValueOnce({
    modifiedCount,
    acknowledged: true,
    matchedCount: modifiedCount,
    upsertedCount: 0,
    upsertedId: null,
  });
};

describe(JobManager, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let manager: JobManager;
  beforeEach(() => {
    ctx = createMockContext();
    manager = new JobManager({ ...ctx, clearStatsCache: () => {} });
  });
  afterEach(() => {
    vi.clearAllMocks();
  });
  it("clears cached statistics also when a listener fails after the write", async () => {
    const clearStatsCache = vi.fn<() => void>();
    const failure = new Error("Listener failed after persistence");
    manager = new JobManager({
      ...ctx,
      clearStatsCache,
      emit: () => {
        throw failure;
      },
    });
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(JobFactoryHelpers.cancelled());
    await expect(manager.cancelJob(new ObjectId().toHexString())).rejects.toMatchObject({
      cause: failure,
    });
    expect(clearStatsCache).toHaveBeenCalledOnce();
  });
  describe("cancelJob", () => {
    it("should cancel a pending job", async () => {
      const jobId = new ObjectId();
      const cancelledJob = JobFactoryHelpers.cancelled({ _id: jobId, name: "cancel-test" });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(cancelledJob);
      const job = await manager.cancelJob(jobId.toString());
      expect(job).not.toBeNull();
      expect(job?.status).toBe(JobStatus.CANCELLED);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:cancelled" }));
    });
    it("should return null for non-existent job", async () => {
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(null);
      const job = await manager.cancelJob(new ObjectId().toString());
      expect(job).toBeNull();
    });
    it("should throw JobStateError when cancelling a processing job", async () => {
      const jobId = new ObjectId();
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);
      await expect(manager.cancelJob(jobId.toString())).rejects.toBeInstanceOf(JobStateError);
    });
    it("should return existing job if already cancelled", async () => {
      const jobId = new ObjectId();
      const cancelledJob = JobFactoryHelpers.cancelled({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(cancelledJob);
      const job = await manager.cancelJob(jobId.toString());
      expect(job?.status).toBe(JobStatus.CANCELLED);
      expect(vi.mocked(ctx.mockCollection.findOneAndUpdate).mock.calls.length).toBeGreaterThan(0);
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "job:cancelled" }),
      );
    });
  });
  describe("retryJob", () => {
    it("should retry a failed job", async () => {
      const jobId = new ObjectId();
      const previousRunAt = new Date("2025-01-01T00:00:00.000Z");

      const failedJob = Object.freeze(
        JobFactoryHelpers.failed({
          _id: jobId,
          nextRunAt: previousRunAt,
          updatedAt: previousRunAt,
          lockedAt: previousRunAt,
          claimedBy: "previous-instance",
          claimId: "previous-claim",
          leaseExpiresAt: previousRunAt,
          lastHeartbeat: previousRunAt,
        }),
      );

      const originalJob = { ...failedJob };
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(failedJob);

      const expectedUnset = {
        failReason: "",
        lockedAt: "",
        claimedBy: "",
        claimId: "",
        leaseExpiresAt: "",
        lastHeartbeat: "",
      };

      const job = await manager.retryJob(jobId.toString());
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledWith(
        objectContainingMatcher({ _id: jobId }),
        {
          $set: {
            status: JobStatus.PENDING,
            failCount: 0,
            nextRunAt: job?.nextRunAt,
            updatedAt: job?.updatedAt,
          },
          $unset: expectedUnset,
        },
        objectContainingMatcher({ returnDocument: "before" }),
      );
      expect({
        status: job?.status,
        failCount: job?.failCount,
        nextRunAt: job?.nextRunAt,
        updatedAt: job?.updatedAt,
        remainingCleanupFields: Object.keys(expectedUnset).filter(
          (field) => job !== null && field in job,
        ),
        originalJob: failedJob,
      }).toStrictEqual({
        status: JobStatus.PENDING,
        failCount: 0,
        nextRunAt: anyMatcher(Date),
        updatedAt: job?.nextRunAt,
        remainingCleanupFields: [],
        originalJob,
      });
      expect(job?.nextRunAt).not.toStrictEqual(previousRunAt);
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith(failedJob.name, job?.nextRunAt);
      expect(ctx.emitHistory).toContainEqual({
        event: "job:retried",
        payload: { job, previousStatus: JobStatus.FAILED },
      });
    });
    it("should retry a cancelled job", async () => {
      const jobId = new ObjectId();
      const cancelledJob = JobFactoryHelpers.cancelled({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(cancelledJob);
      const job = await manager.retryJob(jobId.toString());
      expect(job?.status).toBe(JobStatus.PENDING);
    });
    it("should throw JobStateError when retrying a pending job", async () => {
      const jobId = new ObjectId();
      const pendingJob = JobFactory.build({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(pendingJob);
      await expect(manager.retryJob(jobId.toString())).rejects.toBeInstanceOf(JobStateError);
    });
    it("should return null for non-existent job", async () => {
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(null);
      const job = await manager.retryJob(new ObjectId().toString());
      expect(job).toBeNull();
    });
  });
  describe("rescheduleJob", () => {
    it("should reschedule a pending job to new time", async () => {
      const jobId = new ObjectId();
      const newRunAt = new Date(Date.now() + 3_600_000);
      const rescheduledJob = JobFactory.build({ _id: jobId, nextRunAt: newRunAt });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(rescheduledJob);
      const job = await manager.rescheduleJob(jobId.toString(), newRunAt);
      expect(job?.nextRunAt).toStrictEqual(newRunAt);
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith(rescheduledJob.name, newRunAt);
    });
    it("should throw JobStateError when rescheduling a processing job", async () => {
      const jobId = new ObjectId();
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);
      await expect(manager.rescheduleJob(jobId.toString(), new Date())).rejects.toBeInstanceOf(
        JobStateError,
      );
    });
    it("should return null for non-existent job", async () => {
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(null);
      const job = await manager.rescheduleJob(new ObjectId().toString(), new Date());
      expect(job).toBeNull();
    });
  });
  it("wakes the scheduler before it reports a retried job, and after it reports retried jobs", async () => {
    const order: string[] = [];
    manager = new JobManager({
      ...ctx,
      clearStatsCache: () => {},
      emit: (event) => {
        order.push(event);

        return true;
      },
      notifyPendingJob: () => {
        order.push("wakeup");
      },
    });
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(JobFactoryHelpers.failed());
    await manager.retryJob(new ObjectId().toHexString());
    mockRetriedCount(ctx, 1);
    mockRetryNotificationDocs(ctx);
    await manager.retryJobs({});

    expect(order).toStrictEqual(["wakeup", "job:retried", "jobs:retried", "wakeup"]);
  });
  it("clears cached statistics also when no job can match the filter", async () => {
    const clearStatsCache = vi.fn<() => void>();
    manager = new JobManager({ ...ctx, clearStatsCache });
    await manager.cancelJobs({ status: JobStatus.FAILED });
    await manager.retryJobs({ status: JobStatus.PENDING });
    expect(clearStatsCache).toHaveBeenCalledTimes(2);
  });
  describe("when a bulk retry of two jobs fails", () => {
    const [first, second] = JobFactory.buildList(2);

    const failBulk = (code: number, writeErrors: { code: number; index: number }[]) => {
      ctx.mockCollection.find.mockReturnValueOnce(
        fromPartial<ReturnType<typeof ctx.mockCollection.find>>({
          async *[Symbol.asyncIterator]() {
            yield* [first, second];
          },
        }),
      );
      mockRetriedCount(ctx, 1);

      const failure = new MongoBulkWriteError(
        { code, message: "Write failed" },
        fromPartial({
          modifiedCount: 0,
          getWriteErrors: () => writeErrors,
          getWriteConcernError: () => {},
        }),
      );

      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(failure);

      return failure;
    };

    it.each([
      { label: "the database rejects the command", code: 50, writeErrors: [] },
      {
        label: "one write fails for another reason than its unique key",
        code: 11_000,
        writeErrors: [
          { code: 11_000, index: 0 },
          { code: 121, index: 1 },
        ],
      },
    ])("rejects and announces the jobs before it if $label", async ({ code, writeErrors }) => {
      const cause = failBulk(code, writeErrors);
      await expect(manager.retryJobs({ name: "mail" })).rejects.toMatchObject({ cause });
      expect(ctx.mockCollection.updateOne).not.toHaveBeenCalled();
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("mail", anyMatcher(Date));
      expect(ctx.emitHistory).toStrictEqual([{ event: "jobs:retried", payload: { count: 1 } }]);
    });
    it("retries a job whose unique key became free in the meantime", async () => {
      failBulk(11_000, [{ code: 11_000, index: 1 }]);
      ctx.mockCollection.updateOne.mockResolvedValueOnce({
        modifiedCount: 1,
        acknowledged: true,
        matchedCount: 1,
        upsertedCount: 0,
        upsertedId: null,
      });
      mockRetryNotificationDocs(ctx);
      await expect(manager.retryJobs({})).resolves.toStrictEqual({ count: 2, errors: [] });
      expect(ctx.mockCollection.updateOne.mock.calls[0]?.[0]).toMatchObject({ _id: second?._id });
    });
  });
  it("reads jobs from the primary, because a secondary can miss a recent failure", async () => {
    mockRetryNotificationDocs(ctx);
    mockRetriedCount(ctx, 1);
    ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
    ctx.mockCollection.findOne.mockResolvedValue(null);
    await manager.retryJobs({});
    await manager.retryJob(new ObjectId().toString());

    const options = [
      ...ctx.mockCollection.find.mock.calls,
      ...ctx.mockCollection.findOne.mock.calls,
    ].map(([, readOptions]) => readOptions?.readPreference);

    expect(options).toStrictEqual(["primary", "primary", "primary"]);
  });
  describe("cancelJob - race conditions", () => {
    it("should throw JobStateError when job status changes during cancellation", async () => {
      const jobId = new ObjectId();
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      // findOneAndUpdate returns null (another process changed the status)
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      // Fallback findOne returns the changed job
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);
      const error = await rejectionOf(manager.cancelJob(jobId.toString()));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error.message).toMatch(/Cannot cancel job in status 'processing'/u);
    });
  });
  describe("retryJob - race conditions", () => {
    it("should throw JobStateError when job status changes during retry", async () => {
      const jobId = new ObjectId();
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      // findOneAndUpdate returns null (another process changed the status)
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      // Fallback findOne returns changed job
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);
      const error = await rejectionOf(manager.retryJob(jobId.toString()));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error.message).toMatch(/Cannot retry job in status 'processing'/u);
    });
  });
  describe("rescheduleJob - race conditions", () => {
    it("should throw JobStateError when job status changes during reschedule", async () => {
      const jobId = new ObjectId();
      const newRunAt = new Date(Date.now() + 3_600_000);
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      // findOneAndUpdate returns null (another process changed the status)
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      // Fallback findOne returns changed job
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);

      const error = await rejectionOf(manager.rescheduleJob(jobId.toString(), newRunAt));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error.message).toMatch(/Cannot reschedule job in status 'processing'/u);
    });
  });
  describe("deleteJob", () => {
    it("should delete job and return true", async () => {
      const jobId = new ObjectId();
      vi.spyOn(ctx.mockCollection, "deleteOne").mockResolvedValueOnce({
        deletedCount: 1,
        acknowledged: true,
      });
      const result = await manager.deleteJob(jobId.toString());
      expect(result).toBe(true);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:deleted" }));
    });
    it("should return false for non-existent job", async () => {
      vi.spyOn(ctx.mockCollection, "deleteOne").mockResolvedValueOnce({
        deletedCount: 0,
        acknowledged: true,
      });
      const result = await manager.deleteJob(new ObjectId().toString());
      expect(result).toBe(false);
    });
    it("should emit job:deleted event with jobId", async () => {
      const jobId = new ObjectId();
      vi.spyOn(ctx.mockCollection, "deleteOne").mockResolvedValueOnce({
        deletedCount: 1,
        acknowledged: true,
      });
      await manager.deleteJob(jobId.toString());
      const deleteEvent = ctx.emitHistory.find((e) => e.event === "job:deleted");
      expect(deleteEvent).toMatchObject({
        event: "job:deleted",
        payload: { jobId: jobId.toString() },
      });
    });
  });
  describe("cancelJob - error handling", () => {
    it("should wrap DB errors in ConnectionError", async () => {
      const jobId = new ObjectId();
      const dbError = new Error("MongoNetworkError: connection pool closed");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(dbError);
      const error = await rejectionOf(manager.cancelJob(jobId.toString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect({
        errorMessage: error.message,
        errorCause: Object.is(error.cause, dbError),
      }).toStrictEqual({
        errorMessage: `Failed to cancel job: ${dbError.message}`,
        errorCause: true,
      });
    });
    it("should preserve JobStateError when thrown", async () => {
      const jobId = new ObjectId();

      const stateError = new JobStateError(
        "Cannot cancel",
        jobId.toString(),
        "processing",
        "cancel",
      );

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(stateError);
      const error = await rejectionOf(manager.cancelJob(jobId.toString()));
      expect(error).toBe(stateError);
      expect(error).not.toBeInstanceOf(ConnectionError);
    });
  });
  describe("retryJob - error handling", () => {
    it("should wrap DB errors in ConnectionError", async () => {
      const jobId = new ObjectId();
      const dbError = new Error("MongoNetworkError: socket timeout");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(dbError);
      const error = await rejectionOf(manager.retryJob(jobId.toString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect({
        errorMessage: error.message,
        errorCause: Object.is(error.cause, dbError),
      }).toStrictEqual({
        errorMessage: `Failed to retry job: ${dbError.message}`,
        errorCause: true,
      });
    });
    it("reports a conflict in an application index that contains the unique key as a database error", async () => {
      const conflict = new MongoServerError({
        message: "Duplicate key",
        code: 11_000,
        keyPattern: { name: 1, uniqueKey: 1, region: 1 },
      });

      ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(conflict);
      const error = await rejectionOf(manager.retryJob(new ObjectId().toString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.cause).toBe(conflict);
    });
    it("should preserve JobStateError when thrown", async () => {
      const jobId = new ObjectId();
      const pendingJob = JobFactory.build({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(pendingJob);
      const error = await rejectionOf(manager.retryJob(jobId.toString()));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error).not.toBeInstanceOf(ConnectionError);
    });
  });
  describe("rescheduleJob - error handling", () => {
    it("should wrap DB errors in ConnectionError", async () => {
      const jobId = new ObjectId();
      const dbError = new Error("MongoNetworkError: connection refused");
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(dbError);

      const error = await rejectionOf(manager.rescheduleJob(jobId.toString(), new Date()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect({
        errorMessage: error.message,
        errorCause: Object.is(error.cause, dbError),
      }).toStrictEqual({
        errorMessage: `Failed to reschedule job: ${dbError.message}`,
        errorCause: true,
      });
    });
    it("should preserve JobStateError when thrown", async () => {
      const jobId = new ObjectId();
      const processingJob = JobFactoryHelpers.processing({ _id: jobId });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(processingJob);

      const error = await rejectionOf(manager.rescheduleJob(jobId.toString(), new Date()));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error).not.toBeInstanceOf(ConnectionError);
    });
  });
  describe("deleteJob - error handling", () => {
    it("should wrap DB errors in ConnectionError", async () => {
      const jobId = new ObjectId();
      const dbError = new Error("MongoNetworkError: connection pool exhausted");
      vi.spyOn(ctx.mockCollection, "deleteOne").mockRejectedValueOnce(dbError);
      const error = await rejectionOf(manager.deleteJob(jobId.toString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect({
        errorMessage: error.message,
        errorCause: Object.is(error.cause, dbError),
      }).toStrictEqual({
        errorMessage: `Failed to delete job: ${dbError.message}`,
        errorCause: true,
      });
    });
    it("should wrap non-Error thrown values in ConnectionError", async () => {
      const jobId = new ObjectId();
      vi.spyOn(ctx.mockCollection, "deleteOne").mockRejectedValueOnce("String error");
      const error = await rejectionOf(manager.deleteJob(jobId.toString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe("Failed to delete job: Unknown error during deleteJob");
      expect(error).not.toHaveProperty("cause");
    });
  });
  // ─────────────────────────────────────────────────────────────────────────────
  // Bulk Operations Tests
  // ─────────────────────────────────────────────────────────────────────────────
  describe("cancelJobs", () => {
    it("should cancel all pending jobs matching filter via updateMany", async () => {
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 3,
        matchedCount: 3,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.cancelJobs({ name: "bulk-cancel" });
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      const [cancelCall] = vi.mocked(ctx.mockCollection.updateMany).mock.calls;
      expect(cancelCall).toBeDefined();
      const [query, update] = cancelCall ?? [];
      expect({
        query,
        update,
        result,
      }).toStrictEqual({
        query: objectContainingMatcher({ status: "pending" }),
        update: objectContainingMatcher({
          $set: objectContainingMatcher({ status: "cancelled" }),
        }),
        result: { count: 3, errors: [] },
      });
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({ event: "jobs:cancelled", payload: { count: 3 } }),
      );
    });
    it("should return count 0 when no jobs match", async () => {
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 0,
        matchedCount: 0,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.cancelJobs({ name: "no-match" });
      expect(result).toStrictEqual({ count: 0, errors: [] });
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "jobs:cancelled" }),
      );
    });
    it("should return count 0 when filter status does not include pending", async () => {
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 0,
        matchedCount: 0,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.cancelJobs({ status: JobStatus.PROCESSING });
      expect({
        result,
        mockCollectionUpdateManyMockCallsLength: ctx.mockCollection.updateMany.mock.calls.length,
      }).toStrictEqual({
        result: { count: 0, errors: [] },
        mockCollectionUpdateManyMockCallsLength: 0,
      });
    });
    it("should cancel jobs when filter status includes pending", async () => {
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 3,
        matchedCount: 3,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.cancelJobs({ status: JobStatus.PENDING });
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      const [call] = vi.mocked(ctx.mockCollection.updateMany).mock.calls;
      expect(call).toBeDefined();
      const [query] = call ?? [];
      expect({
        query,
        result,
      }).toStrictEqual({
        query: objectContainingMatcher({ status: "pending" }),
        result: { count: 3, errors: [] },
      });
    });
  });
  describe("retryJobs", () => {
    it("notifies each retried job as the cursor yields it", async () => {
      const firstRunAt = new Date("2026-01-01T00:00:01.000Z");
      const secondRunAt = new Date("2026-01-01T00:00:02.000Z");
      let notificationsBeforeSecondJob = -1;

      const mockCursor = {
        async *[Symbol.asyncIterator]() {
          yield { name: "first", nextRunAt: firstRunAt };
          notificationsBeforeSecondJob = vi.mocked(ctx.notifyPendingJob).mock.calls.length;
          yield { name: "second", nextRunAt: secondRunAt };
        },
      };

      mockNotificationCursor(ctx, mockCursor);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 2,
        matchedCount: 2,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      await manager.retryJobs({});
      expect(notificationsBeforeSecondJob).toBe(1);
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith("first", firstRunAt);
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith("second", secondRunAt);
    });
    it("closes the retry notification cursor before recovering a callback failure", async () => {
      const notificationError = new Error("Notification callback failed");

      const nextRunAt = new Date("2026-01-01T00:00:01.000Z");
      let cursorClosed = false;
      let secondJobRead = false;

      const cursor = {
        async *[Symbol.asyncIterator]() {
          try {
            yield { name: "first", nextRunAt };
            secondJobRead = true;
            yield { name: "second", nextRunAt };
          } finally {
            cursorClosed = true;
          }
        },
      };

      mockNotificationCursor(ctx, cursor);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 2,
        matchedCount: 2,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      vi.mocked(ctx.notifyPendingJob).mockImplementationOnce(() => {
        throw notificationError;
      });
      const result = await manager.retryJobs({ name: "bulk-retry" });
      expect({
        result,
        cursorClosed,
        secondJobRead,
      }).toStrictEqual({
        result: { count: 2, errors: [] },
        cursorClosed: true,
        secondJobRead: false,
      });
      expect(ctx.emitHistory).toContainEqual({
        event: "job:error",
        payload: { error: notificationError },
      });
      expect(ctx.notifyPendingJob).toHaveBeenCalledTimes(2);
      expect(ctx.notifyPendingJob).toHaveBeenLastCalledWith("bulk-retry", anyMatcher(Date));
    });
    it("should retry all failed/cancelled jobs via updateMany with pipeline", async () => {
      const bulkEmail = JobFactory.build({
        name: "bulk-email",
        nextRunAt: new Date("2026-01-01T00:00:01.000Z"),
      });

      const bulkReport = JobFactory.build({
        name: "bulk-report",
        nextRunAt: new Date("2026-01-01T00:00:02.000Z"),
      });

      const notificationJobs = [bulkEmail, bulkReport];
      mockRetryNotificationDocs(ctx, notificationJobs);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 5,
        matchedCount: 5,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.retryJobs({});
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      const [retryCall] = vi.mocked(ctx.mockCollection.updateMany).mock.calls;
      const [query, update] = retryCall ?? [];
      expect({
        query,
        result,
        arrayIsArrayUpdate: Array.isArray(update),
      }).toStrictEqual({
        query: objectContainingMatcher({ status: { $in: ["failed", "cancelled"] } }),
        arrayIsArrayUpdate: true,
        result: { count: 5, errors: [] },
      });
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({ event: "jobs:retried", payload: { count: 5 } }),
      );
      expect(ctx.mockCollection.find).toHaveBeenCalledWith(
        {
          status: JobStatus.PENDING,
          updatedAt: anyMatcher(Date),
        },
        { projection: { name: 1, nextRunAt: 1 }, readPreference: "primary" },
      );
      expect(ctx.notifyPendingJob.mock.calls).toStrictEqual(
        arrayContainingMatcher([
          ["bulk-email", bulkEmail.nextRunAt],
          ["bulk-report", bulkReport.nextRunAt],
        ]),
      );
    });
    it("retains the name and date scope while replacing terminal status for retry notifications", async () => {
      const olderThan = new Date("2026-02-01T00:00:00.000Z");
      const newerThan = new Date("2026-01-01T00:00:00.000Z");
      const scope = { name: "bulk-retry", olderThan, newerThan };
      mockRetryNotificationDocs(ctx, []);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 3,
        matchedCount: 3,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.retryJobs({ ...scope, status: JobStatus.FAILED });
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      const [retryCall] = vi.mocked(ctx.mockCollection.updateMany).mock.calls;
      const [query] = retryCall ?? [];
      expect(query).toStrictEqual({
        name: scope.name,
        status: JobStatus.FAILED,
        uniqueKey: { $exists: false },
        createdAt: { $lt: olderThan, $gt: newerThan },
      });
      expect(ctx.mockCollection.find).toHaveBeenCalledWith(
        {
          name: scope.name,
          status: JobStatus.PENDING,
          createdAt: { $lt: olderThan, $gt: newerThan },
          updatedAt: anyMatcher(Date),
        },
        { projection: { name: 1, nextRunAt: 1 }, readPreference: "primary" },
      );
      expect(result).toStrictEqual({ count: 3, errors: [] });
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith(scope.name, anyMatcher(Date));
    });
    it("should return count 0 when filter status does not include retryable statuses", async () => {
      const result = await manager.retryJobs({ status: JobStatus.COMPLETED });
      expect({
        result,
        mockCollectionUpdateManyMockCallsLength: ctx.mockCollection.updateMany.mock.calls.length,
      }).toStrictEqual({
        result: { count: 0, errors: [] },
        mockCollectionUpdateManyMockCallsLength: 0,
      });
    });
    it("should return count 0 when no jobs match", async () => {
      mockRetryNotificationDocs(ctx, []);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 0,
        matchedCount: 0,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.retryJobs({ name: "no-match" });
      expect(result).toStrictEqual({ count: 0, errors: [] });
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "jobs:retried" }),
      );
    });
    it("should keep bulk retry successful when notification lookup fails", async () => {
      const notificationError = new Error("Notification lookup failed");

      const mockCursor = {
        async *[Symbol.asyncIterator]() {
          yield await Promise.reject(notificationError);
        },
      };

      mockNotificationCursor(ctx, mockCursor);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 1,
        matchedCount: 1,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      const result = await manager.retryJobs({ name: "bulk-retry" });
      expect(result).toStrictEqual({ count: 1, errors: [] });
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({
          event: "job:error",
          payload: { error: notificationError },
        }),
      );
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith("bulk-retry", anyMatcher(Date));
    });
    it("should use pipeline-style update with $rand stagger", async () => {
      mockRetryNotificationDocs(ctx, []);
      vi.spyOn(ctx.mockCollection, "updateMany").mockResolvedValueOnce({
        modifiedCount: 1,
        matchedCount: 1,
        acknowledged: true,
        upsertedCount: 0,
        upsertedId: null,
      });
      await manager.retryJobs({ status: JobStatus.FAILED });
      const [pipelineCall] = vi.mocked(ctx.mockCollection.updateMany).mock.calls;
      expect(pipelineCall).toBeDefined();
      const [, update] = pipelineCall ?? [];
      expect(update).toBeInstanceOf(Array);
      const [setStage]: unknown[] = Array.isArray(update) ? update : [];
      expect(setStage).toMatchObject({
        $set: {
          nextRunAt: {
            $add: [anythingMatcher(), { $multiply: arrayContainingMatcher([{ $rand: {} }]) }],
          },
        },
      });
    });
  });
  describe("deleteJobs", () => {
    it("should delete multiple jobs matching filter", async () => {
      vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValueOnce({
        deletedCount: 5,
        acknowledged: true,
      });
      const result = await manager.deleteJobs({ status: JobStatus.COMPLETED });
      expect({
        resultCount: result.count,
        resultErrorsLength: result.errors.length,
      }).toStrictEqual({
        resultCount: 5,
        resultErrorsLength: 0,
      });
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({
          event: "jobs:deleted",
          payload: { count: 5 },
        }),
      );
    });
    it("should return zero count when no jobs match", async () => {
      vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValueOnce({
        deletedCount: 0,
        acknowledged: true,
      });
      const result = await manager.deleteJobs({ name: "non-existent" });
      expect({
        resultCount: result.count,
        resultErrorsLength: result.errors.length,
      }).toStrictEqual({
        resultCount: 0,
        resultErrorsLength: 0,
      });
    });
  });
  describe("job id validation", () => {
    it("should return null without querying for invalid cancel ids", async () => {
      const result = await manager.cancelJob("not-an-object-id");
      expect({
        result,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
        mockCollectionFindOneMockCallsLength: ctx.mockCollection.findOne.mock.calls.length,
      }).toStrictEqual({
        result: null,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
        mockCollectionFindOneMockCallsLength: 0,
      });
    });
    it("should return null without querying for invalid retry ids", async () => {
      const result = await manager.retryJob("not-an-object-id");
      expect({
        result,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
        mockCollectionFindOneMockCallsLength: ctx.mockCollection.findOne.mock.calls.length,
      }).toStrictEqual({
        result: null,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
        mockCollectionFindOneMockCallsLength: 0,
      });
    });
    it("should return null without querying for invalid reschedule ids", async () => {
      const result = await manager.rescheduleJob("not-an-object-id", new Date());
      expect({
        result,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
        mockCollectionFindOneMockCallsLength: ctx.mockCollection.findOne.mock.calls.length,
      }).toStrictEqual({
        result: null,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
        mockCollectionFindOneMockCallsLength: 0,
      });
    });
  });
});
