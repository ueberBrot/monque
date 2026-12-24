import { setTimeout } from "node:timers/promises";
import { Collection } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus, Monque } from "@/index";
import {
  cleanupTestDb,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils";

import { forEachSequential, recoverClaim, requireValue } from "./helpers";

describe("renewable leases", () => {
  let db: Db;
  const instances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("renewable-leases");
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await stopMonqueInstances(instances);
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it("recovers abandoned work without restarting a surviving scheduler", async () => {
    const options = {
      collectionName: uniqueCollectionName("continuous-recovery"),
      leaseDuration: 1000,
      shutdownTimeout: 1,
      pollInterval: 20,
      safetyPollInterval: 20,
    };

    const owner = new Monque(db, options);
    const survivor = new Monque(db, options);
    instances.push(owner, survivor);
    await owner.initialize();
    await survivor.initialize();
    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    owner.register("work", async () => {
      started.resolve();
      await release.promise;
    });
    survivor.start();
    const job = await owner.enqueue("work", {});
    owner.start();

    try {
      await started.promise;
      await owner.stop();
      survivor.register("work", () => {});
      await waitFor(async () => {
        const awaitedResult1 = await survivor.getJob(job._id);

        return awaitedResult1?.status === JobStatus.COMPLETED;
      });
      await expect(survivor.getJob(job._id)).resolves.toMatchObject({
        status: JobStatus.COMPLETED,
      });
    } finally {
      release.resolve();
      await survivor.stop();
      await waitFor(async () => {
        const awaitedResult2 = await owner.getQueueViewSummaries();

        return awaitedResult2[0]?.worker?.activeCount === 0;
      });
    }
  });

  it("runs each job once when handlers block the event loop longer than the lease", async () => {
    const monque = new Monque(db, {
      collectionName: uniqueCollectionName("blocked"),
      leaseDuration: 200,
      workerConcurrency: 5,
    });

    instances.push(monque);
    await monque.initialize();
    const runs: number[] = [];
    monque.register<number>("work", (job) => {
      runs.push(job.data);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    });
    const orders = [0, 1, 2, 3, 4];
    await monque.enqueueMany(orders.map((data) => ({ name: "work", data })));
    monque.start();
    await waitFor(async () => {
      const { completed } = await monque.getQueueStats();

      return completed === orders.length;
    });
    expect(runs.toSorted((left, right) => left - right)).toStrictEqual(orders);
  });

  it("does not start a job that was recovered before the claim response arrived", async () => {
    const collectionName = uniqueCollectionName("late-response");
    const monque = new Monque(db, { collectionName, leaseDuration: 200, pollInterval: 20 });
    instances.push(monque);
    await monque.initialize();
    const claimIds: string[] = [];
    monque.register("work", ({ claimId }) => {
      claimIds.push(requireValue(claimId));
    });
    const { _id } = await monque.enqueue("work", {});
    const claim = vi.spyOn(Collection.prototype, "findOneAndUpdate");
    const { promise: recovered, resolve } = Promise.withResolvers<string>();
    claim.mockImplementationOnce(async function delayedClaim(this: Collection, ...args) {
      claim.mockRestore();
      const job = requireValue(await this.findOneAndUpdate(...args));
      await recoverClaim(this, _id);
      await setTimeout(150);
      resolve(String(job["claimId"]));

      return job;
    });
    monque.start();
    await waitFor(async () => {
      const job = await monque.getJob(_id);

      return job?.status === JobStatus.COMPLETED;
    });
    expect(claimIds).toHaveLength(1);
    await expect(recovered).resolves.not.toBe(claimIds[0]);
  });

  it("starts jobs when every response takes longer than a heartbeat", async () => {
    const collectionName = uniqueCollectionName("slow-database");
    const monque = new Monque(db, { collectionName, leaseDuration: 1000 });
    instances.push(monque);
    await monque.initialize();
    // oxlint-disable-next-line typescript/unbound-method -- Called with its collection through call.
    const claim = Collection.prototype.findOneAndUpdate;
    // oxlint-disable-next-line typescript/unbound-method -- Called with its collection through call.
    const renew = Collection.prototype.updateMany;
    vi.spyOn(Collection.prototype, "findOneAndUpdate").mockImplementation(async function slowClaim(
      this: Collection,
      ...args
    ) {
      await setTimeout(200);
      const job: unknown = await claim.apply(this, args);

      return job;
    });
    vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function slowRenewal(
      this: Collection,
      ...args
    ) {
      await setTimeout(200);

      return await renew.apply(this, args);
    });
    const worker = vi.fn<() => void>();
    monque.register("work", worker);
    await monque.enqueue("work", {});
    monque.start();
    await waitFor(async () => {
      const { completed } = await monque.getQueueStats();

      return completed === 1;
    });
    expect(worker).toHaveBeenCalledOnce();
  });

  it("runs a job that outlives its lease only once", async () => {
    const options = { collectionName: uniqueCollectionName("long-job"), leaseDuration: 5000 };
    const executions: Date[] = [];
    const schedulers = [new Monque(db, options), new Monque(db, options)];
    instances.push(...schedulers);
    await Promise.all(
      schedulers.map(async (scheduler) => {
        await scheduler.initialize();
        scheduler.register("work", async () => {
          executions.push(new Date());
          await setTimeout(6000);
        });
        scheduler.start();
      }),
    );
    const [scheduler] = schedulers;
    const job = await requireValue(scheduler).enqueue("work", {});
    await waitFor(
      async () => {
        const current = await scheduler?.getJob(job._id);

        return current?.status === JobStatus.COMPLETED;
      },
      { timeout: 20_000 },
    );
    expect(executions).toHaveLength(1);
  });

  it.each([false, true])(
    "keeps a healthy job claimed when another scheduler initializes (draining: %s)",
    async (draining) => {
      const collectionName = uniqueCollectionName("leases");

      const worker = new Monque(db, { collectionName, leaseDuration: 5000 });
      const observer = new Monque(db, { collectionName });
      instances.push(worker, observer);
      await worker.initialize();
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      worker.register("work", async () => {
        started.resolve();
        await release.promise;
      });
      const job = await worker.enqueue("work", {});
      worker.start();
      let stopping: Promise<void> | undefined;

      try {
        await started.promise;
        const claimed = await worker.getJob(job._id);

        if (draining) {
          stopping = worker.stop();
        }

        let previousDeadline = claimed?.leaseExpiresAt;

        const wasRenewed = async () => {
          const awaitedResult7 = await worker.getJob(job._id);
          const deadline = awaitedResult7?.leaseExpiresAt;

          if (!deadline || !previousDeadline || deadline <= previousDeadline) {
            return false;
          }

          previousDeadline = deadline;

          return true;
        };

        // Two renewals rule out a single heartbeat already in flight when draining starts.
        await forEachSequential(
          Array.from({ length: Math.ceil(2 / 1) }, (_, index) => index * 1),
          async (_renewal) => {
            await waitFor(wasRenewed);
          },
        );
        await observer.initialize();
        await expect(observer.getJob(job._id)).resolves.toMatchObject({
          status: JobStatus.PROCESSING,
          claimId: claimed?.claimId,
        });
      } finally {
        release.resolve();
        await worker.stop();
        await stopping;
      }
    },
  );
});
