import { once } from "node:events";
import { setTimeout } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { Collection } from "mongodb";
import type { Document, Filter } from "mongodb";
import { afterEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { z } from "zod";

import { ConnectionError, JobStatus, Monque } from "@/index";
import {
  uniqueCollectionName,
  waitFor,
  waitForStatus,
  useSchedulers,
} from "@test-utils/test-utils";
import { requireValue } from "@tests/setup/require-value.js";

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
  const suite = useSchedulers("renewable-leases");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("recovers abandoned work without restarting a surviving scheduler", async () => {
    const options = {
      collectionName: uniqueCollectionName("continuous-recovery"),
      leaseDuration: 1000,
      shutdownTimeout: 1,
      pollInterval: 20,
      safetyPollInterval: 20,
    };

    const owner = new Monque(suite.db, options);
    const survivor = new Monque(suite.db, options);
    suite.track(owner, survivor);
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
      await waitForStatus(survivor, job._id, JobStatus.COMPLETED);
      await expect(survivor.getJob(job._id)).resolves.toMatchObject({
        status: JobStatus.COMPLETED,
      });
    } finally {
      release.resolve();
      await survivor.stop();
      await waitFor(async () => {
        const views = await owner.getQueueViewSummaries();

        return views[0]?.worker?.activeCount === 0;
      });
    }
  });

  /** Jobs that run in the order of their payloads. After the first two, a claim takes many. */
  const createBatch = async () => {
    const created = await suite.create({ leaseDuration: 1000, defaultWorkerConcurrency: 20 });
    const payloads = Array.from({ length: 20 }, (_, index) => index + 1);
    await created.monque.enqueueMany(
      payloads.map((data) => ({ data, name: "work", priority: -data })),
    );

    return { ...created, payloads };
  };

  it.each([false, true])(
    "runs each job once if another process recovers one while a handler blocks the event loop (schema: %s)",
    async (hasSchema) => {
      const { monque, collection, payloads } = await createBatch();
      const state = new Int32Array(new SharedArrayBuffer(4));
      const runs: number[] = [];
      monque.register<number>(
        "work",
        ({ data }) => {
          runs.push(data);

          if (Atomics.load(state, 0) === 0) {
            Atomics.store(state, 0, data);
            Atomics.wait(state, 0, data, 10_000);
          }
        },
        hasSchema ? { schema: z.number() } : {},
      );

      const thread = new Worker(new URL("../setup/recovery-thread.ts", import.meta.url), {
        workerData: {
          state,
          uri: inject("coreMongoUri"),
          db: collection.dbName,
          collection: collection.collectionName,
        },
      });

      await once(thread, "online");
      monque.start();
      await waitFor(
        async () =>
          (await collection.countDocuments({ status: JobStatus.COMPLETED })) === payloads.length,
        { timeout: 20_000 },
      );
      await thread.terminate();
      expect(Atomics.load(state, 0)).toBe(-1);
      expect(runs.toSorted((first, second) => first - second)).toStrictEqual(payloads);
    },
  );

  it("recovers jobs that it could not give back while another job of the claim runs", async () => {
    const { monque, collection } = await createBatch();
    const finish: PromiseWithResolvers<void> = Promise.withResolvers();
    const { updateMany } = getCollectionMethods();
    let kept: Filter<Document> | undefined;
    let failures = 0;
    vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function failRelease(
      this: Collection,
      ...args
    ) {
      // The scheduler repeats a failed release once.
      if (failures < 2 && !Array.isArray(args[1]) && !("$or" in args[0])) {
        failures += 1;
        [kept] = args;

        throw new Error("offline");
      }

      return await updateMany.apply(this, args);
    });
    monque.register("work", async () => {
      monque.pause();
      await setTimeout(100);

      if (kept) {
        await finish.promise;
      } else {
        monque.resume();
      }
    });
    monque.start();

    try {
      await waitFor(() => kept !== undefined);
      await expect(collection.countDocuments(kept)).resolves.toBeGreaterThan(0);
      await waitFor(async () => (await collection.countDocuments(kept)) === 0);
      // The jobs start again later if their claim answers too late.
      await waitFor(
        async () => (await collection.countDocuments({ status: JobStatus.PROCESSING })) === 1,
      );
    } finally {
      finish.resolve();
    }
  });

  it("recovers its own claim when the response is lost", async () => {
    const { monque } = await suite.create({ leaseDuration: 200, pollInterval: 20 });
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
    await waitForStatus(monque, _id, JobStatus.COMPLETED);
    expect(worker).toHaveBeenCalledOnce();
  });

  it("releases a late claim without a renewal after stop()", async () => {
    const { monque } = await suite.create({ leaseDuration: 200, shutdownTimeout: 1 });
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
    await waitForStatus(monque, _id, JobStatus.PENDING);
    expect(update).toHaveBeenCalledOnce();
    expect(worker).not.toHaveBeenCalled();
  });

  it("releases a late claim when its confirmation fails", async () => {
    const { monque, collection } = await suite.create({ leaseDuration: 200 });
    const worker = vi.fn<() => void>();
    monque.register("work", worker);
    const errors: string[] = [];
    monque.on("scheduler:error", ({ error }) => {
      errors.push(error.message);
    });
    const { _id } = await monque.enqueue("work", {});
    const { findOneAndUpdate, updateMany } = getCollectionMethods();
    const answered: PromiseWithResolvers<void> = Promise.withResolvers();
    vi.spyOn(Collection.prototype, "updateMany").mockImplementation(async function failRenewals(
      this: Collection,
      ...args
    ) {
      if (Array.isArray(args[1])) {
        await setTimeout(20);

        throw new Error("offline");
      }

      return await updateMany.apply(this, args);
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
    const job = await collection.findOne({ _id });
    expect(job).toMatchObject({ status: JobStatus.PENDING });
    expect(worker).not.toHaveBeenCalled();
    expect(errors).toContain("offline");
  });

  it("does not recover its own running job when renewals fail", async () => {
    const { monque } = await suite.create({ leaseDuration: 200 });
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
    await waitForStatus(monque, _id, JobStatus.COMPLETED);
    expect(recoveries).toBeGreaterThan(1);
    expect(worker).toHaveBeenCalledOnce();
  });

  describe("with a slow database", () => {
    it.each([200, 600])(
      "starts jobs when each response takes %i ms of a lease of 1000 ms",
      async (delay) => {
        const { monque } = await suite.create({ leaseDuration: 1000, statsCacheTtl: 0 });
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
        const { monque } = await suite.create({ leaseDuration, pollInterval: 60_000 });
        slowDown(delay);
        const failed = Promise.withResolvers<Error>();
        monque.on("scheduler:error", ({ error }) => {
          failed.resolve(error);
        });
        const worker = vi.fn<() => void>();
        monque.register("work", worker);
        const { _id } = await monque.enqueue("work", {});
        monque.start();
        await expect(failed.promise).resolves.toStrictEqual(
          new ConnectionError(
            'Did not start the claimed "work" jobs: the database answered too slowly to keep their lease, or a handler blocked the event loop',
          ),
        );
        // A release wakes the scheduler, which can claim the job again until it stops.
        await monque.stop();
        await waitForStatus(monque, _id, JobStatus.PENDING);
        expect(worker).not.toHaveBeenCalled();
      },
    );

    it("starts a job when claims answer late and renewals arrive late", async () => {
      const options = {
        collectionName: uniqueCollectionName("late-both-ways"),
        leaseDuration: 3000,
        statsCacheTtl: 0,
      };

      const owner = new Monque(suite.db, options);
      const survivor = new Monque(suite.db, options);
      suite.track(owner, survivor);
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
      const { monque } = await suite.create({ leaseDuration: 2000 });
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
    const { monque, collection } = await suite.create({ leaseDuration: 1000 });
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
    await collection.updateOne(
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
      statsCacheTtl: 0,
    };

    const owner = new Monque(suite.db, options);
    const peer = new Monque(suite.db, options);
    suite.track(owner, peer);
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
    const schedulers = [new Monque(suite.db, options), new Monque(suite.db, options)];
    suite.track(...schedulers);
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

      const worker = new Monque(suite.db, { collectionName, leaseDuration: 5000 });
      const observer = new Monque(suite.db, { collectionName });
      suite.track(worker, observer);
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
          const current = await worker.getJob(job._id);
          const deadline = current?.leaseExpiresAt;

          if (!deadline || !previousDeadline || deadline <= previousDeadline) {
            return false;
          }

          previousDeadline = deadline;

          return true;
        };

        // Two renewals rule out a single heartbeat already in flight when draining starts.
        await waitFor(wasRenewed);
        await waitFor(wasRenewed);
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
