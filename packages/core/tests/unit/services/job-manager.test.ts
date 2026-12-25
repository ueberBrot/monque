import { fromPartial } from "@total-typescript/shoehorn";
import { MongoBulkWriteError, MongoServerError, ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobStatusType } from "@/jobs";
import { JobManager } from "@/scheduler/services/job-manager.js";
import { ConnectionError, JobStateError } from "@/shared";
import { createMockContext, JobFactory, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher, anythingMatcher } from "@tests/setup/matchers.js";
import { rejectionOf } from "@tests/setup/rejection.js";

const updateResult = (modifiedCount: number) => ({
  modifiedCount,
  acknowledged: true,
  matchedCount: modifiedCount,
  upsertedCount: 0,
  upsertedId: null,
});

const JOB_ACTIONS = [
  {
    operation: "cancelJob",
    run: async (manager: JobManager, id: string) => await manager.cancelJob(id),
    action: "cancel job",
    refusal: "Cannot cancel job in status 'processing'",
  },
  {
    operation: "retryJob",
    run: async (manager: JobManager, id: string) => await manager.retryJob(id),
    action: "retry job",
    refusal: "Cannot retry job in status 'processing'",
  },
  {
    operation: "rescheduleJob",
    run: async (manager: JobManager, id: string) => await manager.rescheduleJob(id, new Date(0)),
    action: "reschedule job",
    refusal: "Cannot reschedule job in status 'processing'",
  },
  {
    operation: "setJobPriority",
    run: async (manager: JobManager, id: string) => await manager.setJobPriority(id, 1),
    action: "change job priority",
    refusal: "Cannot change priority of job in status 'processing'",
  },
] as const;

