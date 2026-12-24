import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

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
        statsCacheTtl: 60_000,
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
      await expect(monque.getQueueStats()).resolves.toMatchObject({ pending: 1, cancelled: 2 });
      await monque.getQueueViewSummaries();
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
      await expect(monque.getQueueStats()).resolves.toMatchObject({ pending: 3, cancelled: 1 });
      await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
        { stats: { pending: 3, cancelled: 1 } },
      ]);
    },
  );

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

  it("lets a listener call the scheduler again after a cancellation, and then rejects with its error", async () => {
    const { monque } = await suite.create();
    const pending = await monque.enqueue(queueName, {});
    await expect(monque.getQueueStats()).resolves.toMatchObject({ pending: 1, cancelled: 0 });
    const failure = new Error("Cancellation observer failed");
    const order: string[] = [];
    let read: ReturnType<Monque["getJob"]> | undefined;
    let repeated: ReturnType<Monque["cancelJob"]> | undefined;
    monque.on("job:cancelled", ({ job }) => {
      order.push(job.status);
      read = monque.getJob(pending._id);
      repeated = monque.cancelJob(pending._id.toHexString());
      throw failure;
    });
    monque.on("job:cancelled", () => {
      order.push("later listener");
    });
    await expect(monque.cancelJob(pending._id.toHexString())).rejects.toMatchObject({
      cause: failure,
    });
    order.push("rejected");
    expect(order).toStrictEqual(["cancelled", "rejected"]);
    expect({
      read: await read,
      repeated: await repeated,
      stats: await monque.getQueueStats(),
    }).toMatchObject({
      read: { status: JobStatus.CANCELLED },
      repeated: { status: JobStatus.CANCELLED },
      stats: { pending: 0, cancelled: 1 },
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

  it("spreads the retried jobs over 30 seconds, and removes their failures", async () => {
    const { monque, collection } = await suite.create();

    await collection.insertMany([
      JobFactoryHelpers.failed({ name: queueName, failCount: 10, nextRunAt: minutesFromNow(60) }),
      JobFactoryHelpers.failed({ name: queueName, uniqueKey: "own", failCount: 10 }),
    ]);
    const before = Date.now();
    await expect(monque.retryJobs({ status: JobStatus.FAILED })).resolves.toMatchObject({
      count: 2,
    });

    const stored = await collection.find().toArray();

    expect(stored).toMatchObject([{ failCount: 0 }, { failCount: 0 }]);

    for (const job of stored) {
      expect(job).not.toHaveProperty("failReason");
      expect(job.nextRunAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(job.nextRunAt.getTime()).toBeLessThanOrEqual(Date.now() + 30_000);
    }
  });

  it.each([
    {
      label: "older than a date",
      filter: { createdBefore: minutesFromNow(-60) },
      remaining: ["new"],
    },
    {
      label: "newer than a date",
      filter: { createdAfter: minutesFromNow(-60) },
      remaining: ["old"],
    },
    { label: "in every status", filter: {}, remaining: [] },
    { label: "of no matching name", filter: { name: "missing" }, remaining: ["old", "new"] },
  ])("deletes the jobs $label, and announces their number", async ({ filter, remaining }) => {
    const { monque, collection } = await suite.create();

    await collection.insertMany([
      JobFactoryHelpers.completed({ name: "old", createdAt: minutesFromNow(-120) }),
      JobFactoryHelpers.processing({ name: "new" }),
    ]);
    const counts: number[] = [];
    monque.on("jobs:deleted", ({ count }) => {
      counts.push(count);
    });

    const count = 2 - remaining.length;
    await expect(monque.deleteJobs(filter)).resolves.toStrictEqual({ count, errors: [] });

    expect(counts).toStrictEqual(count === 0 ? [] : [count]);

    const stored = await collection.find().toArray();

    expect(stored.map(({ name }) => name)).toStrictEqual(remaining);
  });
});
