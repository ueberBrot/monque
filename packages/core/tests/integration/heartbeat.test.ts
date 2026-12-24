import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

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

import { forEachSequential, requireValue } from "./helpers";

describe("heartbeat mechanism", () => {
  let db: Db;
  let collectionName: string;
  const monqueInstances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("heartbeat");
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
  describe("heartbeat updates during processing", () => {
    it.each([
      { options: {}, lease: 300_000, heartbeat: 30_000 },
      { options: { leaseDuration: 5005 }, lease: 5005, heartbeat: 500 },
      { options: { leaseDuration: 3_600_000 }, lease: 3_600_000, heartbeat: 30_000 },
    ])("claims a job for $lease ms and renews it every $heartbeat ms", async (expected) => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      const claimed: PromiseWithResolvers<Job> = Promise.withResolvers();
      const monque = new Monque(db, { collectionName, ...expected.options });
      monqueInstances.push(monque);
      await monque.initialize();
      monque.register(TEST_CONSTANTS.JOB_NAME, async (job) => {
        claimed.resolve(job);
        await release.promise;
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, {});
      monque.start();

      try {
        const { heartbeatInterval, lastHeartbeat, leaseExpiresAt } = await claimed.promise;
        expect({
          heartbeatInterval,
          lease: requireValue(leaseExpiresAt).getTime() - requireValue(lastHeartbeat).getTime(),
        }).toStrictEqual({ heartbeatInterval: expected.heartbeat, lease: expected.lease });
      } finally {
        release.resolve();
      }
    });

    it("should update lastHeartbeat periodically while processing", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);

      const monque = new Monque(db, {
        collectionName,
        leaseDuration: 5000,
        pollInterval: 50,
      });

      monqueInstances.push(monque);
      await monque.initialize();
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.register(TEST_CONSTANTS.JOB_NAME, async () => {
        started.resolve();
        await release.promise;
      });

      try {
        const job = await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { value: 1 });
        monque.start();
        await started.promise;
        const collection = db.collection<Job>(collectionName);
        const initial = await collection.findOne({ _id: job._id });
        const heartbeat = initial?.lastHeartbeat;
        expect(heartbeat).toBeInstanceOf(Date);

        if (!(heartbeat instanceof Date)) {
          throw new TypeError("Missing initial heartbeat");
        }

        let previous = heartbeat.getTime();

        const heartbeatAdvanced = async () => {
          const doc = await collection.findOne({ _id: job._id });
          const current = doc?.lastHeartbeat;

          if (!(current instanceof Date) || current.getTime() <= previous) {
            return false;
          }

          previous = current.getTime();

          return true;
        };

        await forEachSequential(
          Array.from({ length: Math.ceil(2 / 1) }, (_, index) => index * 1),
          async (_update) => {
            await waitFor(heartbeatAdvanced, { timeout: 5000, interval: 20 });
          },
        );
      } finally {
        release.resolve();
      }
    });

    it("should clear lastHeartbeat when job completes", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);

      const monque = new Monque(db, {
        collectionName,
        pollInterval: 100,
      });

      monqueInstances.push(monque);
      await monque.initialize();
      let completed = false;
      monque.on("job:complete", () => {
        completed = true;
      });
      monque.register(TEST_CONSTANTS.JOB_NAME, () => {});
      const job = await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { value: 1 });
      monque.start();
      await waitFor(() => completed, { timeout: 5000 });
      const collection = db.collection<Job>(collectionName);
      const doc = await collection.findOne({ _id: job._id });
      expect({
        docStatus: doc?.status,
        docLastHeartbeat: doc?.lastHeartbeat,
        docClaimedBy: doc?.claimedBy,
      }).toStrictEqual({
        docStatus: JobStatus.COMPLETED,
        docLastHeartbeat: undefined,
        docClaimedBy: undefined,
      });
    });
  });
  describe("heartbeat cleanup on shutdown", () => {
    it("should release claimed jobs when stop() is called", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const instanceId = "shutdown-instance";

      const monque = new Monque(db, {
        collectionName,
        pollInterval: 50,
        schedulerInstanceId: instanceId,
        shutdownTimeout: 5000,
      });

      monqueInstances.push(monque);
      await monque.initialize();
      let jobStarted = false;
      const jobPromiseResult: PromiseWithResolvers<void> = Promise.withResolvers();
      const resolveJob = jobPromiseResult.resolve;
      const jobPromise = jobPromiseResult.promise;
      monque.register(TEST_CONSTANTS.JOB_NAME, async () => {
        jobStarted = true;
        // Wait until we signal completion
        await jobPromise;
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { value: 1 });
      monque.start();
      await waitFor(() => jobStarted, { timeout: 5000 });
      // Job is now processing - verify it's claimed
      const collection = db.collection<Job>(collectionName);
      let doc = await collection.findOne({ name: TEST_CONSTANTS.JOB_NAME });
      expect(doc?.claimedBy).toBe(instanceId);
      // Let the job complete
      resolveJob?.();
      // Stop should wait for job to complete
      await monque.stop();
      // After stop, job should be completed and claim cleared
      doc = await collection.findOne({ name: TEST_CONSTANTS.JOB_NAME });
      expect({
        docStatus: doc?.status,
        docClaimedBy: doc?.claimedBy,
      }).toStrictEqual({
        docStatus: JobStatus.COMPLETED,
        docClaimedBy: undefined,
      });
    });
  });
});
