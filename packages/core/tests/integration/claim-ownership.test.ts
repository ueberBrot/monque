import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { JobStatus, Monque } from "@/index";
import { checkTrace } from "@test-utils/spock";
import {
  cleanupTestDb,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils";

import { expireLease } from "./helpers";

describe("claim ownership", () => {
  let db: Db;
  const instances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("claim-ownership");
  });
  afterEach(async () => {
    await stopMonqueInstances(instances);
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it.each([false, true])(
    "ignores a late result after the same instance ID reclaims a job (failure: %s)",
    async (fail) => {
      const options = {
        collectionName: uniqueCollectionName("claim"),
        schedulerInstanceId: "reused-instance",
        workerConcurrency: 1,
        pollInterval: 20,
        safetyPollInterval: 20,
        shutdownTimeout: 1,
        maxRetries: 1,
      };

      const original = new Monque(db, options);
      const replacement = new Monque(db, options);
      instances.push(original, replacement);
      await original.initialize();
      const firstStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const secondStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const firstRelease: PromiseWithResolvers<void> = Promise.withResolvers();
      const secondRelease: PromiseWithResolvers<void> = Promise.withResolvers();
      const results = vi.fn<() => void>();

      for (const scheduler of instances) {
        scheduler.on("job:complete", results);
        scheduler.on("job:fail", results);
      }

      original.register("work", async () => {
        firstStarted.resolve();
        await firstRelease.promise;

        if (fail) {
          throw new Error("Late failure");
        }
      });
      replacement.register("work", async () => {
        secondStarted.resolve();
        await secondRelease.promise;
      });
      const job = await original.enqueue("work", {});
      original.start();

      try {
        await firstStarted.promise;
        const claimed = await original.getJob(job._id);

        const observe = async () => {
          const current = await original.getJob(job._id);
          const lease = current?.leaseExpiresAt;

          return {
            processing: current?.status === JobStatus.PROCESSING,
            expired: lease instanceof Date && lease <= new Date(),
            owned: current?.claimId !== undefined && current.claimId === claimed?.claimId,
            results: results.mock.calls.length,
          };
        };

        const trace = createTrace(await observe());
        await original.stop();
        await expireLease(db.collection(options.collectionName), job._id);
        trace.step("expire", await observe());
        await replacement.initialize();
        trace.step("recover", await observe());
        replacement.start();
        await secondStarted.promise;
        trace.step("reclaim", await observe());
        firstRelease.resolve();
        await waitFor(async () => {
          const awaitedResult1 = await original.getQueueViewSummaries();

          return awaitedResult1[0]?.worker?.activeCount === 0;
        });
        trace.step("late_result", await observe());
        secondRelease.resolve();
        await waitFor(() => results.mock.calls.length > 0);
        trace.step("complete", await observe());
        await expect(checkTrace("lease", trace)).resolves.toMatchObject({ kind: "matches" });
      } finally {
        firstRelease.resolve();
        secondRelease.resolve();
        await waitFor(async () => {
          const awaitedResult4 = await original.getQueueViewSummaries();

          return awaitedResult4[0]?.worker?.activeCount === 0;
        });
        await replacement.stop();
      }
    },
  );

  it("retains both executions when the same scheduler reclaims a recovered job", async () => {
    const collectionName = uniqueCollectionName("overlapping-claims");

    const monque = new Monque(db, {
      collectionName,
      workerConcurrency: 2,
      leaseDuration: 5000,
      pollInterval: 20,
      safetyPollInterval: 20,
    });

    const recovery = new Monque(db, { collectionName });
    instances.push(monque, recovery);
    await monque.initialize();
    const firstStarted: PromiseWithResolvers<void> = Promise.withResolvers();
    const secondStarted: PromiseWithResolvers<void> = Promise.withResolvers();
    const firstRelease: PromiseWithResolvers<void> = Promise.withResolvers();
    const secondRelease: PromiseWithResolvers<void> = Promise.withResolvers();
    let executions = 0;
    monque.register("work", async () => {
      if ((executions += 1) === 1) {
        firstStarted.resolve();
        await firstRelease.promise;
      } else {
        secondStarted.resolve();
        await secondRelease.promise;
      }
    });
    const job = await monque.enqueue("work", {});
    monque.start();

    try {
      await firstStarted.promise;
      await expireLease(db.collection(collectionName), job._id);
      await recovery.initialize();
      await secondStarted.promise;
      const awaitedResult5 = await monque.getQueueViewSummaries();
      expect(awaitedResult5[0]?.worker?.activeCount).toBe(2);
      firstRelease.resolve();
      await waitFor(async () => {
        const awaitedResult6 = await monque.getQueueViewSummaries();

        return awaitedResult6[0]?.worker?.activeCount === 1;
      });
      const awaitedResult7 = await monque.getJob(job._id);
      const heartbeat = awaitedResult7?.lastHeartbeat;
      await waitFor(async () => {
        const awaitedResult8 = await monque.getJob(job._id);
        const current = awaitedResult8?.lastHeartbeat;

        return current instanceof Date && heartbeat instanceof Date && current > heartbeat;
      });
      const awaitedResult9 = await monque.getJob(job._id);
      expect(awaitedResult9?.status).toBe(JobStatus.PROCESSING);
    } finally {
      firstRelease.resolve();
      secondRelease.resolve();
      await monque.stop();
    }

    const awaitedResult10 = await monque.getJob(job._id);
    expect(awaitedResult10?.status).toBe(JobStatus.COMPLETED);
  });

  it("does not send heartbeats for a replacement claim with the same instance ID", async () => {
    const options = {
      collectionName: uniqueCollectionName("heartbeat-claim"),
      schedulerInstanceId: "reused-instance",
      workerConcurrency: 1,
      pollInterval: 20,
      safetyPollInterval: 20,
    };

    const original = new Monque(db, { ...options, leaseDuration: 5000 });
    const replacement = new Monque(db, options);
    instances.push(original, replacement);
    await original.initialize();
    const firstStarted: PromiseWithResolvers<void> = Promise.withResolvers();
    const secondStarted: PromiseWithResolvers<void> = Promise.withResolvers();
    const probeStarted: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    original.register("work", async () => {
      firstStarted.resolve();
      await release.promise;
    });
    replacement.register("work", async () => {
      secondStarted.resolve();
      await release.promise;
    });
    original.register("probe", async () => {
      probeStarted.resolve();
      await release.promise;
    });
    const job = await original.enqueue("work", {});
    original.start();

    try {
      await firstStarted.promise;
      await expireLease(db.collection(options.collectionName), job._id);
      await replacement.initialize();
      replacement.start();
      await secondStarted.promise;
      const awaitedResult11 = await replacement.getJob(job._id);
      const heartbeat = awaitedResult11?.lastHeartbeat;
      expect(heartbeat).toBeInstanceOf(Date);
      const probe = await original.enqueue("probe", {});
      await probeStarted.promise;
      const awaitedResult12 = await original.getJob(probe._id);
      const probeHeartbeat = awaitedResult12?.lastHeartbeat;
      await waitFor(async () => {
        const awaitedResult13 = await original.getJob(probe._id);
        const current = awaitedResult13?.lastHeartbeat;

        return (
          current instanceof Date && probeHeartbeat instanceof Date && current > probeHeartbeat
        );
      });
      const awaitedResult14 = await replacement.getJob(job._id);
      expect(awaitedResult14?.lastHeartbeat).toStrictEqual(heartbeat);
    } finally {
      release.resolve();
      await stopMonqueInstances(instances);
    }
  });
});
