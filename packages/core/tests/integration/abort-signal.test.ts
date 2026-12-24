import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import { JobStatus, Monque } from "@/index";
import type { PersistedJob } from "@/index";
import {
  cleanupTestDb,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
} from "@test-utils/test-utils";
import { createManualClock } from "@tests/setup/clock.js";

const SHUTDOWN_TIMEOUT = 60_000;

const untilAborted = async (signal: AbortSignal): Promise<void> => {
  await once(signal, "abort");
  signal.throwIfAborted();
};

describe("abort signal", () => {
  let db: Db;
  const instances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("abort-signal");
  });
  afterEach(async () => {
    await stopMonqueInstances(instances);
  });
  afterAll(async () => {
    await cleanupTestDb(db);
  });

  const createScheduler = async () => {
    const collectionName = uniqueCollectionName("abort");
    const time = createManualClock(Date.now());

    const monque = new Monque(db, {
      collectionName,
      clock: time.clock,
      shutdownTimeout: SHUTDOWN_TIMEOUT,
    });

    instances.push(monque);
    await monque.initialize();

    /** Let the current drain reach its deadline. */
    const passShutdownTimeout = async () => {
      const timedOut: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.once("job:error", () => {
        timedOut.resolve();
      });

      while (time.pendingTimers() === 0) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The drain registers its timer after the change stream closed.
        await nextTurn();
      }

      time.advance(SHUTDOWN_TIMEOUT);
      await timedOut.promise;
    };

    return { monque, passShutdownTimeout, collection: db.collection<PersistedJob>(collectionName) };
  };

  it("aborts every running handler when dispose() reaches the shutdown timeout", async () => {
    const { monque, collection, passShutdownTimeout } = await createScheduler();
    const started = [Promise.withResolvers<AbortSignal>(), Promise.withResolvers<AbortSignal>()];
    monque.register<number>("work", async (job, { signal }) => {
      started[job.data]?.resolve(signal);
      await untilAborted(signal);
    });
    await monque.enqueue("work", 0);
    await monque.enqueue("work", 1);
    monque.start();
    const signals = await Promise.all(started.map(async ({ promise }) => await promise));

    const disposing = monque.dispose();
    expect(signals.map(({ aborted }) => aborted)).toStrictEqual([false, false]);
    await passShutdownTimeout();
    await disposing;

    expect(signals.map(({ aborted }) => aborted)).toStrictEqual([true, true]);
    await expect(collection.find().toArray()).resolves.toMatchObject([
      { status: JobStatus.PENDING, failCount: 1 },
      { status: JobStatus.PENDING, failCount: 1 },
    ]);
  });

  it("does not abort a handler that finishes before the shutdown timeout", async () => {
    const { monque, collection } = await createScheduler();
    const started = Promise.withResolvers<AbortSignal>();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    monque.register("work", async (_job, { signal }) => {
      started.resolve(signal);
      await release.promise;
    });
    await monque.enqueue("work", {});
    monque.start();
    const signal = await started.promise;

    const disposing = monque.dispose();
    release.resolve();
    await disposing;

    expect(signal.aborted).toBe(false);
    await expect(collection.findOne()).resolves.toMatchObject({ status: JobStatus.COMPLETED });
  });

  it("keeps handlers running when stop() times out, until dispose()", async () => {
    const { monque, collection, passShutdownTimeout } = await createScheduler();
    const started = Promise.withResolvers<AbortSignal>();
    monque.register("work", async (_job, { signal }) => {
      started.resolve(signal);
      await untilAborted(signal);
    });
    await monque.enqueue("work", {});
    monque.start();
    const signal = await started.promise;

    const stopping = monque.stop();
    await passShutdownTimeout();
    await stopping;
    expect(signal.aborted).toBe(false);

    await monque.dispose();
    expect(signal.aborted).toBe(true);
    await expect(collection.findOne()).resolves.toMatchObject({
      status: JobStatus.PENDING,
      failCount: 1,
    });
  });
});
