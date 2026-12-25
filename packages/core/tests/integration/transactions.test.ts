import { Collection, MongoServerError } from "mongodb";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { Monque } from "@/scheduler";
import { checkTrace } from "@test-utils/spock";
import { getMongoClient } from "@tests/setup/mongodb";
import { cleanupTestDb, getTestDb, listJobs, waitFor } from "@tests/setup/test-utils";

const createTransientFailure = () =>
  new MongoServerError({
    message: "Write conflict",
    code: 112,
    errorLabels: ["TransientTransactionError"],
  });

describe("transactional intake", () => {
  let db: Db;
  let monque: Monque;

  const visible = async () => ({
    orders: (await db.collection("orders").countDocuments()) > 0,
    jobs: (await db.collection("monque_jobs").countDocuments()) > 0,
  });

  beforeEach(async () => {
    db = await getTestDb("transactions");
    await db.createCollection("orders");
    monque = new Monque(db, { pollInterval: 60_000, safetyPollInterval: 60_000 });
    await monque.initialize();
  });
  afterEach(async () => {
    await monque.stop();
    await cleanupTestDb(db);
    vi.restoreAllMocks();
  });

  it("publishes business data, a batch, and a recurring job only after commit", async () => {
    const trace = createTrace(await visible());
    const processed: [unknown, number | undefined][] = [];
    monque.register("work", (job) => {
      processed.push([job.data, job.priority]);
    });
    monque.start();
    const client = await getMongoClient();
    await client.withSession(async (session) => {
      await session.withTransaction(async () => {
        await db.collection("orders").insertOne({ reference: "order-1" }, { session });

        const first = await monque.enqueue(
          "work",
          { id: 1 },
          { session, uniqueKey: "order-1", priority: 8 },
        );

        const enqueued = await monque.enqueue(
          "work",
          { id: 99 },
          { session, uniqueKey: "order-1", priority: 99 },
        );

        expect(enqueued._id).toStrictEqual(first._id);
        await expect(
          monque.enqueueMany(
            [
              { name: "work", data: { id: 99 }, uniqueKey: "order-1", priority: 99 },
              { name: "work", data: { id: 2 }, priority: -3 },
            ],
            { session },
          ),
        ).resolves.toStrictEqual({ insertedCount: 1, deduplicatedCount: 1 });
        await monque.schedule(
          "0 0 1 1 *",
          "annual",
          {},
          { session, timezone: "UTC", uniqueKey: "annual", priority: 12 },
        );
        expect({
          processed,
          transactionJobCount: await db.collection("monque_jobs").countDocuments({}, { session }),
          visibleJobCount: await db.collection("monque_jobs").countDocuments(),
          visibleOrderCount: await db.collection("orders").countDocuments(),
          sessionEnded: session.hasEnded,
        }).toStrictEqual({
          transactionJobCount: 3,
          visibleJobCount: 0,
          visibleOrderCount: 0,
          processed: [],
          sessionEnded: false,
        });
        trace.step("write", await visible());
      });
    });
    trace.step("commit", await visible());
    await expect(checkTrace("transaction", trace)).resolves.toMatchObject({ kind: "matches" });
    await waitFor(() => processed.length === 2, { timeout: 5000 });
    expect(processed).toStrictEqual(
      expect.arrayContaining([
        [{ id: 1 }, 8],
        [{ id: 2 }, -3],
      ]),
    );
    await expect(db.collection("orders").countDocuments()).resolves.toBe(1);
    const jobs = await listJobs(monque, { name: "annual" });
    expect(jobs[0]).toMatchObject({
      priority: 12,
      timezone: "UTC",
    });
    await expect(
      db.collection("monque_jobs").countDocuments({ session: { $exists: true } }),
    ).resolves.toBe(0);
  });

  it("stores no job of a transaction that the caller aborts", async () => {
    const failure = new Error("Caller aborted");
    const trace = createTrace(await visible());
    const client = await getMongoClient();
    await client.withSession(async (session) => {
      await expect(
        session.withTransaction(async () => {
          await db.collection("orders").insertOne({ reference: "caller-abort" }, { session });
          await monque.enqueue("work", {}, { session });
          await monque.now("work", {}, { session });
          await monque.enqueueMany([{ name: "work", data: {} }], { session });
          await monque.schedule("@daily", "work", {}, { session, timezone: "UTC" });
          trace.step("write", await visible());
          throw failure;
        }),
      ).rejects.toBe(failure);
    });
    trace.step("abort", await visible());
    await expect(checkTrace("transaction", trace)).resolves.toMatchObject({ kind: "matches" });
  });

  it("rolls back all jobs and business data when a batch write fails", async () => {
    await db.command({ collMod: "monque_jobs", validator: { "data.reject": { $ne: true } } });
    const client = await getMongoClient();
    await expect(
      client.withSession(async (session) => {
        await session.withTransaction(async () => {
          await db.collection("orders").insertOne({ reference: "abort" }, { session });
          await monque.enqueue("work", { id: 1 }, { session, priority: 7 });
          await monque.schedule(
            "0 9 * * *",
            "aborted-report",
            {},
            { session, priority: -8, timezone: "UTC" },
          );
          await monque.enqueueMany(
            [
              { name: "work", data: { id: 2 }, priority: -3 },
              { name: "work", data: { reject: true } },
            ],
            { session },
          );
        });
      }),
    ).rejects.toMatchObject({ code: 121 });
    await expect(db.collection("orders").countDocuments()).resolves.toBe(0);
    await expect(listJobs(monque)).resolves.toStrictEqual([]);
  });

  it("lets the driver repeat the transaction when a write of any kind fails for a moment", async () => {
    vi.spyOn(Collection.prototype, "insertOne").mockRejectedValueOnce(createTransientFailure());
    vi.spyOn(Collection.prototype, "bulkWrite").mockRejectedValueOnce(createTransientFailure());
    vi.spyOn(Collection.prototype, "findOneAndUpdate").mockRejectedValueOnce(
      createTransientFailure(),
    );
    let attempts = 0;
    const client = await getMongoClient();
    await client.withSession(async (session) => {
      await session.withTransaction(async () => {
        attempts += 1;
        await monque.enqueue("single", {}, { session });
        await monque.enqueueMany([{ name: "batch", data: {} }], { session });
        await monque.schedule("@daily", "recurring", {}, { session, uniqueKey: "key" });
      });
    });
    const jobs = await listJobs(monque);
    expect({ attempts, names: jobs.map(({ name }) => name).toSorted() }).toStrictEqual({
      attempts: 4,
      names: ["batch", "recurring", "single"],
    });
  });
});