describe(JobManager, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let clearStatsCache: ReturnType<typeof vi.fn<() => void>>;
  let manager: JobManager;

  beforeEach(() => {
    ctx = createMockContext();
    clearStatsCache = vi.fn<() => void>();
    manager = new JobManager({ ...ctx, clearStatsCache });
  });

  const returnFromFind = (cursor: AsyncIterable<unknown>) => {
    ctx.mockCollection.find.mockReturnValueOnce(
      fromPartial<ReturnType<typeof ctx.mockCollection.find>>(cursor),
    );
  };

  /** A bulk retry writes `count` jobs. It first reads those with a unique key, then all retried ones. */
  const retryMany = (
    count: number,
    retried: () => AsyncGenerator,
    unique: readonly unknown[] = [],
  ) => {
    ctx.mockCollection.updateMany.mockResolvedValueOnce(updateResult(count));
    returnFromFind({
      async *[Symbol.asyncIterator]() {
        yield* unique;
      },
    });
    returnFromFind({ [Symbol.asyncIterator]: retried });
  };

  describe.each(JOB_ACTIONS)("$operation", ({ run, action, refusal }) => {
    it("refuses a job that another process claimed", async () => {
      const job = JobFactoryHelpers.processing();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      ctx.mockCollection.findOne.mockResolvedValueOnce(job);
      const error = await rejectionOf(run(manager, job._id.toHexString()));
      expect(error).toBeInstanceOf(JobStateError);
      expect(error.message).toBe(refusal);
    });

    it("returns null for a job that does not exist, and reads the primary to know", async () => {
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      ctx.mockCollection.findOne.mockResolvedValueOnce(null);
      const id = new ObjectId();
      await expect(run(manager, id.toHexString())).resolves.toBeNull();
      expect(ctx.mockCollection.findOne).toHaveBeenCalledExactlyOnceWith(
        { _id: id },
        { readPreference: "primary" },
      );
    });

    it("returns null for an invalid ID without a query", async () => {
      await expect(run(manager, "not-an-object-id")).resolves.toBeNull();
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
      expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
    });

    it("reports a database error, and clears the statistics", async () => {
      const cause = new MongoServerError({ message: "not primary", code: 10_107 });
      ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(cause);
      const error = await rejectionOf(run(manager, new ObjectId().toHexString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error).toMatchObject({ cause, message: `Failed to ${action}: ${cause.message}` });
      expect(clearStatsCache).toHaveBeenCalledOnce();
    });
  });

  describe("cancelJob", () => {
    it("returns a job that is already cancelled without another event", async () => {
      const job = JobFactoryHelpers.cancelled();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      ctx.mockCollection.findOne.mockResolvedValueOnce(job);
      await expect(manager.cancelJob(job._id.toHexString())).resolves.toStrictEqual(job);
      expect(ctx.emitHistory).toStrictEqual([]);
    });

    it("clears the statistics when a listener fails after the write", async () => {
      const cause = new Error("Listener failed");
      ctx.emit.mockImplementationOnce(() => {
        throw cause;
      });
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(JobFactoryHelpers.cancelled());
      await expect(manager.cancelJob(new ObjectId().toHexString())).rejects.toMatchObject({
        cause,
      });
      expect(clearStatsCache).toHaveBeenCalledOnce();
    });
  });

  describe("retryJob", () => {
    it.each([JobStatus.FAILED, JobStatus.CANCELLED])(
      "returns a %s job as it is stored now, and wakes the scheduler before the event",
      async (previousStatus) => {
        const old = new Date("2025-01-01T00:00:00.000Z");

        const claim = {
          lockedAt: old,
          claimedBy: "previous-instance",
          claimId: "previous-claim",
          leaseExpiresAt: old,
          lastHeartbeat: old,
          failReason: "Out of retries",
        };

        const stored = JobFactory.build({
          ...claim,
          status: previousStatus,
          failCount: 3,
          nextRunAt: old,
          updatedAt: old,
        });

        const order: string[] = [];
        ctx.notifyPendingJob.mockImplementationOnce(() => {
          order.push("wakeup");
        });
        ctx.emit.mockImplementationOnce((event) => {
          order.push(event);

          return true;
        });
        ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(stored);
        const job = await manager.retryJob(stored._id.toHexString());
        const [, update] = ctx.mockCollection.findOneAndUpdate.mock.calls[0] ?? [];

        expect(update).toStrictEqual({
          $set: {
            status: JobStatus.PENDING,
            failCount: 0,
            nextRunAt: anyMatcher(Date),
            updatedAt: job?.nextRunAt,
          },
          $unset: Object.fromEntries(Object.keys(claim).map((field) => [field, ""])),
        });
        expect(job).toStrictEqual({
          _id: stored._id,
          name: stored.name,
          data: stored.data,
          priority: 0,
          createdAt: stored.createdAt,
          status: JobStatus.PENDING,
          failCount: 0,
          nextRunAt: job?.updatedAt,
          updatedAt: anyMatcher(Date),
        });
        expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(stored.name, job?.nextRunAt);
        expect(ctx.emit).toHaveBeenCalledExactlyOnceWith("job:retried", { job, previousStatus });
        expect(order).toStrictEqual(["wakeup", "job:retried"]);
      },
    );

    it("reports a conflict in an application index that contains the unique key as a database error", async () => {
      const cause = new MongoServerError({
        message: "Duplicate key",
        code: 11_000,
        keyPattern: { name: 1, uniqueKey: 1, region: 1 },
      });

      ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(cause);
      const error = await rejectionOf(manager.retryJob(new ObjectId().toHexString()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.cause).toBe(cause);
    });
  });

  it("wakes the scheduler for the new time of a rescheduled job", async () => {
    const job = JobFactory.build({ nextRunAt: new Date("2030-01-01T00:00:00.000Z") });
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
    await expect(
      manager.rescheduleJob(job._id.toHexString(), job.nextRunAt),
    ).resolves.toStrictEqual(job);
    expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(job.name, job.nextRunAt);
  });

  it("reports a rejection without an Error", async () => {
    ctx.mockCollection.deleteOne.mockRejectedValueOnce("String error");
    const error = await rejectionOf(manager.deleteJob(new ObjectId().toHexString()));
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error.message).toBe("Failed to delete job: Unknown error during deleteJob");
    expect(error).not.toHaveProperty("cause");
  });

  it.each([
    {
      operation: "deleteJob",
      run: async () => await manager.deleteJob(new ObjectId().toHexString()),
    },
    { operation: "deleteJobs", run: async () => await manager.deleteJobs({}) },
  ])("$operation clears the statistics, also if the database fails", async ({ run }) => {
    const failure = new Error("Unavailable");
    ctx.mockCollection.deleteOne.mockRejectedValue(failure);
    ctx.mockCollection.deleteMany.mockRejectedValue(failure);
    await expect(run()).rejects.toBeInstanceOf(ConnectionError);
    expect(clearStatsCache).toHaveBeenCalledOnce();
  });

  it.each<{ operation: "cancelJobs" | "retryJobs"; status: JobStatusType }>([
    { operation: "cancelJobs", status: JobStatus.PROCESSING },
    { operation: "retryJobs", status: JobStatus.COMPLETED },
  ])(
    "$operation writes nothing if it cannot change $status jobs",
    async ({ operation, status }) => {
      await expect(manager[operation]({ status })).resolves.toStrictEqual({ count: 0, errors: [] });
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalled();
      expect(clearStatsCache).toHaveBeenCalledOnce();
    },
  );

  describe("retryJobs", () => {
    it("keeps the name and the dates of the filter for the write and for the wakeups", async () => {
      const createdBefore = new Date("2026-02-01T00:00:00.000Z");
      const createdAfter = new Date("2026-01-01T00:00:00.000Z");
      const scope = { name: "mail", createdAt: { $lt: createdBefore, $gt: createdAfter } };
      retryMany(3, async function* none() {});
      const filter = { createdBefore, createdAfter, name: "mail", status: JobStatus.FAILED };
      await expect(manager.retryJobs(filter)).resolves.toStrictEqual({ count: 3, errors: [] });
      const primary = { readPreference: "primary" };
      expect(ctx.mockCollection.updateMany.mock.calls[0]?.slice(0, 2)).toMatchObject([
        { ...scope, status: JobStatus.FAILED, uniqueKey: { $exists: false } },
        [
          {
            $set: {
              nextRunAt: { $add: [anythingMatcher(), { $multiply: [{ $rand: {} }, 30_000] }] },
            },
          },
          {},
        ],
      ]);
      expect(ctx.mockCollection.find.mock.calls).toMatchObject([
        [scope, primary],
        [
          { ...scope, status: JobStatus.PENDING, updatedAt: anyMatcher(Date) },
          { projection: { name: 1, nextRunAt: 1 }, ...primary },
        ],
      ]);
      // The jobs can be gone already, so the wakeup is for the whole filter.
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("mail", anyMatcher(Date));
    });

    it("reports the retried jobs, and then wakes the scheduler for each one that it reads", async () => {
      const runAt = new Date("2026-01-01T00:00:01.000Z");
      const wakeups: (number | string)[] = [];
      retryMany(3, async function* jobs() {
        wakeups.push(ctx.emitHistory.length);
        yield { name: "first", nextRunAt: runAt };
        wakeups.push(ctx.notifyPendingJob.mock.calls.length);
        yield { name: "second", nextRunAt: runAt };
        yield { name: 5, nextRunAt: null };
      });
      await manager.retryJobs({});
      expect(wakeups).toStrictEqual([1, 1]);
      expect(ctx.emitHistory).toStrictEqual([{ event: "jobs:retried", payload: { count: 3 } }]);
      expect(ctx.notifyPendingJob.mock.calls).toStrictEqual([
        ["first", runAt],
        ["second", runAt],
        [undefined, anyMatcher(Date)],
      ]);
    });

    it("reports a failed read of the retried jobs, and wakes the scheduler for the filter", async () => {
      const error = new Error("Read failed");
      retryMany(1, async function* fail() {
        yield await Promise.reject(error);
      });
      await expect(manager.retryJobs({ name: "mail" })).resolves.toStrictEqual({
        count: 1,
        errors: [],
      });
      expect(ctx.emitHistory).toStrictEqual([
        { event: "jobs:retried", payload: { count: 1 } },
        { event: "scheduler:error", payload: { error } },
      ]);
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("mail", anyMatcher(Date));
    });

    describe("when the write of two unique jobs fails", () => {
      const unique = JobFactory.buildList(2);

      const failBulk = (code: number, writeErrors: { code: number; index: number }[]) => {
        retryMany(1, async function* none() {}, unique);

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
        ctx.mockCollection.updateOne.mockResolvedValueOnce(updateResult(1));
        await expect(manager.retryJobs({})).resolves.toStrictEqual({ count: 2, errors: [] });
        expect(ctx.mockCollection.updateOne.mock.calls[0]?.[0]).toMatchObject({
          _id: unique[1]?._id,
        });
      });
    });
  });
});
