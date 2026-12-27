import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobSelector } from "@/jobs";
import { Monque } from "@/scheduler";
import {
  listJobs,
  minutesFromNow,
  uniqueCollectionName,
  useSchedulers,
} from "@test-utils/test-utils";
import { JobFactory, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { anyMatcher } from "@tests/setup/matchers.js";

import { spyOnNextCollection } from "./helpers.js";

describe("management of many jobs", () => {
  const suite = useSchedulers("bulk-management-api");
  const queueName = "bulk-management-test-queue";

  it.each([
    { label: "", options: {}, index: undefined },
    {
      label: " in a collection with a collation",
      options: { collation: { locale: "en", strength: 2 } },
      index: undefined,
    },
    { label: " when the index has its own name", options: {}, index: "active_job" },
  ])(
    "retries one of two jobs with the same unique key$label, and reports the other",
    async ({ options, index }) => {
      const collectionName = uniqueCollectionName("shared_key_retry");
      const collection = await suite.db.createCollection(collectionName, options);

      const monque = new Monque(suite.db, {
        collectionName,
        skipIndexCreation: index !== undefined,
      });

      suite.track(monque);

      if (index !== undefined) {
        await collection.createIndexes([
          {
            key: { name: 1, uniqueKey: 1 },
            name: index,
            unique: true,
            partialFilterExpression: {
              uniqueKey: { $exists: true },
              status: { $in: [JobStatus.PENDING, JobStatus.PROCESSING] },
            },
          },
        ]);
      }

      await monque.initialize();
      await monque.enqueue(queueName, {}, { uniqueKey: "other" });
      const shared = JobFactoryHelpers.cancelled({ name: queueName, uniqueKey: "shared" });

      await suite.db
        .collection(collectionName)
        .insertMany([
          shared,
          { ...shared, _id: new ObjectId() },
          JobFactoryHelpers.failed({ name: queueName }),
        ]);
      const counts: number[] = [];
      monque.on("jobs:retried", ({ count }) => {
        counts.push(count);
      });
      const { count, errors } = await monque.retryJobs({ name: queueName });
      const [remaining] = await listJobs(monque, { status: JobStatus.CANCELLED });
      expect({ count, counts }).toStrictEqual({ count: 2, counts: [2] });
      expect(errors).toStrictEqual([
        {
          jobId: remaining?._id.toHexString(),
          error: "Cannot retry job: another job holds the same unique key",
        },
      ]);
    },
  );

  it("lists and changes only jobs with the exact name in a collection with a collation", async () => {
    const collectionName = uniqueCollectionName("exact_names");
    const collation = { locale: "en", strength: 2 };
    const collection = await suite.db.createCollection(collectionName, { collation });
    const { monque } = await suite.create({ collectionName });

    const jobs = ["MAIL", "mail"].flatMap((name) => [
      JobFactory.build({ name }),
      JobFactoryHelpers.failed({ name }),
      JobFactoryHelpers.failed({ name, uniqueKey: "a" }),
    ]);

    await collection.insertMany(jobs);
    const others = jobs.filter(({ name }) => name === "mail");

    const { jobs: listed } = await monque.listJobs({ filter: { name: "MAIL" } });
    expect(listed.map(({ name }) => name)).toStrictEqual(["MAIL", "MAIL", "MAIL"]);
    await expect(monque.cancelJobs({ name: "MAIL" })).resolves.toMatchObject({ count: 1 });
    await expect(monque.retryJobs({ name: "MAIL" })).resolves.toMatchObject({ count: 3 });
    await expect(monque.deleteJobs({ name: "MAIL" })).resolves.toMatchObject({ count: 3 });
    await expect(collection.find().toArray()).resolves.toStrictEqual(others);
  });

  it("retries more unique jobs than one batch holds", async () => {
    const { monque, collection } = await suite.create();

    const jobs = Array.from({ length: 1002 }, (_, index) =>
      JobFactoryHelpers.failed({ name: queueName, uniqueKey: String(index) }),
    );

    await collection.insertMany(jobs);
    await monque.enqueue(queueName, {}, { uniqueKey: "0" });
    await monque.enqueue(queueName, {}, { uniqueKey: "1001" });
    const { count, errors } = await monque.retryJobs({ status: JobStatus.FAILED });
    expect(count).toBe(1000);
    expect(errors).toHaveLength(2);
    expect(new Set(errors.map(({ jobId }) => jobId))).toStrictEqual(
      new Set([jobs[0], jobs[1001]].map((job) => job?._id.toHexString())),
    );
  });

  it("retries the selected jobs when the caller changes the selector meanwhile", async () => {
    const { monque, collection } = await suite.create();
    await collection.insertOne(JobFactoryHelpers.failed({ name: queueName }));
    const selector = { name: queueName };
    const retried = monque.retryJobs(selector);
    selector.name = "";
    await expect(retried).resolves.toStrictEqual({ count: 1, errors: [] });
  });

  it("keeps a job with a unique key that another scheduler retries and claims in the meantime", async () => {
    const collectionName = uniqueCollectionName("retry_race");
    const observed = spyOnNextCollection(suite.db, collectionName);
    const { monque, collection } = await suite.create({ collectionName });
    const jobs = ["claimed", "failed"].map((uniqueKey) => JobFactoryHelpers.failed({ uniqueKey }));
    await collection.insertMany(jobs);
    const write = observed.bulkWrite.bind(observed);
    vi.spyOn(observed, "bulkWrite").mockImplementationOnce(async (...args) => {
      await collection.updateOne({ uniqueKey: "claimed" }, { $set: { status: "processing" } });

      return await write(...args);
    });

    await expect(monque.retryJobs({})).resolves.toStrictEqual({ count: 1, errors: [] });
    await expect(collection.find().toArray()).resolves.toMatchObject([
      { ...jobs[0], status: JobStatus.PROCESSING },
      { uniqueKey: "failed", status: JobStatus.PENDING },
    ]);
  });

  it("announces the jobs that it retried before a unique index of the application rejects one", async () => {
    const { monque, collection } = await suite.create();
    await collection.createIndexes([
      {
        key: { "data.email": 1 },
        unique: true,
        partialFilterExpression: { status: JobStatus.PENDING },
      },
    ]);
    await monque.enqueue(queueName, { email: "taken" });

    const failed = JobFactoryHelpers.failed({
      name: queueName,
      uniqueKey: "mail",
      data: { email: "taken" },
    });

    await collection.insertMany([
      failed,
      JobFactoryHelpers.failed({ name: queueName }),
      JobFactoryHelpers.failed({ name: queueName, uniqueKey: "free", data: { email: "free" } }),
    ]);
    const counts: number[] = [];
    monque.on("jobs:retried", ({ count }) => {
      counts.push(count);
    });
    await expect(monque.retryJobs({ name: queueName })).rejects.toMatchObject({
      name: "ConnectionError",
      cause: { code: 11_000 },
    });
    expect(counts).toStrictEqual([2]);
    await expect(monque.retryJob(failed._id.toHexString())).rejects.toMatchObject({
      name: "ConnectionError",
      cause: { code: 11_000 },
    });
  });

  it.each([
    {
      operation: "cancelJobs",
      event: "jobs:cancelled",
      run: async (monque: Monque, filter: JobSelector) => await monque.cancelJobs(filter),
      from: [JobStatus.PENDING],
      to: JobStatus.CANCELLED,
    },
    {
      operation: "retryJobs",
      event: "jobs:retried",
      run: async (monque: Monque, filter: JobSelector) => await monque.retryJobs(filter),
      from: [JobStatus.FAILED, JobStatus.CANCELLED],
      to: JobStatus.PENDING,
    },
  ] as const)(
    "$operation changes the matching jobs in the status $from, and announces their number",
    async ({ event, run, from, to }) => {
      const { monque, collection } = await suite.create();
      const statuses = Object.values(JobStatus);

      const jobs = [queueName, "other"].flatMap((name) =>
        statuses.map((status) => JobFactory.build({ name, status, failCount: 3 })),
      );

      await collection.insertMany(jobs);
      const counts: number[] = [];
      monque.on(event, ({ count }) => {
        counts.push(count);
      });

      await expect(run(monque, { name: queueName })).resolves.toStrictEqual({
        count: from.length,
        errors: [],
      });
      await expect(run(monque, { name: "missing" })).resolves.toStrictEqual({
        count: 0,
        errors: [],
      });

      expect(counts).toStrictEqual([from.length]);

      const stored = await collection.find().toArray();
      const changed = new Set<string>(from);

      expect(stored.map(({ name, status }) => ({ name, status }))).toStrictEqual(
        jobs.map(({ name, status }) => ({
          name,
          status: name === queueName && changed.has(status) ? to : status,
        })),
      );
    },
  );

  it("spreads the retried jobs over 30 seconds, and removes their failures and old claims", async () => {
    const { clock } = createManualClock(Date.UTC(2030, 0, 1));
    const { monque, collection } = await suite.create({ clock });

    const failed = Array.from({ length: 50 }, (_, index) =>
      JobFactoryHelpers.failed({
        name: queueName,
        priority: index - 7,
        claimId: "old-claim",
        claimedBy: "old-owner",
        lockedAt: new Date(0),
        lastHeartbeat: new Date(0),
        leaseExpiresAt: new Date(0),
        ...(index % 2 === 0 && { uniqueKey: String(index) }),
      }),
    );

    await collection.insertMany(failed);
    await expect(monque.retryJobs({ status: JobStatus.FAILED })).resolves.toStrictEqual({
      count: 50,
      errors: [],
    });
    const stored = await collection.find().toArray();

    expect(stored).toStrictEqual(
      failed.map(({ _id, name, data, priority, createdAt, uniqueKey }) => ({
        _id,
        name,
        data,
        priority,
        createdAt,
        ...(uniqueKey !== undefined && { uniqueKey }),
        status: JobStatus.PENDING,
        failCount: 0,
        nextRunAt: anyMatcher(Date),
        updatedAt: new Date(clock.now()),
      })),
    );
    const delays = stored.map((job) => job.nextRunAt.getTime() - clock.now());
    const [shortest, longest] = [Math.min(...delays), Math.max(...delays)];

    // The chance that 50 random delays lie within 15 seconds is below one in a billion.
    expect({
      inRange: shortest >= 0 && longest < 30_000,
      spread: longest - shortest > 15_000,
    }).toStrictEqual({ inRange: true, spread: true });
  });

  it("deletes the matching jobs, and announces their number", async () => {
    const { monque, collection } = await suite.create();

    const jobs = [
      JobFactoryHelpers.completed({ createdAt: minutesFromNow(-120) }),
      JobFactoryHelpers.processing({ createdAt: minutesFromNow(-90) }),
      JobFactoryHelpers.pending(),
    ];

    await collection.insertMany(jobs);
    const counts: number[] = [];
    monque.on("jobs:deleted", ({ count }) => {
      counts.push(count);
    });

    await expect(monque.deleteJobs({ createdBefore: minutesFromNow(-60) })).resolves.toStrictEqual({
      count: 2,
      errors: [],
    });
    await expect(monque.deleteJobs({ name: "missing" })).resolves.toStrictEqual({
      count: 0,
      errors: [],
    });

    expect(counts).toStrictEqual([2]);
    await expect(collection.find().toArray()).resolves.toStrictEqual(jobs.slice(2));
  });
});
