import { setTimeout } from "node:timers/promises";
import { Collection } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { ConnectionError, JobStatus, Monque } from "@/index";
import {
  cleanupTestDb,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils";

import { forEachSequential, recoverClaim, requireValue } from "./helpers";

const getCollectionMethods = () => {
  // oxlint-disable-next-line typescript/unbound-method -- Every caller applies them to a collection.
  const { findOneAndUpdate, updateMany } = Collection.prototype;

  return { findOneAndUpdate, updateMany };
};

const slowDown = (delay: number) => {
  const { findOneAndUpdate, updateMany } = getCollectionMethods();
  vi.spyOn(Collection.prototype, "findOneAndUpdate").mockImplementation(async function slowClaim(
    this: Collection,
    ...args
  ) {
    const job: unknown = await findOneAndUpdate.apply(this, args);
    await setTimeout(delay);

    return job;
  });

  return vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function slowRenewal(
    this: Collection,
    ...args
  ) {
    const result = await updateMany.apply(this, args);
    await setTimeout(delay);

    return result;
  });
};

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
      statsCacheTtlMs: 0,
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

  it("recovers its own claim when the response is lost", async () => {
    const collectionName = uniqueCollectionName("lost-response");
    const monque = new Monque(db, { collectionName, leaseDuration: 200, pollInterval: 20 });
    instances.push(monque);
    await monque.initialize();
    const worker = vi.fn<() => void>();
    monque.register("work", worker);
    const { _id } = await monque.enqueue("work", {});
    const claim = vi.spyOn(Collection.prototype, "findOneAndUpdate");
    claim.mockImplementationOnce(async function lostResponse(this: Collection, ...args) {
      claim.mockRestore();
      await this.findOneAndUpdate(...args);
      throw new Error("connection closed");
    });
    monque.start();
    await waitFor(async () => {
      const job = await monque.getJob(_id);

      return job?.status === JobStatus.COMPLETED;
    });
    expect(worker).toHaveBeenCalledOnce();
  });

  it("releases a late claim without a renewal after stop()", async () => {
    const collectionName = uniqueCollectionName("late-stop");
    const monque = new Monque(db, { collectionName, leaseDuration: 200, shutdownTimeout: 1 });
    instances.push(monque);
    await monque.initialize();
    const worker = vi.fn<() => void>();
    monque.register("work", worker);
    const { _id } = await monque.enqueue("work", {});
    const claim = vi.spyOn(Collection.prototype, "findOneAndUpdate");
    const claimed: PromiseWithResolvers<void> = Promise.withResolvers();
    const respond: PromiseWithResolvers<void> = Promise.withResolvers();
    claim.mockImplementationOnce(async function lateResponse(this: Collection, ...args) {
      claim.mockRestore();
      const job = requireValue(await this.findOneAndUpdate(...args));
      claimed.resolve();
      await respond.promise;

      return job;
    });
    monque.start();
    await claimed.promise;
    await setTimeout(120);
    await monque.stop();
    const update = vi.spyOn(Collection.prototype, "updateMany");
    respond.resolve();
    await waitFor(async () => {
      const job = await monque.getJob(_id);

      return job?.status === JobStatus.PENDING;
    });
    expect(update).not.toHaveBeenCalled();
    expect(worker).not.toHaveBeenCalled();
  });

  it("releases a late claim when its confirmation fails", async () => {
    const collectionName = uniqueCollectionName("failed-confirmation");
    const monque = new Monque(db, { collectionName, leaseDuration: 200 });
    instances.push(monque);
    await monque.initialize();
    const worker = vi.fn<() => void>();
    monque.register("work", worker);
    const errors: string[] = [];
    monque.on("job:error", ({ error }) => {
      errors.push(error.message);
    });
    const { _id } = await monque.enqueue("work", {});
    const { findOneAndUpdate } = getCollectionMethods();
    const answered: PromiseWithResolvers<void> = Promise.withResolvers();
    vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async () => {
      await setTimeout(20);

      throw new Error("offline");
    });
    vi.spyOn(Collection.prototype, "findOneAndUpdate").mockImplementationOnce(
      async function lateResponse(this: Collection, ...args) {
        const job: unknown = await findOneAndUpdate.apply(this, args);
        await setTimeout(120);
        answered.resolve();

        return job;
      },
    );
    monque.start();
    await answered.promise;
    await setTimeout(5);
    await monque.dispose();
    vi.restoreAllMocks();
    const job = await db.collection(collectionName).findOne({ _id });
    expect(job).toMatchObject({ status: JobStatus.PENDING });
    expect(worker).not.toHaveBeenCalled();
    expect(errors).toContain("offline");
  });

  it("does not recover its own running job when renewals fail", async () => {
    const collectionName = uniqueCollectionName("failed-renewals");
    const monque = new Monque(db, { collectionName, leaseDuration: 200 });
    instances.push(monque);
    await monque.initialize();
    const { updateMany } = getCollectionMethods();
    let recoveries = 0;
    let working = false;
    vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function failRenewals(
      this: Collection,
      ...args
    ) {
      if (working && !("$or" in args[0])) {
        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        };
      }

      if ("$or" in args[0]) {
        recoveries += 1;
      }

      return await updateMany.apply(this, args);
    });

    const worker = vi.fn<() => Promise<void>>(async () => {
      working = true;
      await setTimeout(600);
    });

    monque.register("work", worker);
    const { _id } = await monque.enqueue("work", {});
    monque.start();
    await waitFor(async () => {
      const job = await monque.getJob(_id);

      return job?.status === JobStatus.COMPLETED;
    });
    expect(recoveries).toBeGreaterThan(1);
    expect(worker).toHaveBeenCalledOnce();
  });

  describe("with a slow database", () => {
    it.each([200, 600])(
      "starts jobs when each response takes %i ms of a lease of 1000 ms",
      async (delay) => {
        const collectionName = uniqueCollectionName("slow-database");

        const monque = new Monque(db, {
          collectionName,
          leaseDuration: 1000,
          statsCacheTtlMs: 0,
        });

        instances.push(monque);
        await monque.initialize();
        slowDown(delay);
        const worker = vi.fn<() => void>();
        monque.register("work", worker);
        await monque.enqueue("work", {});
        monque.start();
        await waitFor(async () => {
          const { completed } = await monque.getQueueStats();

          return completed === 1;
        });
        expect(worker).toHaveBeenCalledOnce();
      },
    );

    it.each([
      { leaseDuration: 100, delay: 150 },
      { leaseDuration: 1000, delay: 950 },
    ])(
      "releases a claim when renewing its lease of $leaseDuration ms takes $delay ms",
      async ({ leaseDuration, delay }) => {
        const collectionName = uniqueCollectionName("unconfirmed");
        const monque = new Monque(db, { collectionName, leaseDuration, pollInterval: 60_000 });
        instances.push(monque);
        await monque.initialize();
        slowDown(delay);
        const failed = Promise.withResolvers<Error>();
        monque.on("job:error", ({ error }) => {
          failed.resolve(error);
        });
        const worker = vi.fn<() => void>();
        monque.register("work", worker);
        const { _id } = await monque.enqueue("work", {});
        monque.start();
        await expect(failed.promise).resolves.toBeInstanceOf(ConnectionError);
        // A release wakes the scheduler, which can claim the job again until it stops.
        await monque.stop();
        await waitFor(async () => {
          const job = await monque.getJob(_id);

          return job?.status === JobStatus.PENDING;
        });
        expect(worker).not.toHaveBeenCalled();
      },
    );

    it("starts a job when claims answer late and renewals arrive late", async () => {
      const options = {
        collectionName: uniqueCollectionName("late-both-ways"),
        leaseDuration: 3000,
        statsCacheTtlMs: 0,
      };

      const owner = new Monque(db, options);
      const survivor = new Monque(db, options);
      instances.push(owner, survivor);
      await owner.initialize();
      await survivor.initialize();
      const { findOneAndUpdate, updateMany } = getCollectionMethods();
      vi.spyOn(Collection.prototype, "findOneAndUpdate").mockImplementation(
        async function lateReply(this: Collection, ...args) {
          const job: unknown = await findOneAndUpdate.apply(this, args);
          await setTimeout(1860);

          return job;
        },
      );
      vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function lateArrival(
        this: Collection,
        ...args
      ) {
        if (!("$or" in args[0])) {
          await setTimeout(1860);
        }

        return await updateMany.apply(this, args);
      });
      const claimIds: string[] = [];
      owner.register("work", ({ claimId }) => {
        claimIds.push(requireValue(claimId));
      });
      await owner.enqueue("work", {});
      const recovered = vi.fn<() => void>();
      survivor.on("stale:recovered", recovered);
      survivor.start();
      owner.start();
      await waitFor(
        async () => {
          const { completed } = await owner.getQueueStats();

          return completed === 1;
        },
        { timeout: 20_000 },
      );
      expect(claimIds).toHaveLength(1);
      expect(recovered).not.toHaveBeenCalled();
    });

    it("keeps renewing a late claim while it waits for the confirmation", async () => {
      const collectionName = uniqueCollectionName("held");
      const monque = new Monque(db, { collectionName, leaseDuration: 2000 });
      instances.push(monque);
      await monque.initialize();
      const { findOneAndUpdate, updateMany } = getCollectionMethods();
      const claim = vi.spyOn(Collection.prototype, "findOneAndUpdate");
      claim.mockImplementationOnce(async function slowClaim(this: Collection, ...args) {
        claim.mockRestore();
        const job: unknown = await findOneAndUpdate.apply(this, args);
        await setTimeout(1100);

        return job;
      });
      const heartbeat: PromiseWithResolvers<void> = Promise.withResolvers();
      let renewals = 0;
      vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function confirm(
        this: Collection,
        ...args
      ) {
        const result = await updateMany.apply(this, args);

        if (!("$or" in args[0])) {
          renewals += 1;

          if (renewals === 1) {
            await heartbeat.promise;
          } else {
            heartbeat.resolve();
          }
        }

        return result;
      });
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.register("work", () => {
        started.resolve();
      });
      await monque.enqueue("work", {});
      monque.start();
      await expect(started.promise).resolves.toBeUndefined();
    });
  });

  it("does not shorten a lease when an earlier renewal finishes last", async () => {
    const collectionName = uniqueCollectionName("late-renewal");
    const monque = new Monque(db, { collectionName, leaseDuration: 1000 });
    instances.push(monque);
    await monque.initialize();
    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    monque.register("work", async () => {
      started.resolve();
      await release.promise;
    });
    const { _id } = await monque.enqueue("work", {});
    monque.start();
    await started.promise;
    const later = new Date(Date.now() + 60_000);
    const update = vi.spyOn(Collection.prototype, "updateMany");
    await db
      .collection(collectionName)
      .updateOne(
        { _id },
        { $set: { leaseExpiresAt: later, lastHeartbeat: later, updatedAt: later } },
      );
    await waitFor(async () => await Promise.resolve(update.mock.calls.length > 2));
    await expect(monque.getJob(_id)).resolves.toMatchObject({
      leaseExpiresAt: later,
      lastHeartbeat: later,
      updatedAt: later,
    });
    release.resolve();
  });

  it("renews a new claim while an earlier heartbeat waits for its response", async () => {
    const options = {
      collectionName: uniqueCollectionName("slow-heartbeat"),
      leaseDuration: 1000,
      pollInterval: 25,
      safetyPollInterval: 25,
      statsCacheTtlMs: 0,
    };

    const owner = new Monque(db, options);
    const peer = new Monque(db, options);
    instances.push(owner, peer);
    await owner.initialize();
    await peer.initialize();
    const executions: string[] = [];

    const work = async (name: string): Promise<void> => {
      executions.push(name);
      await setTimeout(1500);
    };

    const running: PromiseWithResolvers<void> = Promise.withResolvers();
    owner.register("earlier", async () => {
      running.resolve();
      await work("earlier");
    });
    await owner.enqueue("earlier", {});
    owner.start();
    await running.promise;
    const { updateMany } = getCollectionMethods();
    const waiting: PromiseWithResolvers<void> = Promise.withResolvers();
    const respond: PromiseWithResolvers<void> = Promise.withResolvers();
    const update = vi.spyOn(Collection.prototype, "updateMany");
    update.mockImplementation(async function slowHeartbeat(this: Collection, ...args) {
      const result = await updateMany.apply(this, args);

      if (!("$or" in args[0])) {
        update.mockRestore();
        waiting.resolve();
        await respond.promise;
      }

      return result;
    });
    await waiting.promise;

    const started: PromiseWithResolvers<void> = Promise.withResolvers();

    for (const scheduler of [owner, peer]) {
      scheduler.register("later", async () => {
        started.resolve();
        await work("later");
      });
    }

    await owner.enqueue("later", {});
    await started.promise;
    peer.start();
    await waitFor(async () => {
      const { completed } = await owner.getQueueStats();

      return completed === 2;
    });
    respond.resolve();
    expect(executions).toStrictEqual(["earlier", "later"]);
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
