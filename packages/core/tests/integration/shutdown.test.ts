import { setTimeout as pauseFor, setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { ShutdownTimeoutError } from "@/shared";
import { uniqueCollectionName, useSchedulers, waitFor } from "@test-utils/test-utils.js";
import { anyMatcher } from "@tests/setup/matchers.js";

describe("shutdown", () => {
  const suite = useSchedulers("shutdown");

  it("disposes a producer while leaving the application connection usable", async () => {
    const collectionName = uniqueCollectionName("jobs");
    const { monque } = await suite.create({ collectionName });
    const job = await monque.enqueue("email", { subject: "hello" });
    await monque.dispose();
    await expect(suite.db.command({ ping: 1 })).resolves.toMatchObject({ ok: 1 });
    const { monque: replacement } = await suite.create({ collectionName });
    await expect(replacement.getJob(job._id)).resolves.toMatchObject({
      name: "email",
      status: JobStatus.PENDING,
    });
    await replacement.dispose();
  });

  it("does not claim jobs after stop()", async () => {
    const { monque, collection } = await suite.create({ pollInterval: 50 });
    const handler = vi.fn<(job: Job) => void>();
    monque.register("work", handler);
    const first = await monque.enqueue("work", {});
    monque.start();
    await waitFor(() => handler.mock.calls.length === 1);
    expect(monque.isRunning()).toBe(true);
    await monque.stop();
    expect(monque.isRunning()).toBe(false);
    const second = await monque.enqueue("work", {});
    await pauseFor(200);

    expect(handler.mock.calls.map(([job]) => job._id)).toStrictEqual([first._id]);
    await expect(collection.findOne({ _id: second._id })).resolves.toStrictEqual(second);
  });

  it("waits for the last running job", async () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    const releaseSecond: PromiseWithResolvers<void> = Promise.withResolvers();

    try {
      const { monque, collection } = await suite.create({
        pollInterval: 50,
        shutdownTimeout: 5000,
      });

      const started = new Set<string>();
      monque.register("work", async () => {
        started.add("work");
        await release.promise;
      });
      monque.register("second-worker", async () => {
        started.add("second-worker");
        await releaseSecond.promise;
      });
      await monque.enqueue("work", {});
      await monque.enqueue("second-worker", {});
      monque.start();
      await waitFor(() => started.size === 2);
      const streamClosed: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.once("changestream:closed", streamClosed.resolve);
      let stopped = false;

      const stop = async () => {
        await monque.stop();
        stopped = true;
      };

      const stopping = stop();

      await streamClosed.promise;
      await setImmediate();
      expect(stopped).toBe(false);
      release.resolve();
      await waitFor(
        async () => (await collection.countDocuments({ status: JobStatus.COMPLETED })) === 1,
      );
      await setImmediate();
      expect(stopped).toBe(false);
      releaseSecond.resolve();
      await stopping;
      await expect(collection.countDocuments({ status: JobStatus.COMPLETED })).resolves.toBe(2);
    } finally {
      release.resolve();
      releaseSecond.resolve();
    }
  });

  it("reports the running jobs when the shutdown timeout expires", async () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers();

    try {
      const { monque } = await suite.create({ pollInterval: 50, shutdownTimeout: 150 });
      const started: PromiseWithResolvers<Job> = Promise.withResolvers();
      const errors: MonqueEventMap["scheduler:error"][] = [];
      monque.on("scheduler:error", (payload) => {
        errors.push(payload);
      });
      monque.register("work", async (job) => {
        started.resolve(job);
        await release.promise;
      });
      await monque.enqueue("work", {});
      monque.start();
      const job = await started.promise;
      const before = performance.now();
      await monque.stop();
      const elapsed = performance.now() - before;

      expect(errors).toStrictEqual([{ error: anyMatcher(ShutdownTimeoutError) }]);
      expect(errors[0]?.error).toMatchObject({ incompleteJobs: [job] });
      expect(elapsed).toBeGreaterThanOrEqual(145);
    } finally {
      release.resolve();
    }
  });

  it("rejects initialize and start after disposal", async () => {
    const { monque } = await suite.create();
    await monque.dispose();
    expect(() => {
      monque.start();
    }).toThrow(/disposed/u);
    await expect(monque.initialize()).rejects.toThrow(/disposed/u);
  });
});
