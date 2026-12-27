import { setImmediate as nextTurn } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import type { AggregationCursor, ClientSession, Collection, Db, FindCursor } from "mongodb";
import { MongoClient, MongoServerError, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { EnqueueOptions, Job, JobSelector, ScheduleOptions } from "@/jobs";
import { defineJob } from "@/scheduler/define-job.js";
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
      operation: async () => await monque.schedule("work", {}, { cron: " ", uniqueKey: "key" }),
    },
    {
      label: "the name of an enqueued job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.enqueue("bad name", {}),
    },
    {
      label: "the name of a scheduled job",
      error: InvalidJobIdentifierError,
      operation: async () =>
        await monque.schedule("bad name", {}, { cron: "@daily", uniqueKey: "key" }),
    },
    {
      label: "the unique key of an enqueued job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.enqueue("work", {}, { uniqueKey: " " }),
    },
    {
      label: "the unique key of a scheduled job",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.schedule("work", {}, { cron: "@daily", uniqueKey: " " }),
    },
    {
      label: "the missing unique key of a scheduled job",
      error: InvalidJobIdentifierError,
      operation: async () =>
        await monque.schedule("work", {}, fromPartial<ScheduleOptions>({ cron: "@daily" })),
    },
    {
      label: "a priority",
      error: InvalidJobPriorityError,
      operation: async () => await monque.enqueue("work", {}, { priority: 1.5 }),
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
          { job: "work", data: {} },
          { job: "work", data: {}, runAt: invalidDate },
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
    monque.register(defineJob("resumed", { schema: z.string() }), () => {});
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

    const options = {
      concurrency: 0,
      maxAttempts: 4,
      baseRetryInterval: 0,
      maxBackoffDelay: 172_800_000,
    };

    monque.register("work", () => {});
    monque.register("work", () => {}, inherited({ ...options, replace: true }));
    const [summary] = await monque.getQueueViewSummaries();
    expect(summary?.worker).toMatchObject(options);
  });

  describe("initialize", () => {
    it("runs once, also for calls at the same time", async () => {
      await Promise.all([monque.initialize(), monque.initialize()]);
      await monque.initialize();
      expect(openCollection).toHaveBeenCalledExactlyOnceWith("monque_jobs");
      expect(mockCollection.createIndexes).toHaveBeenCalledOnce();
    });

    it.each<{ operation: string; use: () => Promise<object | boolean> }>([
      { operation: "enqueue", use: async () => await monque.enqueue("work", {}) },
      { operation: "listJobs", use: async () => await monque.listJobs() },
      {
        operation: "start",
        use: async () => {
          await monque.start();

          return monque.isRunning();
        },
      },
    ])("runs before the first $operation", async ({ use }) => {
      mockCollection.aggregate.mockReturnValue(fakeCursor([]));
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const first = use();
      const second = use();
      await nextTurn();
      expect(mockCollection.insertOne).not.toHaveBeenCalled();
      expect(monque.isRunning()).toBe(false);
      indexing.resolve([]);
      await Promise.all([first, second]);
      expect(mockCollection.createIndexes).toHaveBeenCalledOnce();
    });

    it("does not start by itself in a transaction, because it creates indexes", async () => {
      const session = fromPartial<ClientSession>({ inTransaction: () => true });
      await expect(monque.enqueue("work", {}, { session })).rejects.toThrow(SchedulerStateError);
      expect(mockCollection.createIndexes).not.toHaveBeenCalled();
      await monque.initialize();
      await expect(monque.enqueue("work", {}, { session })).resolves.toHaveProperty("name", "work");
    });

    it("uses the arguments that the first calls got, in the order of the calls", async () => {
      mockCollection.deleteMany.mockResolvedValueOnce({ acknowledged: true, deletedCount: 0 });
      const filter: JobSelector = { name: "mail" };
      const runAt = new Date(1);
      const options: EnqueueOptions = { priority: 1, runAt };
      const jobId = new ObjectId();
      const _id = new ObjectId(jobId);
      mockCollection.deleteOne.mockResolvedValueOnce({ acknowledged: true, deletedCount: 1 });

      const calls = [
        monque.enqueue("first", {}, options),
        monque.enqueue("second", {}),
        monque.deleteJobs(filter),
        monque.deleteJob(jobId),
        monque.getJob(jobId),
      ];

      delete filter.name;
      options.priority = 2;
      runAt.setTime(2);
      jobId.id = new ObjectId().id;
      await Promise.all(calls);
      expect(mockCollection.insertOne.mock.calls.map(([job]) => job)).toMatchObject([
        { name: "first", priority: 1, nextRunAt: new Date(1) },
        { name: "second" },
      ]);
      expect(mockCollection.deleteOne.mock.calls[0]?.[0]).toStrictEqual({ _id });
      expect(mockCollection.findOne).toHaveBeenLastCalledWith({ _id });
      expect(mockCollection.deleteMany.mock.calls[0]?.[0]).toStrictEqual({ name: "mail" });
    });

    it("runs the call that started it before a call of the instrumentation", async () => {
      const inner: Promise<Job>[] = [];

      const scheduler = createMonque({
        skipIndexCreation: true,
        instrumentation: {
          start: (operation) => {
            if (operation === "recovery") {
              inner.push(scheduler.enqueue("inner", {}));
            }

            return {
              run: (work) => {
                work();
              },
              end: () => {},
            };
          },
        },
      });

      await scheduler.enqueue("outer", {});
      await Promise.all(inner);
      expect(mockCollection.insertOne.mock.calls.map(([job]) => job)).toMatchObject([
        { name: "outer" },
        { name: "inner" },
      ]);
    });

    it.each(["createIndexes", "updateMany"] as const)(
      "shares a failed %s of the initialization, and then allows a new one",
      async (method) => {
        const failure = new Error("DB unavailable");
        const write = Promise.withResolvers<never>();
        mockCollection[method].mockReturnValueOnce(write.promise);
        const initializing = Promise.allSettled([monque.initialize(), monque.start()]);
        write.reject(failure);

        const reason = new ConnectionError("Failed to initialize Monque: DB unavailable", {
          cause: failure,
        });

        await expect(initializing).resolves.toStrictEqual([
          { status: "rejected", reason },
          { status: "rejected", reason },
        ]);
        await expect(monque.initialize()).resolves.toBeUndefined();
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
      "listJobs",
      "listJobSummaries",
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

  describe("stop", () => {
    it.each([
      { calls: "start and stop", again: false },
      { calls: "start, stop and start", again: true },
    ])("applies the last of $calls during the initialization", async ({ again }) => {
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const starting = monque.start();
      const stopped = vi.fn<() => void>();
      const stopping = monque.stop().then(stopped);
      const restarting = again ? monque.start() : Promise.resolve();
      await nextTurn();
      expect(stopped).not.toHaveBeenCalled();
      indexing.resolve([]);
      await Promise.all([starting, stopping, restarting]);
      expect(monque.isRunning()).toBe(again);
      await monque.stop();
    });

    it("waits for the initialization at most until the shutdown timeout", async () => {
      monque = createMonque({ shutdownTimeout: 1 });
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const starting = monque.start();
      await monque.stop();
      indexing.resolve([]);
      await starting;
      expect(monque.isRunning()).toBe(false);
    });
  });

  describe("dispose", () => {
    it("ends a scheduler that was never initialized", async () => {
      const disposing = monque.dispose();
      expect(monque.dispose()).toBe(disposing);
      await disposing;
      await expect(monque.initialize()).rejects.toThrow("disposed");
      await expect(monque.listJobs()).rejects.toThrow("disposed");
      await expect(monque.start()).rejects.toThrow("disposed");
      expect(mockCollection.createIndexes).not.toHaveBeenCalled();
    });

    it.each<{ control: string; operation: () => void }>([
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
      await monque.start();
      expect(monque.isRunning()).toBe(true);
      await monque.dispose();
      expect(monque.isRunning()).toBe(false);
      await expect(monque.enqueue("email", {})).rejects.toThrow("disposed");
      await expect(monque.initialize()).rejects.toThrow("disposed");
    });

    it.each([false, true])("waits for a running initialization (failure: %s)", async (fail) => {
      const indexing = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
      const initializing = Promise.allSettled([monque.initialize(), monque.start()]);
      const disposed = vi.fn<() => void>();
      const disposing = monque.dispose().then(disposed);
      await nextTurn();
      expect(disposed).not.toHaveBeenCalled();

      if (fail) {
        indexing.reject(new Error("index failure"));
      } else {
        indexing.resolve([]);
      }

      await expect(initializing).resolves.toMatchObject([
        { status: "rejected" },
        { status: "rejected" },
      ]);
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
        monque = createMonque({ shutdownTimeout: 10 });
        monque.register("work", async (_job, context) => {
          ({ signal } = context);
          await handler.promise;
        });
        monque.on("scheduler:error", ({ error }) => {
          onError(error.name);
        });
        await monque.initialize();
        await monque.start();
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
