import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Collection } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { JobStatus } from "@/index";
import type { PersistedJob } from "@/index";
import { uniqueCollectionName, useSchedulers } from "@test-utils/test-utils";
import { createManualClock } from "@tests/setup/clock.js";
import { requireValue } from "@tests/setup/require-value.js";

const SHUTDOWN_TIMEOUT = 60_000;

const untilAborted = async (signal: AbortSignal): Promise<void> => {
  await once(signal, "abort");
  signal.throwIfAborted();
};

describe("abort signal", () => {
  const suite = useSchedulers("abort-signal");

  const createScheduler = async () => {
    const collectionName = uniqueCollectionName("abort");
    const time = createManualClock(Date.now());

    const { monque } = await suite.create({
      collectionName,
      clock: time.clock,
      shutdownTimeout: SHUTDOWN_TIMEOUT,
    });

    /** Let the current drain reach its deadline. */
    const passShutdownTimeout = async () => {
      const timedOut: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.once("scheduler:error", () => {
        timedOut.resolve();
      });

      while (time.pendingTimers() === 0) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The drain registers its timer after the change stream closed.
        await nextTurn();
      }

      time.advance(SHUTDOWN_TIMEOUT);
      await timedOut.promise;
    };

    return {
      monque,
      passShutdownTimeout,
      collection: suite.db.collection<PersistedJob>(collectionName),
    };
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

  it.each([
    { validation: "accepts", isValid: true },
    { validation: "rejects", isValid: false },
  ])(
    "uses no attempt if the validation $validation the payload after dispose()",
    async ({ isValid }) => {
      const { monque, collection, passShutdownTimeout } = await createScheduler();
      const validating: PromiseWithResolvers<void> = Promise.withResolvers();
      const validated: PromiseWithResolvers<void> = Promise.withResolvers();
      const handler = vi.fn<() => void>();
      monque.register("work", handler, {
        schema: z.object({}).refine(async () => {
          validating.resolve();
          await validated.promise;

          return isValid;
        }),
        maxAttempts: 1,
      });
      await monque.enqueue("work", {});
      monque.start();
      await validating.promise;

      const disposing = monque.dispose();
      await passShutdownTimeout();
      await nextTurn();
      validated.resolve();
      await disposing;

      expect(handler).not.toHaveBeenCalled();
      await expect(collection.findOne()).resolves.toMatchObject({
        status: JobStatus.PENDING,
        failCount: 0,
      });
    },
  );

  it("does not abort a handler that finished while its result is still being stored", async () => {
    const { monque, collection, passShutdownTimeout } = await createScheduler();
    const storing: PromiseWithResolvers<void> = Promise.withResolvers();
    const stored: PromiseWithResolvers<void> = Promise.withResolvers();
    let signal: AbortSignal | undefined;
    monque.register("work", (_job, context) => {
      ({ signal } = context);
      const write = vi.spyOn(Collection.prototype, "findOneAndUpdate");
      write.mockImplementationOnce(async function slowWrite(this: Collection, ...args) {
        write.mockRestore();
        storing.resolve();
        await stored.promise;

        return requireValue(await this.findOneAndUpdate(...args));
      });
    });
    await monque.enqueue("work", {});
    monque.start();
    await storing.promise;

    const disposing = monque.dispose();
    await passShutdownTimeout();
    await nextTurn();
    stored.resolve();
    await disposing;

    expect(signal?.aborted).toBe(false);
    await expect(collection.findOne()).resolves.toMatchObject({ status: JobStatus.COMPLETED });
  });

  it("waits for a running stop() before it aborts", async () => {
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

    const stopping = monque.stop();
    const disposing = monque.dispose();
    await nextTurn();
    release.resolve();
    await Promise.all([stopping, disposing]);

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
