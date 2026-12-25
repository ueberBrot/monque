import { Binary, Decimal128, MongoBulkWriteError, ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { MonqueOptions } from "@/scheduler";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import type { NotifyPendingJob } from "@/scheduler/services/pending-notification-router.js";
import { ConnectionError } from "@/shared";
import { useSchedulers } from "@test-utils/test-utils.js";
import { createMockContext, JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { getMongoClient } from "@tests/setup/mongodb.js";
import { rejectionOf } from "@tests/setup/rejection.js";

const START = new Date("2026-03-28T12:00:00.000Z");

const LATER = new Date("2030-01-01T00:00:00.000Z");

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

describe("enqueue", () => {
  const suite = useSchedulers("enqueue");

  /** The part of a scheduler that stores jobs. It records which jobs it announces. */
  const createIntake = async (options: MonqueOptions = {}) => {
    const { monque, collection } = await suite.create(options);
    const notifications: Parameters<NotifyPendingJob>[] = [];

    const intake = new JobIntake({
      ...createMockContext(),
      collection: suite.db.collection(collection.collectionName),
      clock: options.clock ?? createManualClock(START.getTime()).clock,
      notifyPendingJob: (name, nextRunAt) => {
        notifications.push([name, nextRunAt]);
      },
    });

    return { monque, collection, intake, notifications };
  };

  it("stores and announces the payload, the date and the options of each kind of job", async () => {
    const { clock, advance } = createManualClock(START.getTime());
    const { monque, collection, intake, notifications } = await createIntake({ clock });

    const data = {
      id: new ObjectId(),
      amount: Decimal128.fromString("12.34"),
      bytes: new Binary(Buffer.from([0, 127, 255])),
      date: new Date(42),
      nested: { optional: null, items: [1.5, "a", false] },
    };

    const immediate = await intake.now("immediate", data, { priority: 8 });
    advance(1000);
    const delayed = await intake.enqueue("delayed", data, { runAt: LATER, priority: -3 });

    const recurring = await intake.schedule("0 9 * * *", "recurring", data, {
      timezone: "Europe/Berlin",
      uniqueKey: "daily",
      priority: 5,
    });

    await intake.enqueueMany([{ data, name: "batch", runAt: LATER, priority: 2 }]);
    const common = { data, status: JobStatus.PENDING, failCount: 0 };
    const second = new Date("2026-03-28T12:00:01.000Z");
    // Berlin changes to summer time in that night.
    const nextRunAt = new Date("2026-03-29T07:00:00.000Z");

    const expected = [
      {
        ...common,
        name: "immediate",
        priority: 8,
        nextRunAt: START,
        createdAt: START,
        updatedAt: START,
      },
      {
        ...common,
        name: "delayed",
        priority: -3,
        nextRunAt: LATER,
        createdAt: second,
        updatedAt: second,
      },
      {
        ...common,
        nextRunAt,
        name: "recurring",
        priority: 5,
        repeatInterval: "0 9 * * *",
        timezone: "Europe/Berlin",
        uniqueKey: "daily",
        createdAt: second,
        updatedAt: second,
      },
      {
        ...common,
        name: "batch",
        priority: 2,
        nextRunAt: LATER,
        createdAt: second,
        updatedAt: second,
      },
    ];

    const stored = await collection.find().toArray();
    expect(stored.map(({ _id, ...job }) => job)).toStrictEqual(expected);
    expect(stored.slice(0, 3)).toStrictEqual([immediate, delayed, recurring]);
    expect(notifications).toStrictEqual(expected.map((job) => [job.name, job.nextRunAt]));
    await expect(monque.getJob(immediate._id)).resolves.toStrictEqual(immediate);
  });

  it.each([
    { status: JobStatus.PENDING, isActive: true },
    { status: JobStatus.PROCESSING, isActive: true },
    { status: JobStatus.COMPLETED, isActive: false },
    { status: JobStatus.FAILED, isActive: false },
    { status: JobStatus.CANCELLED, isActive: false },
  ])(
    "adds no second job for a unique key only while its job is active ($status)",
    async ({ status, isActive }) => {
      const { monque, collection } = await suite.create();

      const holders = ["single", "recurring", "batch"].map((name) =>
        JobFactory.build({ name, status, uniqueKey: "key", priority: -5, data: "first" }),
      );

      await collection.insertMany(holders);
      const options = { uniqueKey: "key", priority: 9 };
      const single = await monque.enqueue("single", "second", options);
      const recurring = await monque.schedule("@daily", "recurring", "second", options);

      const batch = await monque.enqueueMany([
        { ...options, name: "batch", data: "second" },
        { ...options, name: "batch", data: "third" },
        { ...options, name: "batch", data: "other key", uniqueKey: "other" },
        { name: "batch", data: "no key" },
        { name: "batch", data: "no key" },
      ]);

      const added = isActive ? 0 : 1;
      expect(batch).toStrictEqual({ insertedCount: 3 + added, deduplicatedCount: 2 - added });
      expect(isActive).toBe(single._id.equals(String(holders[0]?._id)));
      expect(isActive).toBe(recurring._id.equals(String(holders[1]?._id)));
      const stored = await collection.find({ uniqueKey: "key" }).toArray();
      expect(stored.slice(0, 3)).toStrictEqual(holders);
      expect(stored.slice(3).map(({ name, data }) => ({ name, data }))).toStrictEqual(
        isActive ? [] : ["single", "recurring", "batch"].map((name) => ({ name, data: "second" })),
      );
    },
  );

  it("does not announce the jobs of an open transaction, because no other session sees them", async () => {
    const { intake, notifications } = await createIntake();
    const client = await getMongoClient();
    await using session = client.startSession();
    session.startTransaction();
    await intake.enqueue("inside", {}, { session, uniqueKey: "key" });
    await intake.schedule("@daily", "inside", {}, { session });
    await intake.enqueueMany([{ name: "inside", data: {} }], { session });
    await session.commitTransaction();
    await intake.now("outside", {}, { session });

    expect(notifications).toStrictEqual([["outside", START]]);
  });

  const createRejectingIntake = async () => {
    const setup = await createIntake();
    await setup.collection.createIndexes([
      { key: { "data.email": 1 }, unique: true, sparse: true },
    ]);
    await setup.monque.enqueue("existing", { email: "taken" });

    return setup;
  };

  describe("when an index of the application rejects a job of a batch", () => {
    it("announces the stored jobs and rejects with the details of the driver", async () => {
      const { intake, notifications } = await createRejectingIntake();

      await expect(
        bulkFailure(
          intake.enqueueMany([
            { name: "first", data: {}, priority: 7 },
            { name: "rejected", data: { email: "taken" }, uniqueKey: "unrelated-index" },
            { name: "last", data: {}, runAt: LATER, priority: -2 },
          ]),
        ),
      ).resolves.toStrictEqual({ failed: [1], upserted: ["0", "2"] });
      expect(notifications).toStrictEqual([
        ["first", START],
        ["last", LATER],
      ]);
    });

    it("does not count the rejected job as a duplicate of a later job with its unique key", async () => {
      const { intake, notifications } = await createRejectingIntake();

      await expect(
        bulkFailure(
          intake.enqueueMany([
            { name: "work", uniqueKey: "shared", data: { email: "taken" } },
            { name: "work", uniqueKey: "shared", data: { email: "free" }, runAt: LATER },
          ]),
        ),
      ).resolves.toStrictEqual({ failed: [0], upserted: ["1"] });
      expect(notifications).toStrictEqual([["work", LATER]]);
    });
  });
});
