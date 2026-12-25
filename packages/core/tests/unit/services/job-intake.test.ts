import { createRequire } from "node:module";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { BSON, MongoBulkWriteError, MongoServerError, ObjectId } from "mongodb";
import type {
  BulkWriteResult,
  BulkWriteOperationError,
  Document,
  WriteError as NativeWriteError,
  ClientSession,
  WriteConcernError,
} from "mongodb";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import { ConnectionError } from "@/shared";
import { createMockContext, JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { fromOtherDriver } from "@tests/setup/foreign-driver.js";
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
  fromOtherDriver(
    new MongoServerError({
      message: "Concurrent upsert lost",
      code: 11_000,
      keyPattern: { name: 1, uniqueKey: 1 },
    }),
  );

const conflictingJobs = [{ name: "work", uniqueKey: "shared", data: {} }];

/** The driver's error for a batch in which the first job lost a race for its unique key. */
const bulkFailure = (writeConcernFailed = false) =>
  fromOtherDriver(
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
    ),
  );

/** The error of a batch whose first job failed with this message, and whose second one was stored. */
const nativeConflict = (message: string, metadata: Document) => {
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

  return new MongoBulkWriteError({ message, code: 11_000, writeErrors: [writeError] }, result);
};

describe(JobIntake, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let intake: JobIntake;
  beforeEach(() => {
    ctx = createMockContext();
    intake = new JobIntake(ctx);
  });
  it("wakes up once for each name of a batch, for its earliest job", async () => {
    const [early, late] = [new Date(1000), new Date(2000)];
    ctx.mockCollection.bulkWrite.mockResolvedValue(
      fromPartial({ upsertedCount: 3, matchedCount: 0, upsertedIds: { 0: "a", 1: "b", 2: "c" } }),
    );

    const jobs = [
      { name: "work", data: {}, runAt: late },
      { name: "work", data: {}, runAt: early },
      { name: "email", data: {}, runAt: late },
    ];

    await intake.enqueueMany(jobs);
    expect(ctx.notifyPendingJob.mock.calls).toStrictEqual([
      ["work", early],
      ["email", late],
    ]);
    // The jobs of an open transaction are not visible yet.
    const session = fromPartial<ClientSession>({ inTransaction: () => true });
    await intake.enqueueMany(jobs, { session });
    expect(ctx.notifyPendingJob).toHaveBeenCalledTimes(2);
  });
  it("keeps the error of the driver in a transaction", async () => {
    const native = new MongoServerError({
      message: "Write conflict",
      code: 112,
      errorLabels: ["TransientTransactionError"],
    });

    const session = fromPartial<ClientSession>({ inTransaction: () => true });
    ctx.mockCollection.insertOne.mockRejectedValueOnce(native);
    await expect(intake.enqueue("work", {}, { session })).rejects.toBe(native);
    expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
  });
  it.each([
    {
      label: "an unrelated index",
      message: "E11000 duplicate key error index: data.email_1 dup key: { data.email: taken }",
      metadata: { keyPattern: { "data.email": 1 }, keyValue: { "data.email": "taken" } },
    },
    { label: "a duplicate without an index", message: "E11000 duplicate key error", metadata: {} },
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
    "rejects a batch with the error of the driver for $label, and wakes up for the stored job",
    async ({ metadata, message }) => {
      const native = nativeConflict(message, metadata);
      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(native);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial({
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
    "counts a job as a duplicate if another one holds its unique key, known by its $label",
    async ({ metadata, message }) => {
      const native = nativeConflict(message, metadata);
      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(native);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial({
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
      fromPartial({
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
    { label: "a job was not written", jobCount: 2 },
    { label: "the write concern failed", writeConcernFailed: true },
    { label: "the other job finished", readActive: async () => await Promise.resolve([]) },
    {
      label: "the other job cannot be read",
      readActive: async () => await Promise.reject(new Error("Read failed")),
    },
  ])(
    "rejects a batch with a unique key conflict if $label",
    async ({
      jobCount = 1,
      writeConcernFailed = false,
      readActive = async () => await Promise.resolve([{ name: "work", uniqueKey: "shared" }]),
    }) => {
      const failure = bulkFailure(writeConcernFailed);
      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(failure);
      ctx.mockCollection.find.mockReturnValue(fromPartial({ toArray: readActive }));
      const jobs = [...conflictingJobs, { name: "work", data: {} }].slice(0, jobCount);
      await expect(intake.enqueueMany(jobs)).rejects.toMatchObject({ cause: failure });
    },
  );
  it("returns the job that won the race for its unique key, read in the session of the caller", async () => {
    const session = fromPartial<ClientSession>({ inTransaction: () => false });
    const existing = JobFactory.build({ name: "work", uniqueKey: "shared" });
    ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(uniqueConflict());
    ctx.mockCollection.findOne.mockResolvedValueOnce(existing);
    await expect(
      intake.enqueue("work", { x: 2 }, { uniqueKey: "shared", session }),
    ).resolves.toStrictEqual(existing);
    expect(ctx.mockCollection.findOne).toHaveBeenCalledExactlyOnceWith(
      {
        name: "work",
        uniqueKey: "shared",
        status: { $in: [JobStatus.PENDING, JobStatus.PROCESSING] },
      },
      { readPreference: "primary", session },
    );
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

    ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(error);
    await expect(intake.enqueue("work", {}, { uniqueKey: "shared" })).rejects.toMatchObject({
      cause: error,
    });
    expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
  });
  it("preserves the collision when the competing job is no longer active", async () => {
    const error = uniqueConflict();

    ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(error);
    ctx.mockCollection.findOne.mockResolvedValueOnce(null);
    await expect(
      intake.schedule("* * * * *", "work", {}, { uniqueKey: "shared" }),
    ).rejects.toMatchObject({ cause: error });
  });
  describe("a stored job", () => {
    const start = new Date("2026-01-01T00:30:00.000Z");
    const runAt = new Date("2026-02-01T00:00:00.000Z");
    const nextHour = new Date("2026-01-01T01:00:00.000Z");

    it.each<{
      operation: string;
      store: () => Promise<PersistedJob>;
      stored: Pick<PersistedJob, "nextRunAt" | "repeatInterval" | "timezone">;
    }>([
      {
        operation: "enqueue",
        store: async () => await intake.enqueue("work", { x: 1 }),
        stored: { nextRunAt: start },
      },
      {
        operation: "enqueue with runAt",
        store: async () => await intake.enqueue("work", { x: 1 }, { runAt }),
        stored: { nextRunAt: runAt },
      },
      {
        operation: "now",
        store: async () => await intake.now("work", { x: 1 }),
        stored: { nextRunAt: start },
      },
      {
        operation: "schedule",
        store: async () =>
          await intake.schedule("0 * * * *", "work", { x: 1 }, { timezone: "UTC" }),
        stored: { nextRunAt: nextHour, repeatInterval: "0 * * * *", timezone: "UTC" },
      },
      {
        operation: "schedule with a name for the interval",
        store: async () => await intake.schedule(" @hourly ", "work", { x: 1 }),
        stored: { nextRunAt: nextHour, repeatInterval: "@hourly" },
      },
    ])("of $operation is the job that the caller gets", async ({ store, stored }) => {
      const insertedId = new ObjectId();
      ctx.mockCollection.insertOne.mockResolvedValueOnce({ insertedId, acknowledged: true });
      intake = new JobIntake({ ...ctx, clock: createManualClock(start.getTime()).clock });
      const job = await store();

      const document = {
        name: "work",
        data: { x: 1 },
        priority: 0,
        status: JobStatus.PENDING,
        failCount: 0,
        createdAt: start,
        updatedAt: start,
        ...stored,
      };

      expect(ctx.mockCollection.insertOne.mock.calls[0]?.[0]).toStrictEqual(document);
      expect(job).toStrictEqual({ ...document, _id: insertedId });
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("work", stored.nextRunAt);
    });
  });
  it.each([
    { status: JobStatus.PENDING, wakeups: 1 },
    { status: JobStatus.PROCESSING, wakeups: 0 },
  ])("returns the $status job that holds the unique key", async ({ status, wakeups }) => {
    const existing = JobFactory.build({ status, name: "work", uniqueKey: "key" });
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(existing);
    await expect(intake.enqueue("work", { x: 2 }, { uniqueKey: "key" })).resolves.toStrictEqual(
      existing,
    );
    expect(ctx.notifyPendingJob.mock.calls).toStrictEqual(
      Array.from({ length: wakeups }, () => ["work", existing.nextRunAt]),
    );
  });
  it.each([
    { operation: "enqueue", store: async () => await intake.enqueue("work", {}) },
    { operation: "schedule", store: async () => await intake.schedule("* * * * *", "work", {}) },
  ])(
    "$operation rejects with a ConnectionError if the write fails",
    async ({ operation, store }) => {
      const cause = new Error("Database connection lost");
      ctx.mockCollection.insertOne.mockRejectedValueOnce(cause);
      await expect(store()).rejects.toStrictEqual(
        new ConnectionError(`Failed to ${operation} job: Database connection lost`, { cause }),
      );
    },
  );
});

interface Payload {
  text?: string;
  toBSON?: () => never;
}

const operations = [
  async (intake: JobIntake, data: Payload) => await intake.enqueue("work", data),
  async (intake: JobIntake, data: Payload) => await intake.now("work", data),
  async (intake: JobIntake, data: Payload) => await intake.schedule("0 * * * *", "work", data),
  async (intake: JobIntake, data: Payload) => await intake.enqueueMany([{ name: "work", data }]),
];

const intakeWithLimit = (maxPayloadSize: number, ignoreUndefined = false) => {
  const ctx = createMockContext();
  const stored = new Error("Reached the database");
  ctx.options.maxPayloadSize = maxPayloadSize;
  ctx.mockCollection.bsonOptions = { ignoreUndefined };
  ctx.mockCollection.insertOne.mockRejectedValue(stored);
  ctx.mockCollection.bulkWrite.mockRejectedValue(stored);

  return new JobIntake(ctx);
};

describe("payload size", () => {
  it("stores a payload only up to the limit in bytes", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...operations),
        fc.record({
          text: fc.string({ unit: "binary", maxLength: 200 }),
          missing: fc.constant(undefined),
          // The driver stores these as objects with a field for each element.
          numbers: fc.array(
            fc.oneof(fc.int8Array(), fc.float64Array(), fc.constant(new Float64Array(9))),
            { maxLength: 5 },
          ),
        }),
        fc.boolean(),
        async (store, data, ignoreUndefined) => {
          const actualSize = BSON.serialize({ data }, { ignoreUndefined }).length;

          for (const limit of [actualSize, actualSize + 1]) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- Two calls in a fixed order.
            await expect(store(intakeWithLimit(limit, ignoreUndefined), data)).rejects.toThrow(
              "Reached the database",
            );
          }

          await expect(
            store(intakeWithLimit(actualSize - 1, ignoreUndefined), data),
          ).rejects.toMatchObject({
            actualSize,
            name: "PayloadTooLargeError",
            maxSize: actualSize - 1,
          });
        },
      ),
    );
  });

  it.each([
    { label: "a text", data: "x".repeat(20_000_000), actualSize: 20_000_016 },
    // As objects, these need more than the 17 MiB that the serializer can hold.
    { label: "a typed array", data: new Int8Array(2_000_000), actualSize: 17_825_793 },
  ])("rejects $label that is too large to serialize", async ({ data, actualSize }) => {
    await expect(intakeWithLimit(16_711_680).enqueue("work", data)).rejects.toMatchObject({
      actualSize,
      name: "PayloadTooLargeError",
    });
  });

  it("explains why it cannot store a circular payload", async () => {
    const data: unknown[] = [];
    data.push(data);
    await expect(intakeWithLimit(1000).enqueue("work", data)).rejects.toThrow(
      "Cannot convert circular structure to BSON",
    );
  });

  it("rejects a payload whose serialization throws", async () => {
    const cause = new Error("Not serializable");

    const data = {
      toBSON: () => {
        throw cause;
      },
    };

    await expect(intakeWithLimit(1000).enqueue("work", data)).rejects.toMatchObject({
      cause,
      name: "PayloadTooLargeError",
      message: "Failed to calculate job payload size: Not serializable",
      actualSize: -1,
      maxSize: 1000,
    });
  });
});
