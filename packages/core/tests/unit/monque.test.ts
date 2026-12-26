import { setImmediate as nextTurn } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import type { AggregationCursor, Collection, Db, FindCursor } from "mongodb";
import { MongoClient, MongoServerError, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { Monque } from "@/scheduler/monque.js";
import type { MonqueOptions } from "@/scheduler/types.js";
import {
  ConnectionError,
  InvalidCronError,
  InvalidJobIdentifierError,
  InvalidJobPriorityError,
  MonqueError,
  SchedulerStateError,
} from "@/shared";
import { createMockContext, fakeCursor, JobFactoryHelpers } from "@tests/factories";
import { everyNameIsDue } from "@tests/setup/claims.js";
import { inherited } from "@tests/setup/inherited.js";
import { stringContainingMatcher } from "@tests/setup/matchers.js";
import type { MockFunction } from "@tests/setup/mock-function.js";
import { rejectionOf } from "@tests/setup/rejection.js";
import { recordOperations } from "@tests/setup/telemetry.js";

const invalidDate = new Date(Number.NaN);

const connect = (writeConcern: number) => () =>
  new Monque(new MongoClient(`mongodb://localhost:27017/jobs?w=${writeConcern}`).db());

describe(Monque, () => {
  let mockCollection: ReturnType<typeof createMockContext>["mockCollection"];
  let openCollection: ReturnType<typeof vi.fn<(name: string) => Collection>>;
  let monque: Monque;

  const createMonque = (options?: MonqueOptions) =>
    new Monque(fromPartial<Db>({ collection: openCollection }), options);

  beforeEach(() => {
    const ctx = createMockContext();
    ({ mockCollection } = ctx);
    openCollection = vi.fn<(name: string) => Collection>(() => ctx.collection);
    mockCollection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });
    monque = createMonque();
  });

  it.each<{
    label: string;
    error: abstract new (...args: never[]) => MonqueError;
    operation: () => Promise<object | null>;
  }>([
    {
      label: "a cron expression",
      error: InvalidCronError,
      operation: async () => await monque.schedule(" ", "work", {}),
    },
    {
      label: "the name of an enqueued job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.enqueue("bad name", {}),
    },
    {
      label: "the name of an immediate job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.now("bad name", {}),
    },
    {
      label: "the name of a scheduled job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.schedule("* * * * *", "bad name", {}),
    },
    {
      label: "the unique key of an enqueued job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.enqueue("work", {}, { uniqueKey: " " }),
    },
    {
      label: "the unique key of a scheduled job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.schedule("* * * * *", "work", {}, { uniqueKey: " " }),
    },
    {
      label: "a priority",
      error: InvalidJobPriorityError,
      operation: async () => await monque.now("work", {}, { priority: 1.5 }),
    },
    {
      label: "the runAt of a job",
      error: MonqueError,
      operation: async () => await monque.enqueue("work", {}, { runAt: invalidDate }),
    },
    {
      label: "the runAt of one job of many",
      error: MonqueError,
      operation: async () =>
        await monque.enqueueMany([
          { name: "work", data: {} },
          { name: "work", data: {}, runAt: invalidDate },
        ]),
    },
    {
      label: "the new date of a job",
      error: MonqueError,
      operation: async () => await monque.rescheduleJob(new ObjectId().toHexString(), invalidDate),
    },
  ])("rejects $label that is invalid, and writes nothing", async ({ error, operation }) => {
    await monque.initialize();
    await expect(operation()).rejects.toBeInstanceOf(error);
    expect(mockCollection.insertOne).not.toHaveBeenCalled();
    expect(mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mockCollection.bulkWrite).not.toHaveBeenCalled();
  });

  it("registers, pauses and resumes workers before it is initialized", async () => {
    monque.register("resumed", () => {}, { schema: z.string() });
    monque.register("work", () => {}, { concurrency: 3 });
    monque.pause("resumed");
    monque.pause("work");
    monque.resume("resumed");
    await monque.initialize();
    mockCollection.aggregate.mockReturnValue(fakeCursor([]));
    await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
      { name: "resumed", worker: { maxAttempts: 10, paused: false, hasSchema: true } },
      { name: "work", worker: { concurrency: 3, paused: true, hasSchema: false } },
    ]);
  });

  it("reads worker options from a class instance", async () => {
    await monque.initialize();
    mockCollection.aggregate.mockReturnValue(fakeCursor([]));

    const schema = z.string();

    const values = fc.record({
      concurrency: fc.nat(),
      maxAttempts: fc.integer({ min: 1 }),
      baseRetryInterval: fc.nat(),
      maxBackoffDelay: fc.nat(),
    });

    await fc.assert(
      fc.property(values, async (expected) => {
        monque.register("work", () => {}, inherited({ ...expected, schema, replace: true }));
        const [summary] = await monque.getQueueViewSummaries();
        expect(summary?.worker).toMatchObject({ ...expected, hasSchema: true });
      }),
    );
  });

  describe("initialize", () => {
    it("runs once, also for calls at the same time", async () => {
      await Promise.all([monque.initialize(), monque.initialize()]);
      await monque.initialize();
      expect(openCollection).toHaveBeenCalledExactlyOnceWith("monque_jobs");
      expect(mockCollection.createIndexes).toHaveBeenCalledOnce();
    });

    it("keeps public operations unavailable until it finishes", async () => {
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const initializing = monque.initialize();
      await expect(monque.enqueue("bad name", {})).rejects.toThrow(SchedulerStateError);
      expect(() => {
        monque.start();
      }).toThrow(SchedulerStateError);
      indexing.resolve([]);
      await initializing;
      await expect(monque.enqueue("work", {})).resolves.toMatchObject({ name: "work" });
    });

    it.each(["createIndexes", "updateMany"] as const)(
      "shares a failed %s of the initialization, and then allows a new one",
      async (method) => {
        const failure = new Error("DB unavailable");
        const write = Promise.withResolvers<never>();
        mockCollection[method].mockReturnValueOnce(write.promise);
        const initializing = Promise.allSettled([monque.initialize(), monque.initialize()]);
        write.reject(failure);

        const reason = new ConnectionError("Failed to initialize Monque: DB unavailable", {
          cause: failure,
        });

        await expect(initializing).resolves.toStrictEqual([
          { status: "rejected", reason },
          { status: "rejected", reason },
        ]);
        await expect(monque.getJob("invalid-id")).rejects.toThrow(SchedulerStateError);
        await monque.initialize();
        await expect(monque.getJob("invalid-id")).resolves.toBeNull();
      },
    );

    it("creates no indexes with skipIndexCreation", async () => {
      await createMonque({ skipIndexCreation: true }).initialize();
      expect(mockCollection.createIndexes).not.toHaveBeenCalled();
    });

    it("keeps the retention that it was created with", async () => {
      const jobRetention: NonNullable<MonqueOptions["jobRetention"]> = { failed: 10_000 };
      const scheduler = createMonque({ jobRetention });
      jobRetention.cancelled = 0;
      await scheduler.initialize();
      const [indexes = []] = mockCollection.createIndexes.mock.calls[0] ?? [];
      expect(indexes.map(({ name }) => name)).not.toContain("monque_cancelled_retention");
    });

    it("uses the retention of a class instance", async () => {
      await createMonque({ jobRetention: inherited({ cancelled: 10_000 }) }).initialize();
      const [indexes = []] = mockCollection.createIndexes.mock.calls[0] ?? [];
      expect(indexes.map(({ name }) => name)).toContain("monque_cancelled_retention");
    });

    it.each([
      { retention: { jobRetention: { failed: 10_000 } }, statuses: [["completed", "failed"]] },
      {
        retention: { jobRetention: { cancelled: 10_000 } },
        statuses: [["completed", "failed"], "cancelled"],
      },
    ])("creates the indexes that the cleanup needs with %j", async ({ retention, statuses }) => {
      await createMonque(retention).initialize();
      const [indexes = []] = mockCollection.createIndexes.mock.calls[0] ?? [];
      expect(
        indexes
          .filter(({ key }) =>
            ["status,updatedAt", "updatedAt"].includes(Object.keys(key).join(",")),
          )
          .map(({ partialFilterExpression }) => partialFilterExpression),
      ).toMatchObject(
        statuses.map((status) => ({ status: Array.isArray(status) ? { $in: status } : status })),
      );
    });
  });

  describe("reads", () => {
    beforeEach(async () => {
      await monque.initialize();
    });

    it.each([
      "getJob",
      "getJobsWithCursor",
      "getJobSummariesWithCursor",
      "getQueueStats",
      "getQueueViewSummaries",
    ] as const)("%s rejects with the error of the driver as the cause", async (operation) => {
      const failure = new MongoServerError({ message: "Read unavailable", code: 91 });

      const cursor = fromPartial<FindCursor & AggregationCursor>({
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValue(failure),
      });

      mockCollection.findOne.mockRejectedValueOnce(failure);
      mockCollection.find.mockReturnValue(cursor);
      mockCollection.aggregate.mockReturnValue(cursor);

      const error = await rejectionOf(
        operation === "getJob" ? monque.getJob(new ObjectId()) : monque[operation](),
      );

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toContain("Read unavailable");
      expect(error.cause).toBe(failure);
    });

    it.each(["cancelJobs", "stop"] as const)(
      "reads the statistics again after %s",
      async (operation) => {
        const toArray = vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockResolvedValueOnce([{ _id: "", total: 1, avgMs: null }])
          .mockResolvedValueOnce([{ _id: "", total: 2, avgMs: null }]);

        mockCollection.aggregate.mockReturnValue(fromPartial({ toArray }));
        const first = await monque.getQueueStats();
        const cached = await monque.getQueueStats();
        await (operation === "stop" ? monque.stop() : monque.cancelJobs({}));
        const after = await monque.getQueueStats();
        expect([first.total, cached.total, after.total]).toStrictEqual([1, 1, 2]);
      },
    );
  });

  it("needs a database with acknowledged writes", () => {
    expect(connect(1)).not.toThrow();
    expect(connect(0)).toThrow(MonqueError);
  });

  describe("dispose", () => {
    it("ends a scheduler that was never initialized", async () => {
      const disposing = monque.dispose();
      expect(monque.dispose()).toBe(disposing);
      await disposing;
      await expect(monque.initialize()).rejects.toThrow("disposed");
      await expect(monque.getJobsWithCursor()).rejects.toThrow("disposed");
      expect(openCollection).not.toHaveBeenCalled();
    });

    it.each<{ control: string; operation: () => void }>([
      {
        control: "start",
        operation: () => {
          monque.start();
        },
      },
      {
        control: "pause",
        operation: () => {
          monque.pause();
        },
      },
      {
        control: "resume",
        operation: () => {
          monque.resume();
        },
      },
      {
        control: "register",
        operation: () => {
          monque.register("work", () => {});
        },
      },
    ])("rejects $control after it", async ({ operation }) => {
      await monque.dispose();
      expect(operation).toThrow("disposed");
    });

    it("ends a scheduler that runs", async () => {
      await monque.initialize();
      expect(monque.isRunning()).toBe(false);
      monque.start();
      expect(monque.isRunning()).toBe(true);
      await monque.dispose();
      expect(monque.isRunning()).toBe(false);
      await expect(monque.enqueue("email", {})).rejects.toThrow("disposed");
      await expect(monque.initialize()).rejects.toThrow("disposed");
    });

    it.each([false, true])("waits for a running initialization (failure: %s)", async (fail) => {
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const initializing = Promise.allSettled([monque.initialize()]);
      const disposed = vi.fn<() => void>();
      const disposing = monque.dispose().then(disposed);
      await nextTurn();
      expect(disposed).not.toHaveBeenCalled();

      if (fail) {
        indexing.reject(new Error("index failure"));
      } else {
        indexing.resolve([]);
      }

      await expect(initializing).resolves.toMatchObject([{ status: "rejected" }]);
      await disposing;
      await expect(monque.initialize()).rejects.toThrow("disposed");
    });

    it("waits for every started read and write, also when one fails", async () => {
      await monque.initialize();
      const read = Promise.withResolvers<null>();
      const write = Promise.withResolvers<Awaited<ReturnType<Collection["insertOne"]>>>();
      mockCollection.findOne.mockReturnValueOnce(read.promise);
      mockCollection.insertOne.mockReturnValueOnce(write.promise);
      const failed = rejectionOf(monque.getJob(new ObjectId()));
      const enqueued = monque.enqueue("email", {});
      const disposed = vi.fn<() => void>();
      const disposing = monque.dispose().then(disposed);
      read.reject(new Error("offline"));
      await expect(failed).resolves.toMatchObject({ message: stringContainingMatcher("offline") });
      await nextTurn();
      expect(disposed).not.toHaveBeenCalled();
      const insertedId = new ObjectId();
      write.resolve({ acknowledged: true, insertedId });
      await expect(enqueued).resolves.toHaveProperty("_id", insertedId);
      await disposing;
    });

    it("rejects every call with the error of a stop() that throws at once", async () => {
      const problem = new Error("Stop failed");
      vi.spyOn(monque, "stop").mockImplementationOnce(() => {
        throw problem;
      });
      const disposing = monque.dispose();
      expect(monque.dispose()).toBe(disposing);
      await expect(disposing).rejects.toBe(problem);
    });

    describe("with a running job", () => {
      const onError = vi.fn<(name: string) => void>();
      let release: () => void;
      let signal: AbortSignal | undefined;

      beforeEach(async () => {
        vi.useFakeTimers();
        const handler: PromiseWithResolvers<void> = Promise.withResolvers();
        release = handler.resolve;
        mockCollection.aggregate.mockImplementation((pipeline) =>
          fakeCursor(everyNameIsDue(pipeline)),
        );
        mockCollection.findOneAndUpdate
          .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "work" }))
          .mockResolvedValue(null);
        monque = createMonque({
          shutdownTimeout: 10,
          instrumentation: recordOperations().instrumentation,
        });
        monque.register("work", async (_job, context) => {
          ({ signal } = context);
          await handler.promise;
        });
        monque.on("scheduler:error", ({ error }) => {
          onError(error.name);
        });
        await monque.initialize();
        monque.start();
        await vi.advanceTimersByTimeAsync(0);
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it.each([false, true])(
        "aborts it after the shutdown timeout, and waits for it (during a stop: %s)",
        async (stopped) => {
          const stopping = stopped ? monque.stop() : Promise.resolve();
          const disposed = vi.fn<() => void>();
          const disposing = monque.dispose().then(disposed);
          await vi.advanceTimersByTimeAsync(9);
          expect(signal?.aborted).toBe(false);
          await vi.advanceTimersByTimeAsync(1);
          expect(signal?.aborted).toBe(true);
          expect(onError.mock.lastCall).toStrictEqual(["ShutdownTimeoutError"]);
          expect(disposed).not.toHaveBeenCalled();
          release();
          await Promise.all([stopping, disposing]);
          expect(vi.getTimerCount()).toBe(0);
        },
      );

      it("aborts it and waits for it before it rejects with the error of a failed stop", async () => {
        const stop = monque.stop.bind(monque);
        vi.spyOn(monque, "stop").mockImplementationOnce(async () => {
          await stop();
          throw new Error("Stop failed");
        });
        const rejected = vi.fn<(error: Error) => void>();
        const disposing = monque.dispose().catch(rejected);
        await vi.advanceTimersByTimeAsync(10);
        expect(signal?.aborted).toBe(true);
        expect(rejected).not.toHaveBeenCalled();
        release();
        await disposing;
        expect(rejected).toHaveBeenCalledExactlyOnceWith(new Error("Stop failed"));
      });

      it("aborts the other jobs and waits for all if it froze its signal", async () => {
        Object.freeze(signal);
        const other: PromiseWithResolvers<void> = Promise.withResolvers();
        const abortOther = vi.fn<() => void>();
        monque.register("other", async (_job, context) => {
          context.signal.addEventListener("abort", abortOther);
          await other.promise;
        });
        mockCollection.findOneAndUpdate.mockResolvedValueOnce(
          JobFactoryHelpers.processing({ name: "other" }),
        );
        await vi.advanceTimersByTimeAsync(1000);
        const disposed = vi.fn<() => void>();
        const disposing = monque.dispose().then(disposed);
        await vi.advanceTimersByTimeAsync(10);
        expect(abortOther).toHaveBeenCalledOnce();
        other.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(disposed).not.toHaveBeenCalled();
        release();
        await disposing;
      });

      it("stops at once and keeps the shutdown timeout if stop() fails before it does anything", async () => {
        vi.spyOn(monque, "stop").mockRejectedValueOnce(new Error("Stop failed"));
        const disposing = Promise.allSettled([monque.dispose()]);
        expect(monque.isRunning()).toBe(false);
        await vi.advanceTimersByTimeAsync(9);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(signal?.aborted).toBe(true);
        release();
        await expect(disposing).resolves.toMatchObject([{ reason: new Error("Stop failed") }]);
      });

      it("aborts it after the shutdown timeout if stop() waits for it", async () => {
        const stop = monque.stop.bind(monque);
        const ended = Promise.withResolvers<null>();
        vi.spyOn(monque, "stop").mockImplementationOnce(async () => {
          await ended.promise;
          await stop();
        });
        signal?.addEventListener("abort", () => {
          release();
          ended.resolve(null);
        });
        const disposed = vi.fn<() => void>();
        const disposing = monque.dispose().then(disposed);
        await vi.advanceTimersByTimeAsync(10);
        expect(disposed).toHaveBeenCalledOnce();
        await disposing;
      });

      it("starts no job that MongoDB hands out after a stop() that throws at once", async () => {
        const claim = Promise.withResolvers<ReturnType<typeof JobFactoryHelpers.processing>>();
        const read = Promise.withResolvers<null>();
        const lateHandler = vi.fn<() => void>();
        monque.register("late", lateHandler);
        mockCollection.findOneAndUpdate.mockReturnValueOnce(claim.promise);
        await vi.advanceTimersByTimeAsync(1000);
        mockCollection.findOne.mockReturnValueOnce(read.promise);
        const reading = monque.getJob(new ObjectId());

        vi.spyOn(monque, "stop").mockImplementationOnce(() => {
          throw new Error("Stop failed");
        });
        const disposing = Promise.allSettled([monque.dispose()]);
        await vi.advanceTimersByTimeAsync(10);
        claim.resolve(JobFactoryHelpers.processing({ name: "late" }));
        await vi.advanceTimersByTimeAsync(10);
        read.resolve(null);
        release();
        await Promise.all([reading, disposing]);
        expect(lateHandler).not.toHaveBeenCalled();
      });

      it("waits for it in every call of stop()", async () => {
        const stopping = monque.stop();
        const stoppedAgain = vi.fn<() => void>();
        const stoppingAgain = monque.stop().then(stoppedAgain);
        await vi.advanceTimersByTimeAsync(9);
        expect(stoppedAgain).not.toHaveBeenCalled();
        release();
        await Promise.all([stopping, stoppingAgain]);
        expect(onError).not.toHaveBeenCalled();
      });

      it("does not abort it when a listener for the timeout finishes it", async () => {
        monque.on("scheduler:error", release);
        const disposing = monque.dispose();
        await vi.advanceTimersByTimeAsync(10);
        await disposing;
        expect(signal?.aborted).toBe(false);
      });
    });
  });
});
