import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { MonqueEventMap } from "@/events";
import { JobStatus, ShutdownTimeoutError } from "@/index";
import type { Job } from "@/index";
import { useSchedulers, waitForStatus } from "@test-utils/test-utils";
import { createManualClock } from "@tests/setup/clock.js";
import { anyMatcher } from "@tests/setup/matchers.js";

const SHUTDOWN_TIMEOUT = 60_000;

const untilAborted = async (signal: AbortSignal): Promise<void> => {
  await once(signal, "abort");
  signal.throwIfAborted();
};

describe("shutdown", () => {
  const suite = useSchedulers("shutdown");

  const createScheduler = async () => {
    const time = createManualClock(Date.now());

    const { monque, collection } = await suite.create({
      clock: time.clock,
      shutdownTimeout: SHUTDOWN_TIMEOUT,
      defaultWorkerConcurrency: 1,
    });

    /** Let the current shutdown reach its deadline, and return what it reports. */
    const passShutdownTimeout = async () => {
      const timedOut = Promise.withResolvers<MonqueEventMap["scheduler:error"]>();
      monque.once("scheduler:error", timedOut.resolve);

      while (time.pendingTimers() === 0) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The drain registers its timer after the change stream closed.
        await nextTurn();
      }

      time.advance(SHUTDOWN_TIMEOUT);

      return await timedOut.promise;
    };

    return { monque, collection, passShutdownTimeout };
  };

  it("keeps handlers and their slots when stop() times out, and aborts them when dispose() does", async () => {
    const { monque, collection, passShutdownTimeout } = await createScheduler();
    const started = Promise.withResolvers<{ job: Job; signal: AbortSignal }>();
    let runs = 0;
    monque.register("work", async (job, { signal }) => {
      runs += 1;
      started.resolve({ job, signal });
      await untilAborted(signal);
    });
    const startedOther = Promise.withResolvers<AbortSignal>();
    monque.register("other", async (_job, { signal }) => {
      startedOther.resolve(signal);
      await untilAborted(signal);
    });
    monque.register("barrier", () => {});
    await monque.enqueue("work", {});
    const other = await monque.enqueue("other", {});
    monque.start();
    const { job, signal } = await started.promise;
    const otherSignal = await startedOther.promise;

    const stopping = monque.stop();
    await expect(passShutdownTimeout()).resolves.toStrictEqual({
      error: anyMatcher(ShutdownTimeoutError),
    });
    await stopping;
    expect(signal.aborted).toBe(false);
    await expect(collection.findOne()).resolves.toMatchObject({
      status: JobStatus.PROCESSING,
      claimId: job.claimId,
    });

    const waiting = await monque.enqueue("work", {}, { priority: 1 });
    const barrier = await monque.enqueue("barrier", {});
    monque.start();
    await waitForStatus(monque, barrier._id, JobStatus.COMPLETED);
    // dispose() also waits for a shutdown that has already begun.
    const disposing = Promise.all([monque.stop(), monque.dispose()]);
    await nextTurn();
    const abortedEarly = signal.aborted;
    await passShutdownTimeout();
    await disposing;

    expect({
      runs,
      abortedEarly,
      aborted: [signal.aborted, otherSignal.aborted],
    }).toStrictEqual({ runs: 1, abortedEarly: false, aborted: [true, true] });
    await expect(collection.find().toArray()).resolves.toMatchObject([
      { _id: job._id, status: JobStatus.PENDING, failCount: 1 },
      { _id: other._id, status: JobStatus.PENDING, failCount: 1 },
      { _id: waiting._id, status: JobStatus.PENDING, failCount: 0 },
      { _id: barrier._id },
    ]);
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
});
