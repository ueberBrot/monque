import type { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { JobStatus, Monque } from "@/index";
import type { Job } from "@/index";
import { checkTrace } from "@test-utils/spock";
import {
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
  useSchedulers,
} from "@test-utils/test-utils";
import { requireValue } from "@tests/setup/require-value.js";

import { expireLease, recoverClaim } from "./helpers";

const readHeartbeat = async (monque: Monque, id: ObjectId) => {
  const job = await monque.getJob(id);

  return requireValue(job?.lastHeartbeat);
};

const waitForHeartbeat = async (monque: Monque, id: ObjectId) => {
  const previous = await readHeartbeat(monque, id);
  await waitFor(async () => (await readHeartbeat(monque, id)) > previous);
};

describe("claim ownership", () => {
  const suite = useSchedulers("claim-ownership");
  it.each([false, true])(
    "ignores a late result after the same instance ID reclaims a job (failure: %s)",
    async (fail) => {
      const options = {
        collectionName: uniqueCollectionName("claim"),
        schedulerInstanceId: "reused-instance",
        defaultWorkerConcurrency: 1,
        pollInterval: 20,
        safetyPollInterval: 20,
        shutdownTimeout: 1,
        maxAttempts: 1,
      };

      const original = new Monque(suite.db, options);
      const replacement = new Monque(suite.db, options);
      suite.track(original, replacement);
      await original.initialize();
      const firstStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const secondStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const firstRelease: PromiseWithResolvers<void> = Promise.withResolvers();
      const secondRelease: PromiseWithResolvers<void> = Promise.withResolvers();
      const results = vi.fn<() => void>();

      for (const scheduler of [original, replacement]) {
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
        await expireLease(suite.db.collection<Job>(options.collectionName), job._id);
        trace.step("expire", await observe());
        await replacement.initialize();
        trace.step("recover", await observe());
        replacement.start();
        await secondStarted.promise;
        trace.step("reclaim", await observe());
        firstRelease.resolve();
        await waitFor(async () => {
          const views = await original.getQueueViewSummaries();

          return views[0]?.worker?.activeCount === 0;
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
          const views = await original.getQueueViewSummaries();

          return views[0]?.worker?.activeCount === 0;
        });
        await replacement.stop();
      }
    },
  );

  it("retains both executions when the same scheduler reclaims a recovered job", async () => {
    const { monque, collection } = await suite.create({
      defaultWorkerConcurrency: 2,
      leaseDuration: 5000,
      pollInterval: 20,
      safetyPollInterval: 20,
    });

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
      await recoverClaim(collection, job._id);
      await secondStarted.promise;
      await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
        { worker: { activeCount: 2 } },
      ]);
      firstRelease.resolve();
      await waitFor(async () => {
        const views = await monque.getQueueViewSummaries();

        return views[0]?.worker?.activeCount === 1;
      });
      await waitForHeartbeat(monque, job._id);
      await expect(monque.getJob(job._id)).resolves.toMatchObject({ status: JobStatus.PROCESSING });
    } finally {
      firstRelease.resolve();
      secondRelease.resolve();
      await monque.stop();
    }

    await expect(monque.getJob(job._id)).resolves.toMatchObject({ status: JobStatus.COMPLETED });
  });

  it("does not send heartbeats for a replacement claim with the same instance ID", async () => {
    const options = {
      collectionName: uniqueCollectionName("heartbeat-claim"),
      schedulerInstanceId: "reused-instance",
      defaultWorkerConcurrency: 1,
      pollInterval: 20,
      safetyPollInterval: 20,
    };

    const original = new Monque(suite.db, { ...options, leaseDuration: 5000 });
    const replacement = new Monque(suite.db, options);
    suite.track(original, replacement);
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
      await recoverClaim(suite.db.collection<Job>(options.collectionName), job._id);
      await replacement.initialize();
      replacement.start();
      await secondStarted.promise;
      const claimed = await replacement.getJob(job._id);
      const probe = await original.enqueue("probe", {});
      await probeStarted.promise;
      await waitForHeartbeat(original, probe._id);
      expect(claimed?.lastHeartbeat).toBeInstanceOf(Date);
      await expect(replacement.getJob(job._id)).resolves.toStrictEqual(claimed);
    } finally {
      release.resolve();
      await stopMonqueInstances([original, replacement]);
    }
  });
});
