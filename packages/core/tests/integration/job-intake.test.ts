import { Binary, Decimal128, MongoBulkWriteError, ObjectId } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import { Monque } from "@/scheduler";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import type { NotifyPendingJob } from "@/scheduler/services/pending-notification-router.js";
import { ConnectionError } from "@/shared";
import { cleanupTestDb, getTestDb, uniqueCollectionName } from "@test-utils/test-utils";
import { createMockContext } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { getMongoClient } from "@tests/setup/mongodb";
import { rejectionOf } from "@tests/setup/rejection.js";

const START = new Date("2026-03-28T12:00:00.000Z");

const bulkFailure = async (operation: Promise<unknown>) => {
  const failure = await rejectionOf(operation);
  expect(failure).toBeInstanceOf(ConnectionError);

  if (!(failure.cause instanceof MongoBulkWriteError)) {
    throw new TypeError("Expected the bulk write error of the driver");
  }

  const { result } = failure.cause;

  return {
    failed: result.getWriteErrors().map(({ index }) => index),
    upserted: Object.keys(result.upsertedIds),
  };
};

describe(JobIntake, () => {
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("intake");
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  const makeIntake = async () => {
    const collectionName = uniqueCollectionName("intake");
    const scheduler = new Monque(db, { collectionName });
    await scheduler.initialize();
    await scheduler.dispose();
    const collection = db.collection(collectionName);
    const { clock, advance } = createManualClock(START.getTime());
    const notifications: Parameters<NotifyPendingJob>[] = [];

    const intake = new JobIntake({
      ...createMockContext(),
      collection,
      clock,
      notifyPendingJob: (name, nextRunAt) => {
        notifications.push([name, nextRunAt]);
      },
    });

    const read = async (_id: ObjectId) => {
      const document = await collection.findOne({ _id });

      return document && documentToPersistedJob(document);
    };

    return { intake, collection, advance, notifications, read };
  };

  it("stores BSON payloads, metadata and due dates for each kind of job", async () => {
    const { intake, advance, notifications, read } = await makeIntake();

    const data = {
      id: new ObjectId(),
      amount: Decimal128.fromString("12.34"),
      bytes: new Binary(Buffer.from([0, 127, 255])),
      date: new Date(42),
    };

    const immediate = await intake.now("immediate", data, { priority: 8 });
    advance(1000);
    const later = new Date("2026-03-28T12:00:01.000Z");
    const runAt = new Date("2026-03-29T10:00:00.000Z");
    const delayed = await intake.enqueue("delayed", data, { runAt, priority: -3 });

    const recurring = await intake.schedule("0 9 * * *", "recurring", data, {
      timezone: "Europe/Berlin",
      uniqueKey: "daily",
      priority: 5,
    });

    const batch = await intake.enqueueMany([
      { data, name: "batch", uniqueKey: "one", priority: 2 },
      { name: "batch", data: {}, uniqueKey: "one", priority: 99 },
    ]);

    // Berlin changes to summer time in that night.
    const nextRunAt = new Date("2026-03-29T07:00:00.000Z");
    expect({ immediate, delayed, recurring, batch }).toMatchObject({
      immediate: { createdAt: START, nextRunAt: START, updatedAt: START, priority: 8 },
      delayed: { nextRunAt: runAt, createdAt: later, priority: -3 },
      recurring: {
        nextRunAt,
        repeatInterval: "0 9 * * *",
        timezone: "Europe/Berlin",
        priority: 5,
      },
      batch: { insertedCount: 1, deduplicatedCount: 1 },
    });

    const stored = await Promise.all(
      [immediate, delayed, recurring].map(async ({ _id }) => await read(_id)),
    );

    expect(stored).toStrictEqual([immediate, delayed, recurring]);
    expect(stored.map((job) => job?.status)).toStrictEqual(
      Array.from({ length: 3 }, () => JobStatus.PENDING),
    );
    expect(notifications).toStrictEqual([
      ["immediate", START],
      ["delayed", runAt],
      ["recurring", nextRunAt],
      ["batch", later],
    ]);
  });

  it("uses the session of the caller, and does not announce jobs of an open transaction", async () => {
    const { intake, collection, notifications, read } = await makeIntake();
    const client = await getMongoClient();
    await using session = client.startSession();
    session.startTransaction();
    const first = await intake.enqueue("work", {}, { session, uniqueKey: "one" });
    await intake.now("work", {}, { session });
    await intake.schedule("@daily", "work", {}, { session, timezone: "UTC" });
    await intake.enqueueMany([{ name: "work", data: {} }], { session });
    const inSession = await collection.countDocuments({}, { session });
    const visible = await read(first._id);
    expect({ inSession, visible, notifications, active: session.inTransaction() }).toStrictEqual({
      inSession: 4,
      visible: null,
      notifications: [],
      active: true,
    });
    await session.commitTransaction();
    await expect(read(first._id)).resolves.toMatchObject({ name: "work", uniqueKey: "one" });
    await intake.enqueue("outside", {}, { session });
    expect(session.hasEnded).toBe(false);
    expect(notifications).toStrictEqual([["outside", START]]);
  });

  describe("when an index of the application rejects a job of a batch", () => {
    let setup: Awaited<ReturnType<typeof makeIntake>>;
    beforeEach(async () => {
      setup = await makeIntake();
      const { collection, intake, notifications } = setup;
      await collection.createIndexes([{ key: { "data.email": 1 }, unique: true, sparse: true }]);
      await intake.enqueue("existing", { email: "taken" });
      notifications.length = 0;
    });

    it("announces the stored jobs and rejects with the details of the driver", async () => {
      const { intake, notifications } = setup;

      await expect(
        bulkFailure(
          intake.enqueueMany([
            { name: "first", data: {}, priority: 7 },
            { name: "rejected", data: { email: "taken" }, uniqueKey: "unrelated-index" },
            { name: "last", data: {}, runAt: new Date(60_000), priority: -2 },
          ]),
        ),
      ).resolves.toStrictEqual({ failed: [1], upserted: ["0", "2"] });
      expect(notifications).toStrictEqual([
        ["first", START],
        ["last", new Date(60_000)],
      ]);
    });

    it("does not count the rejected job as a duplicate of a later job with its unique key", async () => {
      const { intake, notifications } = setup;

      await expect(
        bulkFailure(
          intake.enqueueMany([
            { name: "work", uniqueKey: "shared", data: { email: "taken" } },
            { name: "work", uniqueKey: "shared", data: { email: "free" }, runAt: new Date(60_000) },
          ]),
        ),
      ).resolves.toStrictEqual({ failed: [0], upserted: ["1"] });
      expect(notifications).toStrictEqual([["work", new Date(60_000)]]);
    });
  });
});
