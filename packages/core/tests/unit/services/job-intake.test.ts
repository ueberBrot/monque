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
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import { ConnectionError, InvalidCronError, InvalidJobIdentifierError } from "@/shared";
import { createMockContext, JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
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

  const native = new MongoBulkWriteError(
    { message, code: 11_000, writeErrors: [writeError] },
    result,
  );

  return { native, result, writeError };
};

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
    ctx.mockCollection.insertOne.mockRejectedValueOnce(native);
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
    ctx.mockCollection.bulkWrite.mockRejectedValueOnce(error);
    await expect(
      intake.enqueueMany(
        Array.from({ length: count }, (_, index) => ({
          name: "work",
          data: { index },
          uniqueKey: String(index),
        })),
      ),
    ).rejects.toMatchObject({ cause: error });
    expect(ctx.mockCollection.find).not.toHaveBeenCalled();
    expect(ctx.notifyPendingJob).toHaveBeenCalledOnce();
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
      const { native, result, writeError } = nativeConflict(message, metadata);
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
      const { native } = nativeConflict(message, metadata);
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
    { label: "a job was not written", jobCount: 2, active: true, writeConcernFailed: false },
    { label: "the write concern failed", jobCount: 1, active: true, writeConcernFailed: true },
    { label: "the other job finished", jobCount: 1, active: false, writeConcernFailed: false },
  ])(
    "rejects a batch with a unique key conflict if $label",
    async ({ jobCount, active, writeConcernFailed }) => {
      const failure = bulkFailure(writeConcernFailed);
      ctx.mockCollection.bulkWrite.mockRejectedValueOnce(failure);
      ctx.mockCollection.find.mockReturnValue(
        fromPartial({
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
      ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(uniqueConflict());
      ctx.mockCollection.findOne.mockResolvedValueOnce(existing);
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
  it.each([
    { name: "bad name", options: {} },
    { name: "work", options: { uniqueKey: "   " } },
  ])("checks the job before the cron expression: %j", async ({ name, options }) => {
    await expect(intake.schedule("not-a-cron", name, {}, options)).rejects.toBeInstanceOf(
      InvalidJobIdentifierError,
    );
    await expect(intake.schedule("not-a-cron", "work", {})).rejects.toBeInstanceOf(
      InvalidCronError,
    );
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
        store: async () => await intake.schedule("@hourly", "work", { x: 1 }),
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
  describe.each([
    {
      operation: "enqueue",
      store: async (uniqueKey?: string) =>
        await intake.enqueue("work", { x: 2 }, uniqueKey === undefined ? {} : { uniqueKey }),
    },
    {
      operation: "schedule",
      store: async (uniqueKey?: string) =>
        await intake.schedule(
          "0 * * * *",
          "work",
          { x: 2 },
          uniqueKey === undefined ? {} : { uniqueKey },
        ),
    },
  ])("$operation", ({ operation, store }) => {
    it.each([
      { status: JobStatus.PENDING, wakeups: 1 },
      { status: JobStatus.PROCESSING, wakeups: 0 },
    ])("returns the $status job that holds the unique key", async ({ status, wakeups }) => {
      const existing = JobFactory.build({ status, name: "work", uniqueKey: "key", data: { x: 1 } });
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(existing);
      await expect(store("key")).resolves.toStrictEqual(existing);
      expect(ctx.notifyPendingJob.mock.calls).toStrictEqual(
        Array.from({ length: wakeups }, () => ["work", existing.nextRunAt]),
      );
    });

    it("rejects with a ConnectionError if the write fails", async () => {
      const cause = new Error("Database connection lost");
      ctx.mockCollection.insertOne.mockRejectedValueOnce(cause);
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
      await expect(store()).rejects.toStrictEqual(
        new ConnectionError(`Failed to ${operation} job: Database connection lost`, { cause }),
      );
      await expect(store("key")).rejects.toStrictEqual(
        new ConnectionError(`Failed to ${operation} job: findOneAndUpdate returned no document`),
      );
    });
  });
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

const intakeWithLimit = (maxPayloadSize?: number) => {
  const ctx = createMockContext();
  const stored = new Error("Reached the database");
  ctx.options.maxPayloadSize = maxPayloadSize;
  ctx.mockCollection.insertOne.mockRejectedValue(stored);
  ctx.mockCollection.bulkWrite.mockRejectedValue(stored);

  return new JobIntake(ctx);
};

describe("payload size", () => {
  it("stores a payload only up to the limit in bytes", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...operations),
        fc.string({ unit: "binary", maxLength: 200 }),
        async (store, text) => {
          const actualSize = BSON.serialize({ data: { text } }).length;

          for (const limit of [undefined, actualSize, actualSize + 1]) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- Three calls in a fixed order.
            await expect(store(intakeWithLimit(limit), { text })).rejects.toThrow(
              "Reached the database",
            );
          }

          await expect(store(intakeWithLimit(actualSize - 1), { text })).rejects.toMatchObject({
            actualSize,
            name: "PayloadTooLargeError",
            maxSize: actualSize - 1,
          });
        },
      ),
    );
  });

  it.each([
    { thrown: new Error("Not serializable"), cause: new Error("Not serializable") },
    { thrown: "no error", cause: new Error("no error") },
  ])("rejects a payload whose serialization throws $thrown", async ({ thrown, cause }) => {
    const data = {
      toBSON: () => {
        // oxlint-disable-next-line typescript/only-throw-error -- An application can throw any value from toBSON().
        throw thrown;
      },
    };

    await expect(intakeWithLimit(1000).enqueue("work", data)).rejects.toMatchObject({
      cause,
      name: "PayloadTooLargeError",
      message: `Failed to calculate job payload size: ${cause.message}`,
      actualSize: -1,
      maxSize: 1000,
    });
  });
});
