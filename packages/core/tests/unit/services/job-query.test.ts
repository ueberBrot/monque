import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { JobQueryService } from "@/scheduler/services/job-query.js";
import { AggregationTimeoutError, ConnectionError } from "@/shared";
import { createMockContext } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { rejectionOf } from "@tests/setup/rejection.js";
import { requireValue } from "@tests/setup/require-value.js";

const TTL = 50;

describe(JobQueryService, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let advance: (ms: number) => void;
  let queries: JobQueryService;

  const createQueries = (statsCacheTtlMs = TTL) => {
    const manual = createManualClock(0);
    ({ advance } = manual);

    return new JobQueryService({
      collection: ctx.collection,
      workerSummaries: ctx.workerSummaries,
      options: { statsCacheTtlMs },
      clock: manual.clock,
    });
  };

  beforeEach(() => {
    ctx = createMockContext();
    queries = createQueries();
  });

  /** The next aggregation returns these groups. */
  const returnStats = (groups: object[] | Promise<object[]>) => {
    ctx.mockCollection.aggregate.mockReturnValueOnce(
      fromPartial({ toArray: async () => await groups }),
    );
  };

  /** The next aggregation counts this many pending jobs in all. */
  const returnPending = (pending: number) => {
    returnStats([{ pending, _id: "", total: pending, avgMs: null }]);
  };

  const readPending = async (name?: string) => {
    const stats = await queries.getQueueStats(name === undefined ? {} : { name });

    return stats.pending;
  };

  const readNew = async (index: number) => {
    returnPending(index);

    return await readPending(`job-${index}`);
  };

  const readCount = () => ctx.mockCollection.aggregate.mock.calls.length;

  it.each([
    { failure: new Error("Read unavailable"), message: "Read unavailable" },
    { failure: "Read unavailable", message: "Unknown error during getJob" },
  ])("reports a failed read of a job: $failure", async ({ failure, message }) => {
    ctx.mockCollection.findOne.mockRejectedValueOnce(failure);
    const error = await rejectionOf(queries.getJob(new ObjectId()));
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error.message).toBe(`Failed to get job: ${message}`);
    expect(error.cause).toBe(failure instanceof Error ? failure : undefined);
  });

  describe.each([
    { operation: "getQueueStats", subject: "queue stats" },
    { operation: "getQueueViewSummaries", subject: "queue view summaries" },
  ] as const)("$operation", ({ operation, subject }) => {
    it.each([{ code: 50 }, { writeConcernError: { code: 50 } }])(
      "reports a timeout of the server: %j",
      async (details) => {
        const cause = Object.assign(new Error("max time expired"), details);
        returnStats(Promise.reject(cause));
        await expect(queries[operation]()).rejects.toStrictEqual(
          new AggregationTimeoutError(undefined, { cause }),
        );
      },
    );

    it.each([new Error("Database connection lost"), "Database connection lost"])(
      "wraps another failure: %s",
      async (failure) => {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- The driver can reject with any value.
        returnStats(Promise.reject(failure));
        const error = await rejectionOf(queries[operation]());
        expect(error).toBeInstanceOf(ConnectionError);
        expect(error.message).toBe(`Failed to get ${subject}: Database connection lost`);
      },
    );
  });

  it.each([
    { avgMs: 150.5, average: { avgProcessingDurationMs: 151 } },
    { avgMs: null, average: {} },
    { avgMs: Number.NaN, average: {} },
  ])("rounds an average duration of $avgMs or leaves it out", async ({ avgMs, average }) => {
    const counts = { pending: 5, processing: 2, completed: 10, failed: 1, cancelled: 0, total: 18 };
    returnStats([{ _id: "", ...counts, avgMs }]);
    await expect(queries.getQueueStats()).resolves.toStrictEqual({ ...counts, ...average });
    returnStats([{ _id: "work", ...counts, avgMs }]);
    const [view] = await queries.getQueueViewSummaries();
    expect(view?.stats).toStrictEqual({ ...counts, ...average });
  });

  describe("the cache", () => {
    it("shares a running read, but gives each reader its own result", async () => {
      returnPending(5);
      const results = await Promise.all([queries.getQueueStats(), queries.getQueueStats()]);
      const cached = await queries.getQueueStats();
      expect(new Set([...results, cached]).size).toBe(3);
      expect(cached.pending).toBe(5);
      expect(readCount()).toBe(1);
    });

    it("shares a failed read, but repeats it for the next caller", async () => {
      returnStats(Promise.reject(new Error("Unavailable")));
      const reads = await Promise.allSettled([readPending(), readPending()]);
      expect(reads.map(({ status }) => status)).toStrictEqual(["rejected", "rejected"]);
      returnPending(3);
      await expect(readPending()).resolves.toBe(3);
      expect(readCount()).toBe(2);
    });

    it("keeps a result until its TTL ends", async () => {
      returnPending(5);
      await readPending();
      advance(TTL - 1);
      await expect(readPending()).resolves.toBe(5);
      advance(1);
      returnPending(10);
      await expect(readPending()).resolves.toBe(10);
    });

    it("keeps no result with a TTL of 0", async () => {
      queries = createQueries(0);
      returnPending(5);
      await expect(readPending()).resolves.toBe(5);
      returnPending(10);
      await expect(readPending()).resolves.toBe(10);
    });

    it("keeps the results of each filter apart", async () => {
      const names = [undefined, "a", "b"];

      for (const [index, name] of names.entries()) {
        returnPending(index);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each read takes the result that was set before it.
        await readPending(name);
      }

      const cached = await Promise.all(names.map(async (name) => await readPending(name)));
      expect(cached).toStrictEqual([0, 1, 2]);
      expect(readCount()).toBe(3);
    });

    it("drops the least recently used of more than 100 results", async () => {
      await Promise.all(Array.from({ length: 100 }, async (_, index) => await readNew(index)));
      await readNew(0);
      await readNew(100);
      ctx.mockCollection.aggregate.mockReset();
      await readNew(0);
      await readNew(100);
      expect(readCount()).toBe(0);
      await readNew(1);
      expect(readCount()).toBe(1);
    });

    it("ignores the result of a read that began before the cache was cleared", async () => {
      const old: PromiseWithResolvers<object[]> = Promise.withResolvers();
      const current: PromiseWithResolvers<object[]> = Promise.withResolvers();
      returnStats(old.promise);
      const oldRead = readPending();
      queries.clearStatsCache();
      returnStats(current.promise);
      const newRead = readPending();
      old.resolve([{ _id: "", pending: 1, avgMs: null }]);
      await expect(oldRead).resolves.toBe(1);
      const sharedRead = readPending();
      current.resolve([{ _id: "", pending: 2, avgMs: null }]);
      await expect(Promise.all([newRead, sharedRead, readPending()])).resolves.toStrictEqual([
        2, 2, 2,
      ]);
      expect(readCount()).toBe(2);
    });
  });

  it("reads the workers after the statistics, as a snapshot", async () => {
    const stats: PromiseWithResolvers<object[]> = Promise.withResolvers();
    returnStats(stats.promise);
    ctx.admission.register("email", () => {}, { concurrency: 2, maxRetries: 1 });

    const slot = requireValue(ctx.admission.occupy("email", "claim", 1)[0]);
    slot.running = true;
    const pending = queries.getQueueViewSummaries({ name: "email" });
    ctx.admission.register("email", () => {}, { replace: true, concurrency: 3, maxRetries: 7 });
    ctx.admission.pause();
    stats.resolve([]);
    const before = await pending;
    ctx.admission.release(slot);
    expect(before[0]?.worker).toMatchObject({
      concurrency: 3,
      activeCount: 1,
      paused: true,
      maxRetries: 7,
      baseRetryInterval: ctx.options.baseRetryInterval,
    });
    await expect(queries.getQueueViewSummaries({ name: "email" })).resolves.toMatchObject([
      { worker: { activeCount: 0 } },
    ]);
  });

  it("freezes everything that a summary contains", async () => {
    returnStats([]);
    ctx.admission.register("email", () => {});
    const summaries = await queries.getQueueViewSummaries();
    const [summary] = summaries;
    expect(
      [summaries, summary, summary?.stats, summary?.worker].map((value) => Object.isFrozen(value)),
    ).toStrictEqual([true, true, true, true]);
    expect(Object.keys(summary?.worker ?? {})).toStrictEqual([
      "concurrency",
      "activeCount",
      "paused",
      "hasSchema",
      "maxRetries",
      "baseRetryInterval",
      "maxBackoffDelay",
    ]);
  });
});
