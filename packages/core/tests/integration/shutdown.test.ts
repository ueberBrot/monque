import { setTimeout as pauseFor, setImmediate } from "node:timers/promises";
/**
 * Tests for graceful shutdown behavior in the Monque scheduler.
 *
 * These tests verify:
 * - stop() method stops the polling loop
 * - No new jobs are picked up after stop() is called
 * - In-progress jobs complete before stop() resolves
 * - Shutdown timeout behavior with ShutdownTimeoutError emission
 *
 * @see {@link ../../src/scheduler/monque.ts}
 */
import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { Monque } from "@/scheduler";
import { ShutdownTimeoutError } from "@/shared";
import { TEST_CONSTANTS } from "@test-utils/constants.js";
import { checkTrace } from "@test-utils/spock";
import {
  cleanupTestDb,
  clearCollection,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils.js";

import { forEachSequential } from "./helpers";

const completeAfter100Milliseconds = async () => {
  await pauseFor(100);
};

describe("stop() - Graceful Shutdown", () => {
  let db: Db;
  let collectionName: string;
  let monque: Monque;
  const monqueInstances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("shutdown");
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

  it("disposes a producer while leaving the application connection usable", async () => {
    collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
    monque = new Monque(db, { collectionName });
    monqueInstances.push(monque);
    await monque.initialize();
    const job = await monque.enqueue("email", { subject: "hello" });
    await monque.dispose();
    await expect(db.command({ ping: 1 })).resolves.toMatchObject({ ok: 1 });
    const replacement = new Monque(db, { collectionName });
    monqueInstances.push(replacement);
    await replacement.initialize();
    await expect(replacement.getJob(job._id)).resolves.toMatchObject({
      name: "email",
      status: JobStatus.PENDING,
    });
    await replacement.dispose();
  });

  describe("polling behavior", () => {
    it("should stop polling after stop() is called", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, { collectionName, pollInterval: 50 });
      monqueInstances.push(monque);
      await monque.initialize();
      const handler = vi.fn<() => void>();
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      monque.start();
      // Let it poll a few times
      await pauseFor(150);
      // Stop the scheduler
      await monque.stop();
      // Enqueue a job after stopping
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { shouldNotProcess: true });
      // Wait a bit to ensure no polling happens
      await pauseFor(200);
      // Handler should not have been called since no jobs were pending before stop
      // and no polling happens after stop
      expect(handler).not.toHaveBeenCalled();
    });

    it("should not pick up new jobs after stop() is called", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, { collectionName, pollInterval: 50 });
      monqueInstances.push(monque);
      await monque.initialize();
      const processedJobs: Job[] = [];

      const handlerImplementation = (job: Job) => {
        processedJobs.push(job);
      };

      const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      // Enqueue first job
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { order: 1 });
      monque.start();
      // Wait for first job to be processed
      await waitFor(() => processedJobs.length === 1);
      // Stop the scheduler
      await monque.stop();
      // Enqueue more jobs after stopping
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { order: 2 });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { order: 3 });
      // Wait a bit to ensure no processing happens
      await pauseFor(200);
      // Only the first job should have been processed
      expect({
        processedJobs: processedJobs.length,
        processedJobs0Data: processedJobs[0]?.data,
      }).toStrictEqual({
        processedJobs: 1,
        processedJobs0Data: { order: 1 },
      });
    });

    it("should return immediately if already stopped", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, { collectionName, pollInterval: 100 });
      monqueInstances.push(monque);
      await monque.initialize();
      // stop() on a non-started scheduler should return immediately
      const startTime = Date.now();
      await monque.stop();
      const elapsed = Date.now() - startTime;
      expect(elapsed).toBeLessThan(50);
    });

    it("should allow calling stop() multiple times safely", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, { collectionName, pollInterval: 100 });
      monqueInstances.push(monque);
      await monque.initialize();
      monque.start();
      // Multiple concurrent stop() calls should be safe
      const results = await Promise.all([monque.stop(), monque.stop(), monque.stop()]);
      // All should resolve without error
      expect(results).toHaveLength(3);
    });
  });
  describe("in-progress job waiting", () => {
    it("should wait for in-progress jobs to complete before resolving", async () => {
      const release: PromiseWithResolvers<void> = Promise.withResolvers();

      try {
        collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
        monque = new Monque(db, {
          collectionName,
          pollInterval: 50,
          shutdownTimeout: 5000,
        });
        monqueInstances.push(monque);
        await monque.initialize();
        let jobCompleted = false;
        const jobStarted = vi.fn<() => void>();

        const handlerImplementation = async () => {
          jobStarted();
          // Hold work until the test releases it
          await release.promise;
          jobCompleted = true;
        };

        const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
        monque.register(TEST_CONSTANTS.JOB_NAME, handler);
        await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { data: "test" });
        monque.start();
        // Wait for job to start processing
        await waitFor(() => jobStarted.mock.calls.length > 0);
        // Job has started but not yet completed
        expect(jobCompleted).toBe(false);
        // Call stop() - should wait for job to complete
        const streamClosed: PromiseWithResolvers<void> = Promise.withResolvers();
        monque.once("changestream:closed", streamClosed.resolve);
        let stopped = false;

        // oxlint-disable-next-line promise/always-return -- Observe Promise<void> completion in this reaction; the chain is awaited below.
        const stopping = monque.stop().then(() => {
          stopped = true;
        });

        await streamClosed.promise;
        await setImmediate();
        expect(stopped).toBe(false);
        release.resolve();
        await stopping;
        // After stop() resolves, job should have completed
        expect(jobCompleted).toBe(true);
      } finally {
        release.resolve();
      }
    });

    it("should wait for multiple in-progress jobs to complete", async () => {
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      const releaseSecond: PromiseWithResolvers<void> = Promise.withResolvers();

      try {
        collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
        monque = new Monque(db, {
          collectionName,
          pollInterval: 50,
          shutdownTimeout: 5000,
          workerConcurrency: 3,
        });
        monqueInstances.push(monque);
        await monque.initialize();
        const completedJobs: number[] = [];
        const startedJobs = new Set<number>();

        const handlerImplementation = async (
          job: Job<{
            order: number;
          }>,
        ) => {
          startedJobs.add(job.data.order);
          // Keep all jobs active until stop is requested
          await (job.data.order === 3 ? releaseSecond.promise : release.promise);
          completedJobs.push(job.data.order);
        };

        const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
        monque.register(TEST_CONSTANTS.JOB_NAME, handler);
        monque.register("second-worker", handler);
        // Enqueue multiple jobs
        await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { order: 1 });
        await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { order: 2 });
        await monque.enqueue("second-worker", { order: 3 });
        monque.start();
        // Wait for all jobs to start
        await waitFor(() => startedJobs.size === 3);
        // Not all jobs completed yet
        expect(completedJobs.length).toBeLessThan(3);
        // Call stop() - should wait for all jobs
        const streamClosed: PromiseWithResolvers<void> = Promise.withResolvers();
        monque.once("changestream:closed", streamClosed.resolve);
        let stopped = false;

        // oxlint-disable-next-line promise/always-return -- Observe Promise<void> completion in this reaction; the chain is awaited below.
        const stopping = monque.stop().then(() => {
          stopped = true;
        });

        await streamClosed.promise;
        await setImmediate();
        expect(stopped).toBe(false);
        release.resolve();
        await waitFor(async () => {
          const completed = await db
            .collection(collectionName)
            .countDocuments({ status: JobStatus.COMPLETED });

          return completed === 2;
        });
        await setImmediate();
        expect(stopped).toBe(false);
        releaseSecond.resolve();
        await stopping;
        // All jobs should have completed
        expect(completedJobs.toSorted((left, right) => left - right)).toStrictEqual([1, 2, 3]);
      } finally {
        release.resolve();
        releaseSecond.resolve();
      }
    });

    it("should resolve immediately if no jobs are in progress", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, {
        collectionName,
        pollInterval: 100,
        shutdownTimeout: 5000,
      });
      monqueInstances.push(monque);
      await monque.initialize();
      const handler = vi.fn<() => void>();
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      monque.start();
      // Wait a bit for polling to start (but no jobs to process)
      await pauseFor(150);
      // stop() should resolve quickly since no jobs are processing
      const startTime = Date.now();
      await monque.stop();
      const elapsed = Date.now() - startTime;
      // Should be very fast since no jobs to wait for
      expect(elapsed).toBeLessThan(200);
    });
  });
  describe("shutdown timeout behavior", () => {
    it("should emit job:error with ShutdownTimeoutError when timeout expires", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, {
        collectionName,
        pollInterval: 50,
        // Short timeout
        shutdownTimeout: 200,
      });
      monqueInstances.push(monque);
      await monque.initialize();
      const jobStarted = vi.fn<() => void>();

      // Job that takes longer than shutdown timeout
      const handlerImplementation = async () => {
        jobStarted();
        await pauseFor(1000);
      };

      const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      // Set up event listener before starting
      const errorEvents: MonqueEventMap["job:error"][] = [];
      monque.on("job:error", (payload) => {
        errorEvents.push(payload);
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { data: "long-running" });
      monque.start();
      // Wait for job to start
      await waitFor(() => jobStarted.mock.calls.length > 0);
      // Call stop() - will timeout
      await monque.stop();
      // Should have emitted job:error with ShutdownTimeoutError
      expect(errorEvents.length).toBeGreaterThanOrEqual(1);
      const timeoutError = errorEvents.find((event) => event.error instanceof ShutdownTimeoutError);
      expect(timeoutError).toBeDefined();
      expect(timeoutError?.error).toBeInstanceOf(ShutdownTimeoutError);
    });

    it("should include incompleteJobs array in ShutdownTimeoutError", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, {
        collectionName,
        pollInterval: 50,
        // Short timeout
        shutdownTimeout: 200,
      });
      monqueInstances.push(monque);
      await monque.initialize();
      const jobStarted = vi.fn<() => void>();

      // Job that takes longer than shutdown timeout
      const handlerImplementation = async () => {
        jobStarted();
        await pauseFor(1000);
      };

      const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      // Set up event listener
      let shutdownError: ShutdownTimeoutError | undefined;
      monque.on("job:error", (payload) => {
        if (payload.error instanceof ShutdownTimeoutError) {
          shutdownError = payload.error;
        }
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { data: "incomplete" });
      monque.start();
      // Wait for job to start
      await waitFor(() => jobStarted.mock.calls.length > 0);
      // Call stop() - will timeout
      await monque.stop();
      // ShutdownTimeoutError should have incompleteJobs property
      expect(shutdownError).toBeDefined();
      expect(shutdownError).toBeInstanceOf(ShutdownTimeoutError);
      expect(shutdownError?.incompleteJobs).toBeDefined();
      expect({
        ArrayIsArrayShutdownErrorIncompleteJobs: Array.isArray(shutdownError?.incompleteJobs),
        shutdownErrorIncompleteJobsLength: shutdownError?.incompleteJobs.length,
        shutdownErrorIncompleteJobs0Data: shutdownError?.incompleteJobs[0]?.data,
      }).toStrictEqual({
        ArrayIsArrayShutdownErrorIncompleteJobs: true,
        shutdownErrorIncompleteJobsLength: 1,
        shutdownErrorIncompleteJobs0Data: { data: "incomplete" },
      });
    });

    it("should use configurable shutdownTimeout", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      // Test with custom timeout
      const customTimeout = 150;
      monque = new Monque(db, {
        collectionName,
        pollInterval: 50,
        shutdownTimeout: customTimeout,
      });
      monqueInstances.push(monque);
      await monque.initialize();
      const jobStarted = vi.fn<() => void>();

      const handlerImplementation = async () => {
        jobStarted();
        await pauseFor(1000);
      };

      const handler = vi.fn<typeof handlerImplementation>(handlerImplementation);
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      let errorEmitted = false;
      monque.on("job:error", () => {
        errorEmitted = true;
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { data: "test" });
      monque.start();
      // Wait for job to start
      await waitFor(() => jobStarted.mock.calls.length > 0);
      const startTime = Date.now();
      await monque.stop();
      const elapsed = Date.now() - startTime;
      // Should timeout within the custom timeout + margin for processing overhead
      // Margin accounts for: polling interval, test runner variance, and event emission time
      expect(errorEmitted).toBe(true);
      expect(elapsed).toBeLessThan(customTimeout + 300);
    });

    it("should default to 30s shutdown timeout", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      // Create instance without specifying shutdownTimeout
      monque = new Monque(db, {
        collectionName,
        pollInterval: 100,
      });
      monqueInstances.push(monque);
      await monque.initialize();
      // Verify default is used (we can't easily test 30s timeout,
      // so we just verify the scheduler uses a reasonable default by checking
      // it doesn't timeout instantly for a fast job)
      const handler = vi.fn<typeof completeAfter100Milliseconds>(completeAfter100Milliseconds);
      monque.register(TEST_CONSTANTS.JOB_NAME, handler);
      let errorEmitted = false;
      monque.on("job:error", () => {
        errorEmitted = true;
      });
      await monque.enqueue(TEST_CONSTANTS.JOB_NAME, { data: "test" });
      monque.start();
      // Wait for job to start
      await waitFor(() => handler.mock.calls.length > 0);
      await monque.stop();
      // Should not have emitted error since job completes within default timeout
      expect(errorEmitted).toBe(false);
    });
  });
  it.each([
    { actions: ["start", "stop", "start"] },
    { actions: ["start", "start", "stop", "stop"] },
    { actions: ["stop", "start"] },
    { actions: ["start", "stop"] },
    { actions: [] },
  ] as const)("rejects restarts after disposal following $actions", async ({ actions }) => {
    collectionName = uniqueCollectionName("lifecycle");
    monque = new Monque(db, { collectionName });
    monqueInstances.push(monque);
    await monque.initialize();
    const observe = () => ({ running: monque.isHealthy() });
    const trace = createTrace(observe());

    await forEachSequential<"start" | "stop">(actions, async (action) => {
      if (action === "start") {
        monque.start();
      } else {
        await monque.stop();
      }

      trace.step(action, observe());
    });

    await monque.dispose();
    trace.step("dispose", observe());
    expect(() => {
      monque.start();
    }).toThrow(/disposed/u);
    trace.step("rejected_start", observe());
    await expect(monque.initialize()).rejects.toThrow(/disposed/u);
    await expect(checkTrace("lifecycle", trace)).resolves.toMatchObject({ kind: "matches" });
  });

  describe("isHealthy() after stop", () => {
    it("should return false after stop() is called", async () => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      monque = new Monque(db, { collectionName, pollInterval: 100 });
      monqueInstances.push(monque);
      await monque.initialize();
      monque.start();
      // Should be healthy while running
      expect(monque.isHealthy()).toBe(true);
      await monque.stop();
      // Should not be healthy after stopping
      expect(monque.isHealthy()).toBe(false);
    });
  });
});
