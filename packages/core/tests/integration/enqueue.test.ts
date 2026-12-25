import { Collection, MongoBulkWriteError } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import type { Monque } from "@/scheduler";
import { ConnectionError } from "@/shared";
import { minutesFromNow, useSchedulers, waitFor } from "@test-utils/test-utils.js";
import { stringContainingMatcher } from "@tests/setup/matchers.js";

describe("enqueue", () => {
  const suite = useSchedulers("enqueue");

  describe("enqueueMany", () => {
    let monque: Monque;
    let collection: Collection<Job>;
    beforeEach(async () => {
      ({ monque, collection } = await suite.create({
        maxPayloadSize: 128,
        pollInterval: 60_000,
        safetyPollInterval: 60_000,
      }));
    });

    it("preserves active payloads, deduplication, and per-job scheduling in a mixed batch", async () => {
      const existing = await monque.enqueue("work", { original: true }, { uniqueKey: "existing" });
      await collection.updateOne({ _id: existing._id }, { $set: { status: JobStatus.PROCESSING } });
      const completed = await monque.enqueue("work", {}, { uniqueKey: "completed" });
      await collection.updateOne({ _id: completed._id }, { $set: { status: JobStatus.COMPLETED } });
      const runAt = new Date(Date.now() + 60_000);
      await expect(
        monque.enqueueMany([
          { name: "work", data: { replacement: true }, uniqueKey: "existing" },
          { name: "work", data: { first: true }, uniqueKey: "new" },
          { name: "work", data: { first: true }, uniqueKey: "new" },
          { name: "plain", data: {} },
          { name: "plain", data: { delayed: true }, runAt },
          { name: "work", data: {}, uniqueKey: "completed" },
        ]),
      ).resolves.toStrictEqual({ insertedCount: 4, deduplicatedCount: 2 });
      const current = await monque.getJob(existing._id);
      expect(current?.data).toStrictEqual({ original: true });
      await expect(collection.findOne({ uniqueKey: "new" })).resolves.toMatchObject({
        data: { first: true },
        status: JobStatus.PENDING,
      });
      await expect(collection.findOne({ "data.delayed": true })).resolves.toMatchObject({
        nextRunAt: runAt,
      });
      expect({
        completedKeyCount: await collection.countDocuments({ uniqueKey: "completed" }),
        totalCount: await collection.countDocuments(),
      }).toStrictEqual({ completedKeyCount: 2, totalCount: 6 });
    });

    it.each([
      { name: "", data: {} },
      { name: "work", data: {}, uniqueKey: "" },
      { name: "work", data: { text: "x".repeat(256) } },
    ])("validates the entire batch before writing: %j", async (invalid) => {
      await expect(monque.enqueueMany([{ name: "valid", data: {} }, invalid])).rejects.toThrow(
        Error,
      );
      await expect(collection.countDocuments()).resolves.toBe(0);
    });

    it("deduplicates concurrent batches against the same active job", async () => {
      const results = await Promise.all(
        Array.from(
          { length: 16 },
          async (_, attempt) =>
            await monque.enqueueMany([
              { name: "work", data: { attempt }, uniqueKey: "shared" },
              { name: "work", data: { attempt }, uniqueKey: "shared" },
            ]),
        ),
      );

      expect({
        insertedCount: results.reduce((sum, result) => sum + result.insertedCount, 0),
        deduplicatedCount: results.reduce((sum, result) => sum + result.deduplicatedCount, 0),
      }).toStrictEqual({
        insertedCount: 1,
        deduplicatedCount: 31,
      });
      await expect(collection.countDocuments()).resolves.toBe(1);
      const existing = await monque.enqueue("work", {}, { uniqueKey: "shared" });
      await monque.cancelJob(existing._id.toString());
      await monque.enqueue("work", {}, { uniqueKey: "shared" });
      const other = await monque.enqueue("other", {}, { uniqueKey: "shared" });
      expect(other.name).toBe("other");
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.register("work", async () => {
        started.resolve();
        await release.promise;
      });
      monque.start();

      try {
        await started.promise;
        const duplicate = await monque.enqueue("work", {}, { uniqueKey: "shared" });
        expect(duplicate.status).toBe(JobStatus.PROCESSING);
      } finally {
        release.resolve();
        await monque.stop();
      }
    });

    it("notifies local workers for immediate and delayed inserts without change streams", async () => {
      const watch = vi.spyOn(Collection.prototype, "watch").mockImplementation(() => {
        throw new Error("Change streams unavailable");
      });

      const received: number[] = [];
      let delayedStartedAt: number | undefined;
      const runAt = new Date(Date.now() + 1000);
      monque.register<{
        id: number;
      }>("work", (job) => {
        if (job.data.id === 2) {
          delayedStartedAt = Date.now();
        }

        received.push(job.data.id);
      });

      try {
        monque.start();
        await monque.enqueueMany([
          { name: "work", data: { id: 1 } },
          { name: "work", data: { id: 2 }, runAt },
        ]);
        await waitFor(() => received.length === 2, { timeout: 5000 });
        expect(delayedStartedAt).toBeGreaterThanOrEqual(runAt.getTime());
        expect(received).toStrictEqual([1, 2]);
      } finally {
        await monque.stop();
        watch.mockRestore();
      }
    });

    it("does not swallow an unrelated unique-index rejection", async () => {
      await collection.createIndexes([{ key: { "data.email": 1 }, unique: true, sparse: true }]);
      await monque.enqueue("existing", { email: "same@example.test" });
      await expect(
        monque.enqueueMany([
          { name: "work", data: { email: "same@example.test" }, uniqueKey: "new" },
        ]),
      ).rejects.toThrow(ConnectionError);
      await expect(collection.countDocuments({ name: "work" })).resolves.toBe(0);
    });

    it("preserves an unrelated index failure when a later input creates the same active key", async () => {
      await collection.createIndexes([{ key: { "data.email": 1 }, unique: true, sparse: true }]);
      await monque.enqueue("existing", { email: "taken@example.test" });
      // oxlint-disable-next-line typescript/unbound-method -- Invoke the native method with its original Collection receiver through apply.
      const original = Collection.prototype.bulkWrite;
      let nativeFailure: unknown;

      const bulkWrite = vi
        .spyOn(Collection.prototype, "bulkWrite")
        .mockImplementation(async function captureNativeBulkFailure(this: Collection, ...args) {
          try {
            return await original.apply(this, args);
          } catch (error) {
            nativeFailure = error;
            throw error;
          }
        });

      let failure: unknown;

      try {
        await monque.enqueueMany([
          { name: "work", data: { email: "taken@example.test" }, uniqueKey: "shared" },
          { name: "work", data: { email: "free@example.test" }, uniqueKey: "shared" },
        ]);
      } catch (error) {
        failure = error;
      } finally {
        bulkWrite.mockRestore();
      }

      if (!(nativeFailure instanceof MongoBulkWriteError)) {
        throw new TypeError("Expected a native bulk failure");
      }

      expect(failure).toBeInstanceOf(ConnectionError);

      if (!(failure instanceof ConnectionError)) {
        throw new TypeError("Expected the partial failure to reject intake");
      }

      expect(failure.cause).toBe(nativeFailure);
      expect({
        errors: nativeFailure.result.getWriteErrors().map(({ index, code, errInfo, errmsg }) => ({
          index,
          code,
          errInfo,
          errmsg,
        })),
        inserted: nativeFailure.result.upsertedCount,
        insertedIndices: Object.keys(nativeFailure.result.upsertedIds),
      }).toMatchObject({
        errors: [{ index: 0, code: 11_000, errmsg: stringContainingMatcher("data.email_1") }],
        inserted: 1,
        insertedIndices: ["1"],
      });
      await expect(
        collection.findOne({ name: "work", uniqueKey: "shared" }),
      ).resolves.toMatchObject({ data: { email: "free@example.test" } });
    });

    it("preserves successful writes and native error details when another job is rejected", async () => {
      await suite.db.command({
        collMod: collection.collectionName,
        validator: { "data.reject": { $ne: true } },
      });
      let failure: unknown;

      try {
        await monque.enqueueMany([
          { name: "work", data: { id: 1 } },
          { name: "work", data: { id: 2, reject: true } },
          { name: "work", data: { id: 3 } },
        ]);
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(ConnectionError);

      if (
        !(failure instanceof ConnectionError) ||
        !(failure.cause instanceof MongoBulkWriteError)
      ) {
        throw new TypeError("Expected a ConnectionError caused by MongoBulkWriteError");
      }

      expect(failure.cause.result.upsertedCount).toBe(2);
      expect(failure.cause.writeErrors).toMatchObject([{ index: 1, code: 121 }]);
      await expect(collection.find().sort({ "data.id": 1 }).toArray()).resolves.toMatchObject([
        { data: { id: 1 } },
        { data: { id: 3 } },
      ]);
    });
  });

  it.each(["enqueue", "now"] as const)(
    "%s persists a pending job that is due now",
    async (operation) => {
      const { monque, collection } = await suite.create();

      const data = {
        message: "Hello",
        price: 19.99,
        deleted: false,
        optional: null,
        items: [1, 2, 3],
        user: { profile: { name: "John" }, options: ["a", "b"] },
      };

      const before = Date.now();

      const job = await (operation === "now"
        ? monque.now("work", data)
        : monque.enqueue("work", data));

      const after = Date.now();

      const { _id, createdAt, updatedAt, nextRunAt, ...fields } = job;

      expect(fields).toStrictEqual({
        data,
        name: "work",
        status: JobStatus.PENDING,
        priority: 0,
        failCount: 0,
      });

      for (const timestamp of [createdAt, updatedAt, nextRunAt]) {
        expect(timestamp.getTime()).toBeGreaterThanOrEqual(before);
        expect(timestamp.getTime()).toBeLessThanOrEqual(after);
      }

      await expect(collection.findOne({ _id })).resolves.toStrictEqual(job);
    },
  );

  it.each([minutesFromNow(1), minutesFromNow(-1)])("persists the run date %j", async (runAt) => {
    const { monque, collection } = await suite.create();
    const { _id, nextRunAt } = await monque.enqueue("work", {}, { runAt });

    expect(nextRunAt).toStrictEqual(runAt);
    await expect(collection.findOne({ _id })).resolves.toMatchObject({ nextRunAt: runAt });
  });

  it.each([JobStatus.PENDING, JobStatus.PROCESSING])(
    "returns the %s job that holds the unique key",
    async (status) => {
      const { monque, collection } = await suite.create();
      const holder = await monque.enqueue("work", { first: true }, { uniqueKey: "key" });
      await collection.updateOne({ _id: holder._id }, { $set: { status } });

      await expect(
        monque.enqueue("work", { second: true }, { uniqueKey: "key" }),
      ).resolves.toStrictEqual({ ...holder, status });
      await expect(collection.countDocuments()).resolves.toBe(1);
    },
  );

  it.each([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED])(
    "persists a new job when a %s job has the unique key",
    async (status) => {
      const { monque, collection } = await suite.create();
      const { _id } = await monque.enqueue("work", { first: true }, { uniqueKey: "key" });
      await collection.updateOne({ _id }, { $set: { status } });

      await expect(
        monque.enqueue("work", { second: true }, { uniqueKey: "key" }),
      ).resolves.toMatchObject({ data: { second: true }, status: JobStatus.PENDING });
      await expect(collection.countDocuments({ uniqueKey: "key" })).resolves.toBe(2);
    },
  );

  it("persists one job for ten concurrent calls with the same unique key", async () => {
    const { monque, collection } = await suite.create();

    const jobs = await Promise.all(
      Array.from(
        { length: 10 },
        async (_, attempt) => await monque.enqueue("work", { attempt }, { uniqueKey: "key" }),
      ),
    );

    expect(new Set(jobs.map(({ _id }) => _id.toHexString())).size).toBe(1);
    await expect(collection.countDocuments()).resolves.toBe(1);
  });

  it("persists a job for each call with another unique key or with none", async () => {
    const { monque, collection } = await suite.create();
    await monque.enqueue("work", {}, { uniqueKey: "first" });
    await monque.enqueue("work", {}, { uniqueKey: "second" });
    await monque.enqueue("work", {});
    await monque.enqueue("work", {});

    await expect(collection.countDocuments()).resolves.toBe(4);
  });
});
