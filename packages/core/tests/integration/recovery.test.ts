import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import type { Job } from "@/jobs";
import { JobStatus } from "@/jobs";
import { Monque } from "@/scheduler";
import { TEST_CONSTANTS } from "@test-utils/constants.js";
import {
  cleanupTestDb,
  clearCollection,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils.js";
import { JobFactory, JobFactoryHelpers } from "@tests/factories/job.factory.js";

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

describe("recovery and cleanup", () => {
  let db: Db;
  let collectionName: string;
  const monqueInstances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("recovery");
  });

  afterEach(async () => {
    await stopMonqueInstances(monqueInstances);

    if (collectionName) {
      await clearCollection(db, collectionName);
    }
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });
  it("returns expired claims to pending on startup and leaves other claims alone", async () => {
    collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
    const collection = db.collection<Job>(collectionName);

    const claims = [
      { name: "expired lease", lockedAt: minutesFromNow(-6), leaseExpiresAt: minutesFromNow(-1) },
      { name: "renewed lease", lockedAt: minutesFromNow(-120), leaseExpiresAt: minutesFromNow(4) },
      { name: "old claim without a lease", lockedAt: minutesFromNow(-31) },
      { name: "recent claim without a lease", lockedAt: minutesFromNow(-29) },
    ];

    await collection.insertMany(
      claims.map((claim) => JobFactoryHelpers.processing({ ...claim, claimedBy: "other" })),
    );
    const monque = new Monque(db, { collectionName });
    monqueInstances.push(monque);
    const recovered = vi.fn<(payload: MonqueEventMap["stale:recovered"]) => void>();
    monque.on("stale:recovered", recovered);
    await monque.initialize();

    expect(recovered).toHaveBeenCalledExactlyOnceWith({ count: 2 });
    const jobs = await collection.find().sort({ _id: 1 }).toArray();
    expect(jobs.map(({ name, status, claimedBy }) => ({ name, status, claimedBy }))).toStrictEqual([
      { name: "expired lease", status: JobStatus.PENDING, claimedBy: undefined },
      { name: "renewed lease", status: JobStatus.PROCESSING, claimedBy: "other" },
      { name: "old claim without a lease", status: JobStatus.PENDING, claimedBy: undefined },
      { name: "recent claim without a lease", status: JobStatus.PROCESSING, claimedBy: "other" },
    ]);
  });
  describe("failReason cleanup", () => {
    it("should remove failReason on successful completion", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const monque = new Monque(db, { collectionName, pollInterval: 100 });
      monqueInstances.push(monque);
      await monque.initialize();
      const collection = db.collection<Job>(collectionName);

      // Insert a job that has failed previously
      const result = await collection.insertOne(
        JobFactory.build({
          name: TEST_CONSTANTS.JOB_NAME,
          failCount: 1,
          failReason: "Previous error",
        }),
      );

      const jobId = result.insertedId;
      const handler = vi.fn<() => void>();
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      monque.start();
      await waitFor(async () => {
        const doc = await collection.findOne({ _id: jobId });

        return doc?.status === JobStatus.COMPLETED;
      });
      const job = await collection.findOne({ _id: jobId });
      // Fail count is preserved for one-time jobs to show history of failures before success
      expect({
        jobStatus: job?.status,
        jobFailCount: job?.failCount,
      }).toStrictEqual({
        jobStatus: JobStatus.COMPLETED,
        jobFailCount: 1,
      });
      expect(job).not.toHaveProperty("failReason");
    });

    it("should remove failReason on successful completion of recurring job", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const monque = new Monque(db, { collectionName, pollInterval: 100 });
      monqueInstances.push(monque);
      await monque.initialize();
      const collection = db.collection<Job>(collectionName);

      // Insert a recurring job that has failed previously
      const result = await collection.insertOne(
        JobFactory.build({
          name: TEST_CONSTANTS.JOB_NAME,
          // Every minute
          repeatInterval: "* * * * *",
          failCount: 1,
          failReason: "Previous error",
        }),
      );

      const jobId = result.insertedId;
      const handler = vi.fn<() => void>();
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      monque.start();
      await waitFor(async () => {
        const doc = await collection.findOne({ _id: jobId });

        // For recurring jobs, status goes back to PENDING
        // We can check if failCount is reset to 0
        return doc?.status === JobStatus.PENDING && doc?.failCount === 0;
      });
      const job = await collection.findOne({ _id: jobId });
      expect({
        jobStatus: job?.status,
        jobFailCount: job?.failCount,
      }).toStrictEqual({
        jobStatus: JobStatus.PENDING,
        jobFailCount: 0,
      });
      expect(job).not.toHaveProperty("failReason");
    });
  });
});
