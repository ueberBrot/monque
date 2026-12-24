import { EventEmitter } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import type {
  AggregationCursor,
  ChangeStream,
  Document,
  FindCursor,
  Collection,
  Db,
  IndexDescription,
  CreateIndexesOptions,
} from "mongodb";
import { MongoServerError, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import type { JobHandler } from "@/jobs";
import { Monque } from "@/scheduler/monque.js";
import { systemClock } from "@/scheduler/system-clock.js";
import {
  ConnectionError,
  InvalidCronError,
  InvalidJobIdentifierError,
  InvalidJobPriorityError,
  MonqueError,
  ShutdownTimeoutError,
  WorkerRegistrationError,
} from "@/shared";
import { JobFactoryHelpers } from "@tests/factories";
import { stringContainingMatcher } from "@tests/setup/matchers.js";
import type { MockFunction, NativeMock } from "@tests/setup/mock-function.js";
import { rejectionOf } from "@tests/setup/rejection.js";
import { renewals } from "@tests/setup/renewals.js";

type MockCollection = Omit<Collection, "createIndexes"> & {
  createIndexes: (indexes: IndexDescription[], options?: CreateIndexesOptions) => Promise<string[]>;
};

const createStream = (closing = Promise.resolve()) =>
  // oxlint-disable-next-line unicorn/prefer-event-target -- MongoDB cursors use Node EventEmitter delivery and error-listener semantics.
  Object.assign(new EventEmitter(), {
    close: vi.fn<MockFunction<ChangeStream["close"]>>(async () => {
      await closing;
    }),
  });

/** A `watch()` that returns these streams in turn, and then the last one again. */
const watching = (...streams: ReturnType<typeof createStream>[]) => {
  const watch = vi.fn<MockFunction<Collection["watch"]>>();

  for (const stream of streams) {
    watch.mockReturnValue(fromPartial<ChangeStream>(stream));
    watch.mockReturnValueOnce(fromPartial<ChangeStream>(stream));
  }

  return watch;
};

const stopThen = async (scheduler: Monque, onStopped: () => void): Promise<void> => {
  await scheduler.stop();
  onStopped();
};

describe(Monque, () => {
  let mockDb: NativeMock<Db>;
  let mockCollection: NativeMock<MockCollection>;
  let monque: Monque;

  beforeEach(() => {
    mockCollection = fromPartial<NativeMock<MockCollection>>({
      bulkWrite: vi.fn<MockFunction<Collection["bulkWrite"]>>(),
      createIndexes: vi
        .fn<MockFunction<MockCollection["createIndexes"]>>()
        .mockResolvedValue(["index_name"]),
      updateMany: vi.fn<MockFunction<Collection["updateMany"]>>().mockResolvedValue({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 0,
        upsertedId: null,
      }),
      deleteOne: vi
        .fn<MockFunction<Collection["deleteOne"]>>()
        .mockResolvedValue({ acknowledged: true, deletedCount: 0 }),
      deleteMany: vi
        .fn<MockFunction<Collection["deleteMany"]>>()
        .mockResolvedValue({ acknowledged: true, deletedCount: 0 }),
      findOne: vi.fn<MockFunction<Collection["findOne"]>>().mockResolvedValue(null),
      insertOne: vi
        .fn<MockFunction<Collection["insertOne"]>>()
        .mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() }),
      findOneAndUpdate: vi
        .fn<MockFunction<Collection["findOneAndUpdate"]>>()
        .mockResolvedValue(null),
      aggregate: vi.fn<MockFunction<Collection["aggregate"]>>().mockReturnValue(
        fromPartial<ReturnType<Collection["aggregate"]>>({
          toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValue([]),
        }),
      ),
    });
    mockDb = fromPartial<NativeMock<Db>>({
      collection: vi
        .fn<MockFunction<Db["collection"]>>()
        .mockReturnValue(fromPartial<Collection>(mockCollection)),
    });
    monque = new Monque(fromPartial<Db>(mockDb));
  });
  afterEach(() => {
    vi.clearAllMocks();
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
      label: "a unique key",
      error: InvalidJobIdentifierError,
      operation: async () => await monque.enqueue("work", {}, { uniqueKey: " " }),
    },
    {
      label: "a priority",
      error: InvalidJobPriorityError,
      operation: async () => await monque.now("work", {}, { priority: 1.5 }),
    },
    {
      label: "the runAt of a job",
      error: MonqueError,
      operation: async () => await monque.enqueue("work", {}, { runAt: new Date(Number.NaN) }),
    },
    {
      label: "the runAt of a unique job",
      error: MonqueError,
      operation: async () =>
        await monque.enqueue("work", {}, { runAt: new Date(Number.NaN), uniqueKey: "shared" }),
    },
    {
      label: "the runAt of one job of many",
      error: MonqueError,
      operation: async () =>
        await monque.enqueueMany([
          { name: "work", data: {} },
          { name: "work", data: {}, runAt: new Date(Number.NaN) },
        ]),
    },
    {
      label: "the new date of a job",
      error: MonqueError,
      operation: async () =>
        await monque.rescheduleJob(new ObjectId().toHexString(), new Date(Number.NaN)),
    },
  ])("rejects $label that is invalid, and writes nothing", async ({ error, operation }) => {
    await monque.initialize();
    await expect(operation()).rejects.toBeInstanceOf(error);
    expect(mockCollection.insertOne).not.toHaveBeenCalled();
    expect(mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mockCollection.bulkWrite).not.toHaveBeenCalled();
  });

  it("returns null when rescheduling an invalid Job ID with an invalid Date", async () => {
    await monque.initialize();

    await expect(monque.rescheduleJob("invalid-id", new Date(Number.NaN))).resolves.toBeNull();
    expect(mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([
    {
      thrown: new Error("Observer failed"),
      error: new ConnectionError("Failed to cancel job: Observer failed", {
        cause: new Error("Observer failed"),
      }),
    },
    {
      thrown: "Observer failed",
      error: new ConnectionError("Failed to cancel job: Unknown error during cancelJob"),
    },
    { thrown: new MonqueError("Domain failure"), error: new MonqueError("Domain failure") },
  ])("rejects a completed write if a listener throws $thrown", async ({ thrown, error }) => {
    await monque.initialize();
    mockCollection.findOneAndUpdate.mockResolvedValueOnce(JobFactoryHelpers.cancelled());
    monque.on("job:cancelled", vi.fn<() => void>().mockThrow(thrown));
    await expect(monque.cancelJob(new ObjectId().toHexString())).rejects.toStrictEqual(error);
  });

  it("makes disposal before initialization terminal and shares its completion", async () => {
    const disposing = monque.dispose();
    expect(monque.dispose()).toBe(disposing);
    await disposing;
    expect(monque.isHealthy()).toBe(false);
    await expect(monque.initialize()).rejects.toThrow("disposed");
    await expect(monque.getJobsWithCursor()).rejects.toThrow("disposed");
    await monque.stop();
    expect(mockDb.collection).not.toHaveBeenCalled();
  });

  it.each(["start", "pause", "resume"] as const)(
    "rejects %s synchronously after disposal",
    async (control) => {
      await monque.dispose();
      expect(() => {
        monque[control]();
      }).toThrow("disposed");
      expect(() => {
        monque.register("work", () => {});
      }).toThrow("disposed");
    },
  );

  it("disposes producer-only instances without closing the borrowed database", async () => {
    await monque.initialize();
    await monque.enqueue("email", {});
    await monque.dispose();
    await expect(monque.enqueue("email", {})).rejects.toThrow("disposed");
    expect(mockDb.collection("other")).toBe(mockCollection);
    expect(monque.dispose()).toBe(monque.dispose());
  });

  it.each([false, true])("settles disposal during initialization (failure: %s)", async (fail) => {
    const indexing = Promise.withResolvers<string[]>();
    mockCollection.createIndexes.mockReturnValueOnce(indexing.promise);
    const initializing = monque.initialize();
    const result = Promise.allSettled([initializing]);
    let disposed = false;

    const disposing = monque.dispose().finally(() => {
      disposed = true;
    });

    await nextTurn();
    expect(disposed).toBe(false);

    if (fail) {
      indexing.reject(new Error("index failure"));
    } else {
      indexing.resolve([]);
    }

    await expect(result).resolves.toMatchObject([{ status: "rejected" }]);
    await disposing;
    expect(monque.isHealthy()).toBe(false);
    await expect(monque.initialize()).rejects.toThrow("disposed");
  });

  it("waits for a started producer write and preserves its Promise result", async () => {
    await monque.initialize();
    const writing = Promise.withResolvers<undefined>();
    const write = Promise.withResolvers<Awaited<ReturnType<Collection["insertOne"]>>>();
    mockCollection.insertOne.mockImplementationOnce(async () => {
      writing.resolve(undefined);

      return await write.promise;
    });
    const enqueued = monque.enqueue("email", {});
    await writing.promise;
    let closed = false;

    const disposing = monque.dispose().finally(() => {
      closed = true;
    });

    await nextTurn();
    expect(closed).toBe(false);
    const id = new ObjectId();
    write.resolve({ acknowledged: true, insertedId: id });
    await expect(enqueued).resolves.toHaveProperty("_id", id);
    await disposing;
  });

  it.each([false, true])(
    "releases a claim that arrives during disposal before it finishes (stopped first: %s)",
    async (stopFirst) => {
      const claiming = Promise.withResolvers<undefined>();
      const claim = Promise.withResolvers<ReturnType<typeof JobFactoryHelpers.processing>>();
      mockCollection.aggregate.mockReturnValue(
        fromPartial<ReturnType<Collection["aggregate"]>>({
          toArray: async () => await Promise.resolve([{ _id: "work", nextRunAt: new Date(0) }]),
          close: async () => {},
        }),
      );
      mockCollection.findOneAndUpdate.mockImplementationOnce(async () => {
        claiming.resolve(undefined);

        return await claim.promise;
      });
      const actions: string[] = [];
      Object.assign(mockCollection, {
        updateOne: async () => {
          await nextTurn();
          actions.push("released");
        },
      });
      await monque.initialize();
      monque.register("work", async () => {}, { concurrency: 1 });
      monque.start();
      await claiming.promise;

      if (stopFirst) {
        await monque.stop();
      }

      const disposing = monque.dispose().finally(() => {
        actions.push("disposed");
      });

      await nextTurn();
      claim.resolve(JobFactoryHelpers.processing({ name: "work", claimId: "late" }));
      await disposing;
      expect(actions).toStrictEqual(["released", "disposed"]);
    },
  );

  it("waits for every read when one fails during disposal", async () => {
    await monque.initialize();
    const first = Promise.withResolvers<null>();
    const last = Promise.withResolvers<null>();
    mockCollection.findOne.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    const failed = Promise.allSettled([monque.getJob(new ObjectId())]);
    const pending = monque.getJob(new ObjectId());
    let disposed = false;

    const disposing = monque.dispose().finally(() => {
      disposed = true;
    });

    first.reject(new Error("offline"));
    await expect(failed).resolves.toMatchObject([{ status: "rejected" }]);
    await nextTurn();
    expect(disposed).toBe(false);
    last.resolve(null);
    await expect(pending).resolves.toBeNull();
    await disposing;
  });

  it("allows 20 listeners for one event before Node.js warns", () => {
    expect(monque.getMaxListeners()).toBe(20);
  });

  it.each(["cancelJobs", "retryJobs", "deleteJobs"] as const)(
    "%s preserves an original selector name getter failure",
    async (operation) => {
      await monque.initialize();
      const failure = new Error("Selector name unavailable");

      const selector = {
        get name(): string {
          throw failure;
        },
      };

      await expect(monque[operation](selector)).rejects.toBe(failure);
    },
  );

  describe("initialize", () => {
    it("creates the indexes of the default collection once", async () => {
      await monque.initialize();
      await monque.initialize();
      expect(mockDb.collection).toHaveBeenCalledExactlyOnceWith("monque_jobs");
      expect(mockCollection.createIndexes).toHaveBeenCalledOnce();
    });

    it("preserves the original cause when initialization fails", async () => {
      const failure = new MongoServerError({ message: "DB Connection Failed", code: 13 });
      vi.spyOn(mockDb, "collection").mockImplementationOnce(() => {
        throw failure;
      });
      const initialization = monque.initialize();
      await expect(initialization).rejects.toBeInstanceOf(ConnectionError);
      await expect(initialization).rejects.toMatchObject({
        message: "Failed to initialize Monque: DB Connection Failed",
      });
      await expect(initialization).rejects.toSatisfy(
        (error: ConnectionError) => error.cause === failure,
      );
    });

    it("keeps public operations unavailable until initialization finishes", async () => {
      const recovery: PromiseWithResolvers<void> = Promise.withResolvers();
      vi.mocked(mockCollection.updateMany).mockImplementationOnce(async () => {
        await recovery.promise;

        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        };
      });
      const initializing = monque.initialize();
      await expect(monque.enqueue("test-job", {})).rejects.toThrow(ConnectionError);
      expect(() => {
        monque.start();
      }).toThrow(ConnectionError);
      expect(mockCollection.insertOne).not.toHaveBeenCalled();
      recovery.resolve();
      await initializing;
      await expect(monque.enqueue("test-job", {})).resolves.toMatchObject({ name: "test-job" });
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
        expect(mockCollection[method]).toHaveBeenCalledOnce();
        await expect(monque.getJob("invalid-id")).rejects.toThrow(ConnectionError);
        expect(() => {
          monque.start();
        }).toThrow(ConnectionError);
        await monque.initialize();
        await expect(monque.getJob("invalid-id")).resolves.toBeNull();
      },
    );

    it("shares initialization work and keeps ownership of started resources", async () => {
      vi.useFakeTimers();
      const initialization = Promise.withResolvers<null>();
      vi.mocked(mockCollection.findOne)
        .mockResolvedValueOnce(null)
        .mockReturnValueOnce(initialization.promise);
      const stream = createStream();

      const watch = watching(stream);

      Object.assign(mockCollection, { watch });

      try {
        const first = monque.initialize();
        const second = monque.initialize();
        await first;
        monque.start();
        initialization.resolve(null);
        await second;
        expect({
          monqueIsHealthy: Object.is(monque.isHealthy(), true),
          mockCollectionCreateIndexesMockCallsLength:
            mockCollection.createIndexes.mock.calls.length,
          mockCollectionFindOneMockCallsLength: mockCollection.findOne.mock.calls.length,
        }).toStrictEqual({
          monqueIsHealthy: true,
          mockCollectionCreateIndexesMockCallsLength: 1,
          mockCollectionFindOneMockCallsLength: 1,
        });
        await monque.initialize();
        await monque.stop();
        expect({
          watchMockCallsLength: watch.mock.calls.length,
          streamCloseMockCallsLength: stream.close.mock.calls.length,
          getTimerCount: Object.is(vi.getTimerCount(), 0),
        }).toStrictEqual({
          watchMockCallsLength: 1,
          streamCloseMockCallsLength: 1,
          getTimerCount: true,
        });
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it("creates no indexes with skipIndexCreation", async () => {
      await new Monque(fromPartial<Db>(mockDb), { skipIndexCreation: true }).initialize();
      expect(mockCollection.createIndexes).not.toHaveBeenCalled();
    });

    it.each([
      { retention: {}, statuses: [] },
      { retention: { jobRetention: { failed: 10_000 } }, statuses: [["completed", "failed"]] },
      {
        retention: { jobRetention: { cancelled: 10_000 } },
        statuses: [["completed", "failed"], "cancelled"],
      },
    ])("creates the indexes that the cleanup needs with %j", async ({ retention, statuses }) => {
      await new Monque(fromPartial<Db>(mockDb), retention).initialize();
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
  describe("uninitialized state", () => {
    it.each<{ label: string; operation: () => Promise<object | null> }>([
      { label: "enqueue", operation: async () => await monque.enqueue("bad name", {}) },
      { label: "schedule", operation: async () => await monque.schedule("bad cron", "test", {}) },
      { label: "getJob", operation: async () => await monque.getJob("invalid-id") },
      {
        label: "getQueueViewSummaries",
        operation: async () => await monque.getQueueViewSummaries(),
      },
      { label: "cancelJob", operation: async () => await monque.cancelJob("123") },
    ])("rejects $label before it looks at the arguments", async ({ operation }) => {
      await expect(operation()).rejects.toBeInstanceOf(ConnectionError);
    });
  });
  describe("replacement during an in-progress poll", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      Object.assign(mockCollection, {
        options: vi.fn<() => Promise<Record<string, never>>>().mockResolvedValue({}),
      });
      mockCollection.aggregate.mockReturnValue(
        fromPartial<ReturnType<Collection["aggregate"]>>({
          toArray: async () => await Promise.resolve([{ _id: "work", nextRunAt: new Date(0) }]),
          close: async () => {},
        }),
      );
      monque = new Monque(fromPartial<Db>(mockDb), {
        clock: systemClock,
        workerConcurrency: 5,
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it("lets an in-progress poll finish with its captured registration after replacement", async () => {
      const completion: PromiseWithResolvers<void> = Promise.withResolvers();

      const original = vi.fn<JobHandler>(async () => {
        await completion.promise;
      });

      const replacement = vi.fn<JobHandler>(async () => {});
      const jobs = Array.from({ length: 5 }, () => JobFactoryHelpers.processing({ name: "work" }));

      for (const job of jobs) {
        mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
      }

      monque.register("work", original);
      monque.once("job:start", () => {
        monque.register("work", replacement, { replace: true, concurrency: 1 });
      });
      await monque.initialize();

      try {
        monque.start();
        await vi.advanceTimersByTimeAsync(1000);
        expect({
          claims: mockCollection.findOneAndUpdate.mock.calls.length,
          original: original.mock.calls.length,
          replacement: replacement.mock.calls.length,
        }).toStrictEqual({ claims: 5, original: 5, replacement: 0 });
      } finally {
        const stopping = monque.stop();
        completion.resolve();
        await stopping;
      }
    });
  });
  describe("restart during shutdown", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it.each([
      { closeWork: 0, timeout: 10 },
      { closeWork: 5, timeout: 10 },
      { closeWork: 0, timeout: 10.5 },
      { closeWork: 0, timeout: 0 },
    ])(
      "bounds stop with pending cleanup, $closeWork ms of close work and timeout $timeout",
      async ({ closeWork, timeout }) => {
        const closing: PromiseWithResolvers<void> = Promise.withResolvers();
        const stream = createStream(closing.promise);
        stream.close.mockImplementation(async () => {
          vi.advanceTimersByTime(closeWork);
          await closing.promise;
        });
        Object.assign(mockCollection, {
          watch: watching(stream),
        });
        monque = new Monque(fromPartial<Db>(mockDb), {
          clock: systemClock,
          shutdownTimeout: timeout,
        });
        const errors = vi.fn<(payload: MonqueEventMap["job:error"]) => void>();
        monque.on("job:error", errors);
        await monque.initialize();
        monque.start();
        let stopped = false;

        const stopping = monque.stop().then(() => {
          stopped = true;

          return true;
        });

        try {
          await vi.advanceTimersByTimeAsync(Math.ceil(timeout) + 1 - closeWork);
          expect({
            stopped,
            errors: errors.mock.calls.length,
            closes: stream.close.mock.calls.length,
            changeListeners: stream.listenerCount("change"),
            errorListeners: stream.listenerCount("error"),
            timers: vi.getTimerCount(),
          }).toStrictEqual({
            stopped: true,
            errors: 0,
            closes: 1,
            changeListeners: 0,
            errorListeners: 1,
            timers: 0,
          });
        } finally {
          closing.resolve();
          await stopping;
          await vi.advanceTimersByTimeAsync(0);
        }

        expect(stream.listenerCount("error")).toBe(0);
      },
    );

    it.each([false, true])(
      "bounds renewable draining across native cleanup (close early: %s)",
      async (closeEarly) => {
        const closing: PromiseWithResolvers<void> = Promise.withResolvers();
        const completion: PromiseWithResolvers<void> = Promise.withResolvers();
        const oldStream = createStream(closing.promise);
        const replacement = createStream();
        Object.assign(mockCollection, {
          options: vi.fn<() => Promise<Record<string, never>>>().mockResolvedValue({}),
          watch: watching(oldStream, replacement),
        });
        mockCollection.aggregate.mockReturnValue(
          fromPartial<ReturnType<Collection["aggregate"]>>({
            toArray: async () => await Promise.resolve([{ _id: "work", nextRunAt: new Date(0) }]),
            close: async () => {},
          }),
        );
        const first = JobFactoryHelpers.processing({ name: "work", claimId: "first" });
        const later = JobFactoryHelpers.processing({ name: "work", claimId: "later" });
        const claims = [first, later];
        mockCollection.findOneAndUpdate.mockImplementation(
          async (filter) =>
            await Promise.resolve(filter["status"] === "pending" ? (claims.shift() ?? null) : null),
        );
        monque = new Monque(fromPartial<Db>(mockDb), {
          clock: systemClock,
          workerConcurrency: 1,
          leaseDuration: 10_000,
          shutdownTimeout: 3000,
        });

        const handler = vi.fn<JobHandler>(async (job) => {
          if (job.claimId === "first") {
            await completion.promise;
          }
        });

        monque.register("work", handler);
        const errors = vi.fn<(payload: MonqueEventMap["job:error"]) => void>();
        monque.on("job:error", errors);
        await monque.initialize();
        monque.start();
        await vi.advanceTimersByTimeAsync(0);
        let stopped = false;

        const stopping = monque.stop().then(() => {
          stopped = true;

          return true;
        });

        try {
          await vi.advanceTimersByTimeAsync(2000);
          expect({
            stopped,
            renewals: renewals(mockCollection.updateMany).length,
            filter: renewals(mockCollection.updateMany).at(-1)?.[0],
          }).toMatchObject({
            stopped: false,
            renewals: 2,
            filter: { claimId: { $in: ["first"] } },
          });

          if (closeEarly) {
            closing.resolve();
            await vi.advanceTimersByTimeAsync(0);
          }

          await vi.advanceTimersByTimeAsync(1000);
          expect({ stopped, errors: errors.mock.calls }).toStrictEqual({
            stopped: true,
            errors: [
              [
                {
                  error: new ShutdownTimeoutError(
                    "Shutdown timed out after 3000ms with 1 incomplete jobs",
                    [first],
                  ),
                },
              ],
            ],
          });
          const renewalsBeforeStop = renewals(mockCollection.updateMany).length;
          await vi.advanceTimersByTimeAsync(2000);
          const postStopRead = await monque.getJob(new ObjectId());

          const renewalsWhileStopped =
            renewals(mockCollection.updateMany).length - renewalsBeforeStop;

          monque.start();
          await vi.advanceTimersByTimeAsync(0);
          expect({
            postStopRead,
            renewalsWhileStopped,
            renewals: renewals(mockCollection.updateMany).length,
            executions: handler.mock.calls.length,
          }).toStrictEqual({
            postStopRead: null,
            renewalsWhileStopped: 0,
            // The heartbeat that the stop skipped is overdue.
            renewals: renewalsBeforeStop + 1,
            executions: 1,
          });
          closing.resolve();
          await vi.advanceTimersByTimeAsync(1000);
          expect({
            healthy: monque.isHealthy(),
            replacementCloses: replacement.close.mock.calls.length,
            renewals: renewals(mockCollection.updateMany).length,
          }).toStrictEqual({
            healthy: true,
            replacementCloses: 0,
            renewals: renewalsBeforeStop + 2,
          });
          completion.resolve();
          await vi.advanceTimersByTimeAsync(200);
          expect({
            executions: handler.mock.calls.map(([job]) => job.claimId),
            completion: mockCollection.findOneAndUpdate.mock.calls.find(
              ([filter]) => filter["claimId"] === "first",
            )?.[0],
          }).toMatchObject({
            executions: ["first", "later"],
            completion: { _id: first._id, claimId: "first", status: "processing" },
          });
        } finally {
          closing.resolve();
          completion.resolve();
          await vi.advanceTimersByTimeAsync(0);
          await stopping;
          await monque.stop();
        }
      },
    );

    it("clears pending wakeups on stop and closes the restarted run on disposal", async () => {
      await monque.initialize();
      monque.start();
      await monque.enqueue("later", {}, { runAt: new Date(Date.now() + 5000) });
      await monque.now("immediate", {});
      await monque.stop();
      expect(vi.getTimerCount()).toBe(0);

      monque.start();
      await monque.enqueue("next", {}, { runAt: new Date(Date.now() + 1000) });
      expect(monque.isHealthy()).toBe(true);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      await monque.dispose();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(6000);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("leaves no maintenance after a connected listener stops synchronously", async () => {
      const stream = createStream();
      Object.assign(mockCollection, {
        watch: watching(stream),
      });
      monque = new Monque(fromPartial<Db>(mockDb), {
        leaseDuration: 10_000,
        jobRetention: { completed: 0, interval: 1000 },
      });
      await monque.initialize();
      let stopping: Promise<void> | undefined;
      monque.once("changestream:connected", () => {
        stopping = monque.stop();
      });
      monque.start();
      await stopping;
      expect(monque.isHealthy()).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(mockCollection.deleteMany).not.toHaveBeenCalled();
      expect(stream.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("preserves replacement maintenance cadence after a connected listener stops and restarts", async () => {
      const oldStream = createStream();
      const replacement = createStream();
      Object.assign(mockCollection, {
        watch: watching(oldStream, replacement),
      });
      monque = new Monque(fromPartial<Db>(mockDb), {
        clock: systemClock,
        leaseDuration: 10_000,
        jobRetention: { completed: 0, interval: 1000 },
      });
      await monque.initialize();
      let stopping: Promise<void> | undefined;
      monque.once("changestream:connected", () => {
        stopping = monque.stop();
        monque.start();
        // Synchronous application work must not move the successor's retention deadline.
        vi.advanceTimersByTime(500);
      });

      try {
        monque.start();
        await stopping;
        expect(monque.isHealthy()).toBe(true);
        expect(replacement.close).not.toHaveBeenCalled();
        expect(mockCollection.deleteMany).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(500);
        expect(mockCollection.deleteMany).toHaveBeenCalledTimes(2);
      } finally {
        await monque.stop();
      }

      const deletionsAfterStop = mockCollection.deleteMany.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(mockCollection.deleteMany).toHaveBeenCalledTimes(deletionsAfterStop);
      expect(oldStream.close).toHaveBeenCalledOnce();
      expect(replacement.close).toHaveBeenCalledOnce();
      expect(monque.isHealthy()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("releases maintenance acquired while a native retention callback stops synchronously", async () => {
      const stream = createStream();
      Object.assign(mockCollection, {
        watch: watching(stream),
      });
      monque = new Monque(fromPartial<Db>(mockDb), {
        leaseDuration: 10_000,
        jobRetention: { completed: 0, interval: 1000 },
      });
      await monque.initialize();
      let stopping: Promise<void> | undefined;
      const deletion = Promise.withResolvers<Awaited<ReturnType<Collection["deleteMany"]>>>();
      mockCollection.deleteMany.mockImplementationOnce(async () => {
        stopping = monque.stop();

        return await deletion.promise;
      });
      monque.start();
      await stopping;
      deletion.resolve({ acknowledged: true, deletedCount: 0 });
      await vi.advanceTimersByTimeAsync(5000);
      expect(mockCollection.deleteMany).toHaveBeenCalledOnce();
      expect(monque.isHealthy()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("drains only the jobs active when stop was called and keeps restarted leases alive", async () => {
      monque = new Monque(fromPartial<Db>(mockDb), {
        workerConcurrency: 2,
        leaseDuration: 10_000,
        shutdownTimeout: 10_000,
      });
      const closing: PromiseWithResolvers<void> = Promise.withResolvers();
      const oldStream = createStream(closing.promise);
      const newStream = createStream();
      Object.assign(mockCollection, {
        watch: watching(oldStream, newStream),
      });
      const oldStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const newStarted: PromiseWithResolvers<void> = Promise.withResolvers();
      const oldHandler: PromiseWithResolvers<void> = Promise.withResolvers();
      const newHandler: PromiseWithResolvers<void> = Promise.withResolvers();
      const oldJob = JobFactoryHelpers.processing({ name: "work", claimId: "old-claim" });
      const newJob = JobFactoryHelpers.processing({ name: "work", claimId: "new-claim" });
      vi.mocked(mockCollection.findOneAndUpdate)
        .mockResolvedValueOnce(oldJob)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(newJob);
      monque.register("work", async (job) => {
        if (job.claimId === oldJob.claimId) {
          oldStarted.resolve();
          await oldHandler.promise;
        } else {
          newStarted.resolve();
          await newHandler.promise;
        }
      });
      await monque.initialize();
      monque.start();
      await oldStarted.promise;
      await vi.advanceTimersByTimeAsync(0);
      let stopped = false;

      const stopping = stopThen(monque, () => {
        stopped = true;
      });

      monque.start();
      await newStarted.promise;
      await vi.advanceTimersByTimeAsync(1000);
      expect.soft(renewals(mockCollection.updateMany)).toHaveLength(1);
      oldHandler.resolve();
      await vi.advanceTimersByTimeAsync(0);
      closing.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect.soft(stopped).toBe(true);
      expect(monque.isHealthy()).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect.soft(renewals(mockCollection.updateMany)).toHaveLength(2);
      expect
        .soft(renewals(mockCollection.updateMany).at(-1)?.[0])
        .toMatchObject({ claimId: { $in: ["new-claim"] } });
      const nextStopping = monque.stop();
      await vi.advanceTimersByTimeAsync(1000);
      expect.soft(renewals(mockCollection.updateMany)).toHaveLength(3);
      newHandler.resolve();
      await vi.advanceTimersByTimeAsync(10_000);
      await Promise.all([stopping, nextStopping]);
      expect.soft(newStream.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("resolves overlapping stops when their shared active handler finishes", async () => {
      monque = new Monque(fromPartial<Db>(mockDb), {
        workerConcurrency: 1,
        leaseDuration: 10_000,
        shutdownTimeout: 10_000,
      });
      const firstClosing: PromiseWithResolvers<void> = Promise.withResolvers();
      const secondClosing: PromiseWithResolvers<void> = Promise.withResolvers();
      const firstStream = createStream(firstClosing.promise);
      const secondStream = createStream(secondClosing.promise);
      Object.assign(mockCollection, {
        watch: watching(firstStream, secondStream),
      });
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const handler: PromiseWithResolvers<void> = Promise.withResolvers();
      vi.mocked(mockCollection.findOneAndUpdate).mockResolvedValueOnce(
        JobFactoryHelpers.processing({ name: "work", claimId: "shared-claim" }),
      );
      monque.register("work", async () => {
        started.resolve();
        await handler.promise;
      });
      await monque.initialize();
      monque.start();
      await started.promise;
      let firstStopped = false;
      let secondStopped = false;

      const firstStopping = stopThen(monque, () => {
        firstStopped = true;
      });

      monque.start();

      const secondStopping = stopThen(monque, () => {
        secondStopped = true;
      });

      firstClosing.resolve();
      secondClosing.resolve();
      await vi.advanceTimersByTimeAsync(1000);
      expect({
        firstStopped: Object.is(firstStopped, false),
        secondStopped: Object.is(secondStopped, false),
      }).toStrictEqual({
        firstStopped: true,
        secondStopped: true,
      });
      expect.soft(renewals(mockCollection.updateMany)).toHaveLength(1);
      handler.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect.soft(firstStopped).toBe(true);
      expect.soft(secondStopped).toBe(true);
      expect.soft(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      await Promise.all([firstStopping, secondStopping]);
      expect({
        firstStreamCloseMockCallsLength: firstStream.close.mock.calls.length,
        secondStreamCloseMockCallsLength: secondStream.close.mock.calls.length,
        getTimerCount: Object.is(vi.getTimerCount(), 0),
      }).toStrictEqual({
        firstStreamCloseMockCallsLength: 1,
        secondStreamCloseMockCallsLength: 1,
        getTimerCount: true,
      });
    });
  });
  describe("worker registration", () => {
    it("applies registration and pause changes immediately while initialization is pending", async () => {
      const indexes = Promise.withResolvers<string[]>();
      mockCollection.createIndexes.mockReturnValueOnce(indexes.promise);
      const initializing = monque.initialize();
      monque.register("work", () => {}, { concurrency: 2, maxRetries: 4 });
      monque.pause("work");
      monque.pause();
      monque.resume();
      expect(monque.getProcessingState("work")).toMatchObject({
        paused: true,
        globallyPaused: false,
      });
      expect(monque.isHealthy()).toBe(false);
      expect(() => {
        monque.register("work", () => {});
      }).toThrow(WorkerRegistrationError);
      monque.register("work", () => {}, { replace: true, concurrency: 3 });
      indexes.resolve([]);
      await initializing;
      await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
        { name: "work", worker: { concurrency: 3, paused: true, maxRetries: 10 } },
      ]);
      monque.resume("work");
      expect(monque.isPaused("work")).toBe(false);
    });
  });
  describe("public operations", () => {
    beforeEach(async () => {
      await monque.initialize();
      vi.clearAllMocks();
    });

    it.each([
      "getJob",
      "getJobsWithCursor",
      "getJobSummariesWithCursor",
      "getQueueStats",
      "getQueueViewSummaries",
    ] as const)("%s rejects with the error of the driver as the cause", async (operation) => {
      const failure = new MongoServerError({ message: "Read unavailable", code: 91 });
      failure.addErrorLabel("RetryableReadError");
      mockCollection.findOne.mockRejectedValueOnce(failure);

      const cursor = fromPartial<FindCursor & AggregationCursor>({
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValue(failure),
      });

      Object.assign(mockCollection, { find: () => cursor });
      mockCollection.aggregate.mockReturnValue(cursor);

      const error = await rejectionOf(
        operation === "getJob" ? monque.getJob(new ObjectId()) : monque[operation](),
      );

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error).toMatchObject({
        message: stringContainingMatcher("Read unavailable"),
        cause: failure,
      });
      expect(failure.hasErrorLabel("RetryableReadError")).toBe(true);
    });

    it.each(["cancelJobs", "stop"] as const)(
      "reads the statistics again after %s",
      async (operation) => {
        const toArray = vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockResolvedValueOnce([{ _id: "", total: 1, avgMs: null }])
          .mockResolvedValueOnce([{ _id: "", total: 2, avgMs: null }]);

        mockCollection.aggregate.mockReturnValue(
          fromPartial<AggregationCursor<Document>>({ toArray }),
        );
        const first = await monque.getQueueStats();
        const cached = await monque.getQueueStats();
        await (operation === "stop" ? monque.stop() : monque.cancelJobs({}));
        const after = await monque.getQueueStats();
        expect([first.total, cached.total, after.total]).toStrictEqual([1, 1, 2]);
      },
    );
  });
});
