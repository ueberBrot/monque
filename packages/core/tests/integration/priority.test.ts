import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { Collection, ObjectId } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStateError, Monque } from "@/index";
import { listJobs, uniqueCollectionName, waitFor, useSchedulers } from "@test-utils/test-utils";
import { getMongoClient } from "@tests/setup/mongodb";
import { requireValue } from "@tests/setup/require-value.js";
import { forEachSequential } from "@tests/setup/sequential.js";

describe("Job priorities", () => {
  const suite = useSchedulers("priority");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("claims ready jobs in priority order with a single worker slot", async () => {
    const priorityLists = fc.array(fc.integer({ min: -50, max: 50 }), {
      minLength: 3,
      maxLength: 8,
    });

    await fc.assert(
      fc.property(priorityLists, async (priorities) => {
        const monque = new Monque(suite.db, {
          collectionName: uniqueCollectionName("priority_order"),
          defaultWorkerConcurrency: 1,
          pollInterval: 20,
        });

        await monque.initialize();

        const started: number[] = [];
        const completed: string[] = [];

        monque.register("work", (job) => {
          started.push(job.priority ?? 0);
        });
        monque.on("job:complete", ({ job }) => {
          completed.push(requireValue(job._id).toHexString());
        });

        try {
          await monque.enqueueMany(
            priorities.map((priority) => ({ name: "work", data: {}, priority })),
          );
          monque.start();
          await waitFor(() => completed.length === priorities.length);
          expect(started).toStrictEqual(priorities.toSorted((a, b) => b - a));
          await expect(monque.cancelJob(requireValue(completed[0]))).rejects.toThrow(JobStateError);
        } finally {
          await monque.dispose();
        }
      }),
      { numRuns: 6, plugins: [fc.interruptAfterTimeLimit(50_000, { failOnInterrupt: true })] },
    );
  }, 60_000);

  it("exposes explicit and default priorities through single intake and public reads", async () => {
    const { monque } = await suite.create({ collectionName: uniqueCollectionName("priority") });
    await forEachSequential(
      [7, 0, -3, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, undefined],
      async (priority) => {
        const before = Date.now();
        const job = await monque.now("work", {}, priority === undefined ? {} : { priority });
        expect(job.priority).toBe(priority ?? 0);
        expect(job.nextRunAt.getTime()).toBeGreaterThanOrEqual(before);
        expect(job.nextRunAt.getTime()).toBeLessThanOrEqual(Date.now());
        await expect(monque.getJob(job._id)).resolves.toMatchObject({ priority: priority ?? 0 });
      },
    );
    const page = await monque.getJobSummariesWithCursor();
    expect(page.jobs.map((job) => job.priority)).toStrictEqual([
      7,
      0,
      -3,
      Number.MIN_SAFE_INTEGER,
      Number.MAX_SAFE_INTEGER,
      0,
    ]);
  });

  it("rejects invalid runtime priorities before creating any Jobs", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("invalid-priority"),
    });

    await forEachSequential(
      ["1", null, true, {}, 0.5, Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1],
      async (priority) => {
        await expect(
          monque.enqueue("work", {}, { priority: fromAny<number, unknown>(priority) }),
        ).rejects.toThrow("Priority must be a signed safe integer");
      },
    );
    await expect(listJobs(monque)).resolves.toStrictEqual([]);
  });

  it("claims due Jobs by priority and Jobs without a stored priority last", async () => {
    const { monque, collection } = await suite.create({ defaultWorkerConcurrency: 1 });
    await monque.enqueue("work", "negative", { priority: -3, runAt: new Date(0) });
    await monque.enqueue("work", "default");
    await monque.enqueue("work", "urgent", { priority: 7 });
    const unprioritized = await monque.enqueue("work", "unprioritized", { runAt: new Date(0) });
    await collection.updateOne({ _id: unprioritized._id }, { $unset: { priority: "" } });
    const started: unknown[] = [];
    monque.on("job:start", ({ data, priority }) => {
      started.push({ data, priority });
    });
    monque.register("work", () => {});
    monque.start();
    await waitFor(() => started.length === 4);
    expect(started).toStrictEqual([
      { data: "urgent", priority: 7 },
      { data: "default", priority: 0 },
      { data: "negative", priority: -3 },
      { data: "unprioritized", priority: 0 },
    ]);
  });

  it("persists default priority on recurring and batch Jobs and leaves duplicates unchanged", async () => {
    const { monque, collection } = await suite.create();
    const runAt = new Date(Date.now() + 60_000);

    const original = await monque.enqueue(
      "work",
      { original: true },
      { priority: -5, uniqueKey: "active", runAt },
    );

    await expect(
      monque.enqueue("work", { replacement: true }, { priority: 10, uniqueKey: "active" }),
    ).resolves.toStrictEqual(original);
    const scheduled = await monque.schedule("0 * * * *", "recurring", {});
    expect(scheduled.priority).toBe(0);
    await expect(collection.findOne({ _id: scheduled._id })).resolves.toMatchObject({
      priority: 0,
    });
    await monque.enqueueMany([{ name: "batch", data: {} }]);
    const jobs = await listJobs(monque, { name: "batch" });
    expect(jobs[0]?.priority).toBe(0);
  });

  it("breaks equal-priority ties by due time then identifier, independently of insertion order", async () => {
    const collectionName = uniqueCollectionName("ties");
    const now = new Date();
    await suite.db.collection(collectionName).insertMany(
      [3, 2, 1].map((id) => ({
        _id: new ObjectId(id.toString().padStart(24, "0")),
        name: "work",
        data: id,
        priority: 2,
        status: "pending",
        nextRunAt: new Date(now.getTime() - (id === 3 ? 10_000 : 1000)),
        failCount: 0,
        createdAt: now,
        updatedAt: now,
      })),
    );
    const { monque } = await suite.create({ collectionName, defaultWorkerConcurrency: 1 });
    const received: unknown[] = [];
    monque.register("work", (job) => {
      received.push(job.data);
    });
    monque.start();
    await waitFor(() => received.length === 3);
    expect(received).toStrictEqual([3, 1, 2]);
  });

  it.each([false, true])(
    "discovers due lower priorities beside future urgent work and wakes at deadlines (polling: %s)",
    async (polling) => {
      if (polling) {
        vi.spyOn(Collection.prototype, "watch").mockImplementation(() => {
          throw new Error("Change Streams unavailable");
        });
      }

      const collectionName = uniqueCollectionName("due-priority");
      const producer = new Monque(suite.db, { collectionName });

      const consumer = new Monque(suite.db, {
        collectionName,
        defaultWorkerConcurrency: 1,
        pollInterval: polling ? 20 : 60_000,
        safetyPollInterval: 60_000,
      });

      suite.track(producer, consumer);
      await producer.initialize();
      await consumer.initialize();
      const received: unknown[] = [];
      let futureStart = 0;
      consumer.register("work", (job) => {
        received.push(job.data);

        if (job.data === "future") {
          futureStart = Date.now();
        }
      });
      const runAt = new Date(Date.now() + 2500);
      await producer.enqueue("work", "future", { priority: 100, runAt });
      await producer.enqueue("work", "due", { priority: -5 });
      consumer.start();
      await waitFor(() => received.length === 2, { timeout: 5000, interval: 10 });
      expect(received).toStrictEqual(["due", "future"]);
      expect(futureStart).toBeGreaterThanOrEqual(runAt.getTime());
      await producer.enqueue("work", "external", { priority: 25 });
      await waitFor(() => received.length === 3, { timeout: 5000, interval: 10 });
      expect(received[2]).toBe("external");
    },
  );

  it("keeps priority scoped to a Job Name under shared capacity and collection collation", async () => {
    const collectionName = uniqueCollectionName("fair-priority");
    await suite.db.createCollection(collectionName, { collation: { locale: "en", strength: 2 } });
    const { monque } = await suite.create({ collectionName, instanceConcurrency: 1 });
    const received: unknown[] = [];

    for (const name of ["email", "other"]) {
      monque.register(name, (job) => {
        received.push(job.data);
      });
    }

    await monque.enqueue("EMAIL", "routine", { priority: 1 });
    await monque.enqueue("EMAIL", "urgent", { priority: 100 });
    await monque.enqueue("other", "other", { priority: -100 });
    monque.start();
    await waitFor(() => received.length === 3);
    expect(received).toStrictEqual(["urgent", "other", "routine"]);
  });

  it("retains one atomic owner per Job across concurrent prioritized consumers", async () => {
    const collectionName = uniqueCollectionName("owners-priority");

    const consumers = ["priority-owner-1", "priority-owner-2"].map(
      (schedulerInstanceId) => new Monque(suite.db, { collectionName, schedulerInstanceId }),
    );

    suite.track(...consumers);
    await Promise.all(
      consumers.map(async (consumer) => {
        await consumer.initialize();
      }),
    );
    const claims: string[] = [];
    const ids: string[] = [];

    for (const [index, consumer] of consumers.entries()) {
      consumer.register("work", (job) => {
        expect(job.claimedBy).toBe(`priority-owner-${index + 1}`);
        expect(job.claimId).toBeTypeOf("string");
        claims.push(requireValue(job.claimId));
        ids.push(requireValue(job._id).toHexString());
      });
    }

    await requireValue(consumers[0]).enqueueMany(
      Array.from({ length: 20 }, (_, index) => ({ name: "work", data: {}, priority: index - 10 })),
    );

    for (const consumer of consumers) {
      consumer.start();
    }

    await waitFor(() => ids.length === 20);
    expect({
      newSetIdsSize: new Set(ids).size,
      newSetClaimsSize: new Set(claims).size,
    }).toStrictEqual({
      newSetIdsSize: 20,
      newSetClaimsSize: 20,
    });
  });

  it("keeps caller-owned transaction commit and rollback behavior for prioritized single writes", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("priority-transaction"),
    });

    const client = await getMongoClient();
    await client.withSession(async (session) => {
      await session.withTransaction(async () => {
        await monque.enqueue("work", "enqueued", { priority: -4, session });
        await monque.now("work", "immediate", { priority: 9, session });
        await expect(listJobs(monque)).resolves.toStrictEqual([]);
      });
      expect(session.hasEnded).toBe(false);
    });
    await expect(listJobs(monque)).resolves.toMatchObject([{ priority: -4 }, { priority: 9 }]);
    await client.withSession(async (session) => {
      session.startTransaction();
      await monque.now("work", "aborted", { priority: 100, session });
      await session.abortTransaction();
      expect(session.hasEnded).toBe(false);
    });
    await expect(listJobs(monque)).resolves.toMatchObject([
      { data: "enqueued" },
      { data: "immediate" },
    ]);
  });
});
