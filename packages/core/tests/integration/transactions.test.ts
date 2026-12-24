import { Collection, MongoError, MongoServerError } from "mongodb";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { Monque } from "@/scheduler";
import { checkTrace } from "@test-utils/spock";
import { getMongoClient } from "@tests/setup/mongodb";
import { cleanupTestDb, getTestDb, listJobs, waitFor } from "@tests/setup/test-utils";

// Runs synchronously inside withTransaction, before the driver inspects the rejection.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Assert the exact unknown rejection at the native transaction callback boundary before the driver handles it.
const assertNativeTransactionFailure = (failure: unknown, original: MongoServerError) => {
  expect({
    original: Object.is(failure, original),
    nativeClass: failure instanceof MongoError,
    retryable: failure instanceof MongoError && failure.hasErrorLabel("TransientTransactionError"),
  }).toStrictEqual({ original: true, nativeClass: true, retryable: true });
};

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

        const awaitedResult1 = await monque.enqueue(
          "work",
          { id: 99 },
          { session, uniqueKey: "order-1", priority: 99 },
        );

        expect(awaitedResult1._id).toStrictEqual(first._id);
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
    const awaitedResult2 = await listJobs(monque, { name: "annual" });
    expect(awaitedResult2[0]).toMatchObject({
      priority: 12,
      timezone: "UTC",
    });
    await expect(
      db.collection("monque_jobs").countDocuments({ session: { $exists: true } }),
    ).resolves.toBe(0);
  });

  it.each([new Error("Caller aborted"), { reason: "Caller aborted" }])(
    "preserves the caller transaction callback rejection %j without retrying",
    async (failure) => {
      const trace = createTrace(await visible());
      let attempts = 0;
      const client = await getMongoClient();
      await client.withSession(async (session) => {
        await expect(
          session.withTransaction(async () => {
            attempts += 1;
            await db.collection("orders").insertOne({ reference: "caller-abort" }, { session });
            await monque.enqueue("work", {}, { session });
            await monque.now("work", {}, { session });
            await monque.enqueueMany([{ name: "work", data: {} }], { session });
            await monque.schedule("@daily", "work", {}, { session, timezone: "UTC" });
            trace.step("write", await visible());
            // oxlint-disable-next-line typescript/only-throw-error -- Caller callbacks may reject with arbitrary JavaScript values.
            throw failure;
          }),
        ).rejects.toBe(failure);
        expect(session.hasEnded).toBe(false);
      });
      trace.step("abort", await visible());
      await expect(checkTrace("transaction", trace)).resolves.toMatchObject({ kind: "matches" });
      expect({
        attempts,
        orders: await db.collection("orders").countDocuments(),
        jobs: await listJobs(monque),
      }).toStrictEqual({ attempts: 1, orders: 0, jobs: [] });
    },
  );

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

  it("preserves native error labels so withTransaction can retry the whole transaction", async () => {
    const transient = new MongoServerError({
      message: "Write conflict",
      code: 112,
      errorLabels: ["TransientTransactionError"],
    });

    // oxlint-disable-next-line typescript/unbound-method -- The original prototype method is invoked with its collection receiver through call.
    const original = Collection.prototype.insertOne;
    let injected = false;
    vi.spyOn(Collection.prototype, "insertOne").mockImplementation(async function insertOne(
      this: Collection,
      document,
      options,
    ) {
      if (this.collectionName === "monque_jobs" && !injected) {
        injected = true;
        throw transient;
      }

      return await original.call(this, document, options);
    });
    let attempts = 0;
    const client = await getMongoClient();
    await client.withSession(async (session) => {
      await session.withTransaction(async () => {
        attempts += 1;
        await db.collection("orders").insertOne({ reference: "retry" }, { session });
        await monque.enqueue("work", {}, { session, priority: 9 });
      });
    });
    expect(attempts).toBe(2);
    await expect(db.collection("orders").countDocuments()).resolves.toBe(1);
    await expect(listJobs(monque)).resolves.toMatchObject([{ priority: 9 }]);
  });

  it.each(["enqueue", "immediate", "batch", "recurring"] as const)(
    "preserves native transaction retry labels for prioritized %s writes",
    async (kind) => {
      const transient = new MongoServerError({
        message: "Write conflict",
        code: 112,
        errorLabels: ["TransientTransactionError"],
      });

      if (kind === "batch") {
        vi.spyOn(Collection.prototype, "bulkWrite").mockRejectedValueOnce(transient);
      } else if (kind === "recurring") {
        vi.spyOn(Collection.prototype, "findOneAndUpdate").mockRejectedValueOnce(transient);
      }

      const caughtErrors: unknown[] = [];
      let attempts = 0;
      const client = await getMongoClient();
      await client.withSession(async (session) => {
        await session.withTransaction(async () => {
          attempts += 1;
          await monque.now("transaction-companion", {}, { session, priority: -1 });

          if (attempts === 1 && (kind === "enqueue" || kind === "immediate")) {
            vi.spyOn(Collection.prototype, "insertOne").mockRejectedValueOnce(transient);
          }

          try {
            if (kind === "enqueue") {
              await monque.enqueue("work", {}, { session, priority: 17 });
            } else if (kind === "immediate") {
              await monque.now("work", {}, { session, priority: 17 });
            } else if (kind === "batch") {
              await monque.enqueueMany([{ name: "work", data: {}, priority: 17 }], { session });
            } else {
              await monque.schedule(
                "0 9 * * *",
                "work",
                {},
                {
                  session,
                  priority: 17,
                  uniqueKey: "recurring",
                },
              );
            }
          } catch (error) {
            // These assertions execute inside the driver's callback, before its retry decision.
            assertNativeTransactionFailure(error, transient);
            caughtErrors.push(error);
            throw error;
          }
        });
      });
      expect({
        attempts,
        caughtErrorCount: caughtErrors.length,
        originalError: Object.is(caughtErrors[0], transient),
      }).toStrictEqual({
        attempts: 2,
        caughtErrorCount: 1,
        originalError: true,
      });
      const jobs = await listJobs(monque);
      expect(new Set(jobs.map((job) => job.priority))).toStrictEqual(new Set([-1, 17]));
    },
  );
});
