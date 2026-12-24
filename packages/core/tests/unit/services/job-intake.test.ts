import { createRequire } from "node:module";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { BSON, MongoBulkWriteError, MongoServerError, ObjectId } from "mongodb";
import type {
  BulkWriteResult,
  BulkWriteOperationError,
  WriteError as NativeWriteError,
  ClientSession,
  WriteConcernError,
} from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import {
  ConnectionError,
  InvalidCronError,
  InvalidJobIdentifierError,
  PayloadTooLargeError,
} from "@/shared";
import { createMockContext, JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { stringMatchingMatcher } from "@tests/setup/matchers.js";
import { rejectionOf } from "@tests/setup/rejection.js";

interface BulkResultFixture {
  ok: number;
  nInserted: number;
  nUpserted: number;
  nMatched: number;
  nModified: number;
  nRemoved: number;
  upserted: { index: number; _id: ObjectId }[];
  insertedIds: { index: number; _id: ObjectId }[];
  writeErrors: NativeWriteError[];
  writeConcernErrors: [];
}

const nativeBulk: unknown = createRequire(import.meta.url)("mongodb/lib/bulk/common.js");

const { BulkWriteResult: NativeBulkWriteResult, WriteError } = fromAny<
  {
    BulkWriteResult: new (result: BulkResultFixture, ordered: boolean) => BulkWriteResult;
    WriteError: new (error: BulkWriteOperationError) => NativeWriteError;
  },
  unknown
>(nativeBulk);

const uniqueConflict = () =>
  new MongoServerError({
    message: "Concurrent upsert lost",
    code: 11_000,
    keyPattern: { name: 1, uniqueKey: 1 },
  });

const conflictingJobs = [{ name: "work", uniqueKey: "shared", data: {} }];

/** The driver's error for a batch in which the first job lost a race for its unique key. */
const bulkFailure = (writeConcernFailed = false) =>
  new MongoBulkWriteError(
    { message: "Concurrent upsert lost", code: 11_000 },
    fromPartial<BulkWriteResult>({
      upsertedCount: 0,
      matchedCount: 0,
      upsertedIds: {},
      getWriteErrors: () => [
        { index: 0, code: 11_000, errInfo: { keyPattern: { name: 1, uniqueKey: 1 } } },
      ],
      getWriteConcernError: () =>
        writeConcernFailed ? fromPartial<WriteConcernError>({ code: 64 }) : undefined,
    }),
  );

describe(JobIntake, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let intake: JobIntake;
  beforeEach(() => {
    ctx = createMockContext();
    intake = new JobIntake(ctx);
  });
  afterEach(() => {
    vi.clearAllMocks();
  });
  it("keeps the error of the driver in a transaction", async () => {
    const native = new MongoServerError({
      message: "Write conflict",
      code: 112,
      errorLabels: ["TransientTransactionError"],
    });

    const session = fromPartial<ClientSession>({ inTransaction: () => true });
    vi.spyOn(ctx.mockCollection, "insertOne").mockRejectedValueOnce(native);
    await expect(intake.enqueue("work", {}, { session })).rejects.toBe(native);
    expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
  });
  it.each([
    { code: 11_000, count: 3 },
    { code: 91, count: 2 },
  ])("preserves partial bulk failures after an earlier duplicate: %j", async ({ code, count }) => {
    const insertedId = new ObjectId();

    const result = fromPartial<BulkWriteResult>({
      upsertedCount: 1,
      matchedCount: 0,
      upsertedIds: { 1: insertedId },
      getWriteErrors: () => [{ code: 11_000, index: 0 }],
      getWriteConcernError: () => {},
    });

    const error = new MongoBulkWriteError({ message: "Later batch failed", code }, result);
    vi.spyOn(ctx.mockCollection, "bulkWrite").mockRejectedValueOnce(error);
    await expect(
      intake.enqueueMany(
        Array.from({ length: count }, (_, index) => ({
          name: "work",
          data: { index },
          uniqueKey: String(index),
        })),
      ),
    ).rejects.toMatchObject({ cause: error });
    expect({
      mockCollectionFindMockCallsLength: ctx.mockCollection.find.mock.calls.length,
      notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
    }).toStrictEqual({
      mockCollectionFindMockCallsLength: 0,
      notifyPendingJobMockCallsLength: 1,
    });
  });
  it.each([
    {
      label: "unrelated index",
      message: "E11000 duplicate key error index: data.email_1 dup key: { data.email: taken }",
      metadata: { keyPattern: { "data.email": 1 }, keyValue: { "data.email": "taken" } },
    },
    { label: "unattributed duplicate", message: "E11000 duplicate key error", metadata: {} },
    {
      label: "an unrelated index with a misleading key value",
      metadata: {},
      message:
        'E11000 duplicate key error collection: test.jobs index: data.email_1 dup key: { data.email: " index: name_1_uniqueKey_1 dup key: " }',
    },
    {
      label: "a similarly named index",
      metadata: {},
      message:
        "E11000 duplicate key error collection: test.jobs index: other_name_1_uniqueKey_1 dup key: { other: 1 }",
    },
  ])(
    "retains a native bulk rejection for $label despite a later matching active key",
    async ({ metadata, message }) => {
      const writeError = new WriteError({
        code: 11_000,
        index: 0,
        errmsg: message,
        errInfo: metadata,
        op: {},
      });

      const result = new NativeBulkWriteResult(
        {
          ok: 1,
          nInserted: 0,
          nUpserted: 1,
          nMatched: 0,
          nModified: 0,
          nRemoved: 0,
          upserted: [{ index: 1, _id: new ObjectId() }],
          insertedIds: [],
          writeErrors: [writeError],
          writeConcernErrors: [],
        },
        false,
      );

      const native = new MongoBulkWriteError(
        { message: writeError.errmsg ?? "Duplicate", code: 11_000, writeErrors: [writeError] },
        result,
      );

      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(native);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.find>>({
          toArray: async () => await Promise.resolve([{ name: "work", uniqueKey: "shared" }]),
        }),
      );

      const failure = await rejectionOf(
        intake.enqueueMany([
          { name: "work", uniqueKey: "shared", data: { email: "taken" } },
          { name: "work", uniqueKey: "shared", data: { email: "free" }, runAt: new Date(1000) },
        ]),
      );

      expect(failure).toBeInstanceOf(ConnectionError);
      expect(failure.cause).toBe(native);
      expect({
        result: native.result,
        errors: native.result.getWriteErrors(),
        upsertedIndices: Object.keys(native.result.upsertedIds),
      }).toStrictEqual({ result, errors: [writeError], upsertedIndices: ["1"] });
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("work", new Date(1000));
      expect(ctx.mockCollection.find).not.toHaveBeenCalled();
    },
  );
  it.each([
    {
      label: "key pattern",
      metadata: {
        keyPattern: { name: 1, uniqueKey: 1 },
        keyValue: { name: "work", uniqueKey: "shared" },
      },
      message: "Duplicate key",
    },
    {
      label: "native index name",
      metadata: {},
      message:
        "E11000 duplicate key error collection: test.jobs index: name_1_uniqueKey_1 dup key: { name: work, uniqueKey: shared }",
    },
    {
      label: "native index name of a collection with a collation",
      metadata: {},
      message:
        'E11000 duplicate key error collection: test.jobs index: name_1_uniqueKey_1 collation: { locale: "en", strength: 2 } dup key: { name: "CollationKey(0x51)", uniqueKey: "CollationKey(0x4d)" }',
    },
  ])(
    "reconciles a bulk conflict attributed to the active Unique Key by $label",
    async ({ metadata, message }) => {
      const writeError = new WriteError({
        code: 11_000,
        index: 0,
        errmsg: message,
        errInfo: metadata,
        op: {},
      });

      const result = new NativeBulkWriteResult(
        {
          ok: 1,
          nInserted: 0,
          nUpserted: 1,
          nMatched: 0,
          nModified: 0,
          nRemoved: 0,
          upserted: [{ index: 1, _id: new ObjectId() }],
          insertedIds: [],
          writeErrors: [writeError],
          writeConcernErrors: [],
        },
        false,
      );

      const native = new MongoBulkWriteError(
        { message, code: 11_000, writeErrors: [writeError] },
        result,
      );

      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(native);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.find>>({
          toArray: async () => await Promise.resolve([{ name: "work", uniqueKey: "shared" }]),
        }),
      );
      await expect(
        intake.enqueueMany([
          { name: "work", uniqueKey: "shared", data: {} },
          { name: "work", uniqueKey: "shared", data: {}, runAt: new Date(1000) },
        ]),
      ).resolves.toStrictEqual({ insertedCount: 1, deduplicatedCount: 1 });
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("work", new Date(1000));
    },
  );
  it("checks bulk conflicts on the primary in the session of the caller", async () => {
    const session = fromPartial<ClientSession>({ inTransaction: () => false });
    ctx.mockCollection.bulkWrite.mockRejectedValueOnce(bulkFailure());
    ctx.mockCollection.find.mockReturnValue(
      fromPartial<ReturnType<typeof ctx.mockCollection.find>>({
        toArray: async () => await Promise.resolve([{ name: "work", uniqueKey: "shared" }]),
      }),
    );
    await expect(intake.enqueueMany(conflictingJobs, { session })).resolves.toStrictEqual({
      insertedCount: 0,
      deduplicatedCount: 1,
    });
    expect(ctx.mockCollection.find.mock.calls[0]?.[1]).toMatchObject({
      readPreference: "primary",
      session,
    });
  });
  it.each([
    { label: "a job was not written", jobCount: 2, active: true, writeConcernFailed: false },
    { label: "the write concern failed", jobCount: 1, active: true, writeConcernFailed: true },
    { label: "the other job finished", jobCount: 1, active: false, writeConcernFailed: false },
  ])(
    "rejects a batch with a unique key conflict if $label",
    async ({ jobCount, active, writeConcernFailed }) => {
      const failure = bulkFailure(writeConcernFailed);
      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(failure);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.find>>({
          toArray: async () =>
            await Promise.resolve(active ? [{ name: "work", uniqueKey: "shared" }] : []),
        }),
      );
      const jobs = [...conflictingJobs, { name: "work", data: {} }].slice(0, jobCount);
      await expect(intake.enqueueMany(jobs)).rejects.toMatchObject({ cause: failure });
    },
  );
  it.each([JobStatus.PENDING, JobStatus.PROCESSING])(
    "returns the competing %s job after an active-key upsert race",
    async (status) => {
      const existing = JobFactory.build({ name: "work", uniqueKey: "shared", status });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(uniqueConflict());
      vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(existing);
      const job = await intake.enqueue("work", { replacement: true }, { uniqueKey: "shared" });
      expect(job).toStrictEqual(existing);
      expect(ctx.mockCollection.findOne).toHaveBeenCalledWith(
        {
          name: "work",
          uniqueKey: "shared",
          status: { $in: [JobStatus.PENDING, JobStatus.PROCESSING] },
        },
        { readPreference: "primary" },
      );
    },
  );
  it("reads the competing job in the session of the caller", async () => {
    const session = fromPartial<ClientSession>({ inTransaction: () => false });
    const existing = JobFactory.build({ name: "work", uniqueKey: "shared" });
    ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(uniqueConflict());
    ctx.mockCollection.findOne.mockResolvedValueOnce(existing);
    await intake.enqueue("work", {}, { uniqueKey: "shared", session });
    expect(ctx.mockCollection.findOne.mock.calls[0]?.[1]).toStrictEqual({
      readPreference: "primary",
      session,
    });
  });
  it("does not read after a conflict in a transaction, because the conflict aborted it", async () => {
    const session = fromPartial<ClientSession>({ inTransaction: () => true });
    const conflict = uniqueConflict();
    ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(conflict);
    await expect(intake.enqueue("work", {}, { uniqueKey: "shared", session })).rejects.toBe(
      conflict,
    );
    expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
  });
  it("preserves a duplicate error from another unique index", async () => {
    const error = new MongoServerError({
      message: "Other index",
      code: 11_000,
      keyPattern: { "data.id": 1 },
    });

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(error);
    await expect(intake.enqueue("work", {}, { uniqueKey: "shared" })).rejects.toMatchObject({
      cause: error,
    });
    expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
  });
  it("preserves the collision when the competing job is no longer active", async () => {
    const error = uniqueConflict();

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockRejectedValueOnce(error);
    vi.spyOn(ctx.mockCollection, "findOne").mockResolvedValueOnce(null);
    await expect(
      intake.schedule("* * * * *", "work", {}, { uniqueKey: "shared" }),
    ).rejects.toMatchObject({ cause: error });
  });
  it("rejects invalid job names before hitting MongoDB", async () => {
    await expect(intake.enqueue("invalid job name", { value: 42 })).rejects.toBeInstanceOf(
      InvalidJobIdentifierError,
    );
    expect({
      mockCollectionInsertOneMockCallsLength: ctx.mockCollection.insertOne.mock.calls.length,
      mockCollectionFindOneAndUpdateMockCallsLength:
        ctx.mockCollection.findOneAndUpdate.mock.calls.length,
    }).toStrictEqual({
      mockCollectionInsertOneMockCallsLength: 0,
      mockCollectionFindOneAndUpdateMockCallsLength: 0,
    });
  });
  it("rejects invalid unique keys before hitting MongoDB", async () => {
    await expect(
      intake.enqueue("valid-job", { value: 42 }, { uniqueKey: "   " }),
    ).rejects.toBeInstanceOf(InvalidJobIdentifierError);
    expect({
      mockCollectionInsertOneMockCallsLength: ctx.mockCollection.insertOne.mock.calls.length,
      mockCollectionFindOneAndUpdateMockCallsLength:
        ctx.mockCollection.findOneAndUpdate.mock.calls.length,
    }).toStrictEqual({
      mockCollectionInsertOneMockCallsLength: 0,
      mockCollectionFindOneAndUpdateMockCallsLength: 0,
    });
  });
  it("enqueues a pending job and notifies the scheduler", async () => {
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const job = await intake.enqueue("send-email", { to: "user@example.com" });
    expect(job).toMatchObject({
      _id: insertedId,
      name: "send-email",
      data: { to: "user@example.com" },
      status: JobStatus.PENDING,
      failCount: 0,
    });
    expect(job.createdAt).toBeInstanceOf(Date);
    expect(job.updatedAt).toBeInstanceOf(Date);
    expect(job.nextRunAt).toBeInstanceOf(Date);
    expect(ctx.notifyPendingJob).toHaveBeenCalledWith("send-email", job.nextRunAt);
  });
  it("uses runAt option for delayed execution", async () => {
    const insertedId = new ObjectId();
    const runAt = new Date(Date.now() + 3_600_000);
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const job = await intake.enqueue("delayed-job", { x: 1 }, { runAt });
    const [insertCall] = ctx.mockCollection.insertOne.mock.calls;

    const insertedDoc = fromAny<{ nextRunAt: Date; uniqueKey?: string }, unknown>(insertCall?.[0]);

    expect({
      insertedDocNextRunAt: insertedDoc.nextRunAt,
      jobNextRunAt: job.nextRunAt,
    }).toStrictEqual({
      insertedDocNextRunAt: runAt,
      jobNextRunAt: runAt,
    });
  });
  it("omits uniqueKey when not provided", async () => {
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    await intake.enqueue("job", { x: 1 });
    const [insertCall] = ctx.mockCollection.insertOne.mock.calls;

    const insertedDoc = fromAny<{ nextRunAt: Date; uniqueKey?: string }, unknown>(insertCall?.[0]);

    expect(insertedDoc.uniqueKey).toBeUndefined();
  });
  it("returns the existing pending job for duplicate unique intake", async () => {
    const existingJob = JobFactory.build({
      name: "sync-user",
      uniqueKey: "user-123",
      data: { userId: "user-123" },
    });

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(existingJob);

    const job = await intake.enqueue("sync-user", { userId: "ignored" }, { uniqueKey: "user-123" });

    expect({
      job_id: job._id,
      jobData: job.data,
    }).toStrictEqual({
      job_id: existingJob._id,
      jobData: existingJob.data,
    });
    expect(ctx.notifyPendingJob).toHaveBeenCalledWith("sync-user", existingJob.nextRunAt);
  });
  it("returns the existing processing job for duplicate unique intake", async () => {
    const existingJob = JobFactory.build({
      name: "sync-user",
      uniqueKey: "user-123",
      data: { userId: "user-123" },
      status: JobStatus.PROCESSING,
    });

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(existingJob);

    const job = await intake.enqueue("sync-user", { userId: "ignored" }, { uniqueKey: "user-123" });

    expect({
      job_id: job._id,
      jobData: job.data,
      notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
    }).toStrictEqual({
      job_id: existingJob._id,
      jobData: existingJob.data,
      notifyPendingJobMockCallsLength: 0,
    });
  });
  it("throws ConnectionError when enqueue insert fails", async () => {
    vi.spyOn(ctx.mockCollection, "insertOne").mockRejectedValueOnce(
      new Error("Database connection lost"),
    );
    await expect(intake.enqueue("failing-job", {})).rejects.toMatchObject({
      name: "ConnectionError",
      message: "Failed to enqueue job: Database connection lost",
    });
  });
  it("throws ConnectionError when unique enqueue returns no document", async () => {
    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(null);
    await expect(intake.enqueue("unique-job", {}, { uniqueKey: "key" })).rejects.toBeInstanceOf(
      ConnectionError,
    );
  });
  it("enqueues an immediate job", async () => {
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const { clock } = createManualClock(1000);
    const job = await new JobIntake({ ...ctx, clock }).now("immediate-job", { urgent: true });
    expect(job).toMatchObject({
      _id: insertedId,
      createdAt: new Date(1000),
      nextRunAt: new Date(1000),
    });
  });
  it("rejects invalid scheduled job names before parsing cron", async () => {
    await expect(intake.schedule("not-a-cron", "bad name", {})).rejects.toBeInstanceOf(
      InvalidJobIdentifierError,
    );
    expect(ctx.mockCollection.insertOne).not.toHaveBeenCalled();
  });
  it("schedules a pending recurring job", async () => {
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const job = await intake.schedule("0 * * * *", "hourly-report", { report: "sales" });
    expect(job).toMatchObject({
      _id: insertedId,
      name: "hourly-report",
      data: { report: "sales" },
      status: JobStatus.PENDING,
      repeatInterval: "0 * * * *",
      failCount: 0,
    });
    expect(job.nextRunAt).toBeInstanceOf(Date);
    expect(ctx.notifyPendingJob).toHaveBeenCalledWith("hourly-report", job.nextRunAt);
  });
  it("throws InvalidCronError for invalid cron expression", async () => {
    await expect(intake.schedule("invalid cron", "bad-job", {})).rejects.toBeInstanceOf(
      InvalidCronError,
    );
  });
  it("returns the existing pending recurring job for duplicate unique schedule intake", async () => {
    const existingJob = JobFactory.build({
      name: "daily-report",
      uniqueKey: "sales-report",
      repeatInterval: "0 0 * * *",
      data: { report: "sales" },
    });

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(existingJob);

    const job = await intake.schedule(
      "0 0 * * *",
      "daily-report",
      { report: "ignored" },
      { uniqueKey: "sales-report" },
    );

    expect({
      job_id: job._id,
      jobData: job.data,
      jobRepeatInterval: job.repeatInterval,
    }).toStrictEqual({
      job_id: existingJob._id,
      jobData: existingJob.data,
      jobRepeatInterval: "0 0 * * *",
    });
    expect(ctx.notifyPendingJob).toHaveBeenCalledWith("daily-report", existingJob.nextRunAt);
  });
  it("returns the existing processing recurring job for duplicate unique schedule intake", async () => {
    const existingJob = JobFactory.build({
      name: "daily-report",
      uniqueKey: "sales-report",
      repeatInterval: "0 0 * * *",
      data: { report: "sales" },
      status: JobStatus.PROCESSING,
    });

    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValueOnce(existingJob);

    const job = await intake.schedule(
      "0 0 * * *",
      "daily-report",
      { report: "ignored" },
      { uniqueKey: "sales-report" },
    );

    expect({
      job_id: job._id,
      jobData: job.data,
      jobRepeatInterval: job.repeatInterval,
      notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
    }).toStrictEqual({
      job_id: existingJob._id,
      jobData: existingJob.data,
      jobRepeatInterval: "0 0 * * *",
      notifyPendingJobMockCallsLength: 0,
    });
  });
  it("supports predefined cron expressions like @daily", async () => {
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const job = await intake.schedule("@daily", "daily-job", {});
    expect(job.repeatInterval).toBe("@daily");
  });
  it("throws ConnectionError when unique schedule returns no document", async () => {
    vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValue(null);
    await expect(
      intake.schedule("0 * * * *", "unique-schedule", {}, { uniqueKey: "key" }),
    ).rejects.toBeInstanceOf(ConnectionError);
    await expect(
      intake.schedule("0 * * * *", "unique-schedule", {}, { uniqueKey: "key" }),
    ).rejects.toMatchObject({
      message: stringMatchingMatcher(/findOneAndUpdate returned no document/u),
    });
  });
  it("throws ConnectionError when schedule insert fails", async () => {
    vi.spyOn(ctx.mockCollection, "insertOne").mockRejectedValueOnce(
      new Error("Database write failed"),
    );
    await expect(intake.schedule("0 * * * *", "failing-schedule", {})).rejects.toMatchObject({
      name: "ConnectionError",
      message: "Failed to schedule job: Database write failed",
    });
  });
});

vi.mock(import("mongodb"), async (importOriginal) => {
  const actual = await importOriginal();
  const realCalculateObjectSize = actual.BSON.calculateObjectSize;

  return {
    ...actual,
    BSON: {
      ...actual.BSON,
      calculateObjectSize: vi.fn<typeof actual.BSON.calculateObjectSize>(
        (...args: Parameters<typeof actual.BSON.calculateObjectSize>) =>
          realCalculateObjectSize(...args),
      ),
    },
  };
});

describe("payload size validation", () => {
  afterEach(() => {
    vi.mocked(BSON.calculateObjectSize).mockClear();
  });

  it("rejects payload exceeding maxPayloadSize on enqueue", async () => {
    const ctx = createMockContext();
    ctx.options.maxPayloadSize = 100;
    const intake = new JobIntake(ctx);
    const largeData = { content: "x".repeat(200) };
    const error = await rejectionOf(intake.enqueue("test-job", largeData));
    expect(error).toBeInstanceOf(PayloadTooLargeError);
    expect(fromAny<PayloadTooLargeError, unknown>(error).actualSize).toBeGreaterThan(100);
    expect(fromAny<PayloadTooLargeError, unknown>(error).maxSize).toBe(100);
  });

  it("allows payload within maxPayloadSize on enqueue", async () => {
    const ctx = createMockContext();
    ctx.options.maxPayloadSize = 10_000;
    const intake = new JobIntake(ctx);
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const result = await intake.enqueue("test-job", { small: "data" });
    expect(result._id).toStrictEqual(insertedId);
  });

  it("allows payload exactly equal to maxPayloadSize on enqueue", async () => {
    const ctx = createMockContext();
    const intake = new JobIntake(ctx);
    const testData = { key: "value" };
    const exactSize = BSON.calculateObjectSize({ data: testData });
    ctx.options.maxPayloadSize = exactSize;
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const result = await intake.enqueue("test-job", testData);
    expect(result._id).toStrictEqual(insertedId);
  });

  it("skips validation when maxPayloadSize is undefined", async () => {
    const ctx = createMockContext();
    expect(ctx.options.maxPayloadSize).toBeUndefined();
    const intake = new JobIntake(ctx);
    const insertedId = new ObjectId();
    vi.spyOn(ctx.mockCollection, "insertOne").mockResolvedValueOnce({
      insertedId,
      acknowledged: true,
    });
    const largeData = { content: "x".repeat(10_000) };
    const result = await intake.enqueue("test-job", largeData);
    expect(result._id).toStrictEqual(insertedId);
  });

  it("rejects payload exceeding maxPayloadSize on schedule", async () => {
    const ctx = createMockContext();
    ctx.options.maxPayloadSize = 100;
    const intake = new JobIntake(ctx);
    const largeData = { content: "x".repeat(200) };
    await expect(intake.schedule("0 * * * *", "test-job", largeData)).rejects.toBeInstanceOf(
      PayloadTooLargeError,
    );
  });

  it("wraps BSON calculation errors in PayloadTooLargeError", async () => {
    const ctx = createMockContext();
    ctx.options.maxPayloadSize = 1000;
    const intake = new JobIntake(ctx);
    const bsonError = new Error("Cannot serialize circular structure");
    vi.mocked(BSON.calculateObjectSize).mockImplementationOnce(() => {
      throw bsonError;
    });
    const error = await rejectionOf(intake.enqueue("test-job", { x: 1 }));
    expect(error).toBeInstanceOf(PayloadTooLargeError);
    expect({
      fromAnyPayloadTooLargeErrorUnknownErrorActualSize: fromAny<PayloadTooLargeError, unknown>(
        error,
      ).actualSize,
      fromAnyPayloadTooLargeErrorUnknownErrorMaxSize: fromAny<PayloadTooLargeError, unknown>(error)
        .maxSize,
    }).toStrictEqual({
      fromAnyPayloadTooLargeErrorUnknownErrorActualSize: -1,
      fromAnyPayloadTooLargeErrorUnknownErrorMaxSize: 1000,
    });
    expect(fromAny<PayloadTooLargeError, unknown>(error).message).toMatch(
      /Failed to calculate job payload size/u,
    );
    expect(fromAny<PayloadTooLargeError, unknown>(error).cause).toBe(bsonError);
  });

  it("wraps non-Error BSON throws in a normalized cause", async () => {
    const ctx = createMockContext();
    ctx.options.maxPayloadSize = 1000;
    const intake = new JobIntake(ctx);
    vi.mocked(BSON.calculateObjectSize).mockImplementationOnce(() => {
      // oxlint-disable-next-line eslint/no-throw-literal, typescript/only-throw-error -- Exercise native JavaScript non-Error throws at the BSON boundary.
      throw "unexpected string thrown";
    });
    const error = await rejectionOf(intake.enqueue("test-job", { x: 1 }));
    expect(error).toBeInstanceOf(PayloadTooLargeError);
    expect(fromAny<PayloadTooLargeError, unknown>(error).cause).toBeInstanceOf(Error);
    expect(
      fromAny<Error, unknown>(fromAny<PayloadTooLargeError, unknown>(error).cause).message,
    ).toBe("unexpected string thrown");
  });
});
