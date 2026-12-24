import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { FindCursor } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobQueryService } from "@/scheduler/services/job-query.js";
import { AggregationTimeoutError, ConnectionError } from "@/shared";
import { JobFactoryHelpers, createMockContext, createWorker, JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import {
  anyMatcher,
  objectContainingMatcher,
  arrayContainingMatcher,
} from "@tests/setup/matchers.js";
import type { MockFunction } from "@tests/setup/mock-function.js";
import { rejectionOf } from "@tests/setup/rejection.js";

describe(JobQueryService, () => {
  let ctx: ReturnType<typeof createMockContext>;

  const mockStatsResult = (stats: Partial<Record<string, number>>) => {
    const statusCounts = Object.entries(stats)
      .filter(([key]) => key !== "total" && key !== "avgMs")
      .map(([_id, count]) => ({ _id, count }));

    const mockAggregateCursor = {
      toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
        {
          statusCounts,
          avgDuration: [],
          total: [{ count: stats["total"] ?? 0 }],
        },
      ]),
    };

    vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
      fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
    );
  };

  let queryService: JobQueryService;

  const readStatsOf = async (index: number) => {
    mockStatsResult({ pending: 1, total: 1 });
    await queryService.getQueueStats({ name: `job-${index}` });
  };

  beforeEach(() => {
    ctx = createMockContext();
    queryService = new JobQueryService(ctx);
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  /** Statistics that load only when the test settles them. */
  const deferStats = () => {
    const stats: PromiseWithResolvers<unknown[]> = Promise.withResolvers();

    vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
      fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
        toArray: async () => await stats.promise,
      }),
    );

    return stats;
  };

  describe("getJob", () => {
    it.each([
      { failure: new Error("Read unavailable"), message: "Read unavailable" },
      { failure: "Read unavailable", message: "Unknown error during getJob" },
    ])("reports a failed read: $failure", async ({ failure, message }) => {
      ctx.mockCollection.findOne.mockRejectedValueOnce(failure);
      const error = await rejectionOf(queryService.getJob(new ObjectId()));
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe(`Failed to get job: ${message}`);
      expect(error.cause).toBe(failure instanceof Error ? failure : undefined);
    });
  });
  describe("getQueueStats", () => {
    it("should return queue statistics with status counts", async () => {
      const mockAggregateResult = [
        {
          statusCounts: [
            { _id: "pending", count: 5 },
            { _id: "processing", count: 2 },
            { _id: "completed", count: 10 },
            { _id: "failed", count: 1 },
            { _id: "cancelled", count: 0 },
          ],
          avgDuration: [{ avgMs: 150.5 }],
          total: [{ count: 18 }],
        },
      ];

      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockResolvedValueOnce(mockAggregateResult),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const stats = await queryService.getQueueStats();
      expect({
        statsPending: stats.pending,
        statsProcessing: stats.processing,
        statsCompleted: stats.completed,
        statsFailed: stats.failed,
        statsCancelled: stats.cancelled,
        statsTotal: stats.total,
        statsAvgProcessingDurationMs: stats.avgProcessingDurationMs,
      }).toStrictEqual({
        statsPending: 5,
        statsProcessing: 2,
        statsCompleted: 10,
        statsFailed: 1,
        statsCancelled: 0,
        statsTotal: 18,
        statsAvgProcessingDurationMs: 151,
      });
    });
    it("should return empty stats when aggregation result is undefined", async () => {
      // Edge case: aggregation returns empty array (no first result)
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const stats = await queryService.getQueueStats();
      expect({
        statsPending: stats.pending,
        statsProcessing: stats.processing,
        statsCompleted: stats.completed,
        statsFailed: stats.failed,
        statsCancelled: stats.cancelled,
        statsTotal: stats.total,
        statsAvgProcessingDurationMs: stats.avgProcessingDurationMs,
      }).toStrictEqual({
        statsPending: 0,
        statsProcessing: 0,
        statsCompleted: 0,
        statsFailed: 0,
        statsCancelled: 0,
        statsTotal: 0,
        statsAvgProcessingDurationMs: undefined,
      });
    });
    it("should apply name filter when provided", async () => {
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
          {
            statusCounts: [],
            avgDuration: [],
            total: [{ count: 0 }],
          },
        ]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await queryService.getQueueStats({ name: "email-job" });
      expect(ctx.mockCollection.aggregate).toHaveBeenCalledWith(
        arrayContainingMatcher([objectContainingMatcher({ $match: { name: "email-job" } })]),
        { maxTimeMS: 30_000 },
      );
    });
    it("should throw AggregationTimeoutError when aggregation exceeds timeout", async () => {
      const timeoutError = Object.assign(new Error("max time expired"), { code: 50 });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValueOnce(timeoutError),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await expect(queryService.getQueueStats()).rejects.toBeInstanceOf(AggregationTimeoutError);
    });
    it("should throw AggregationTimeoutError when write concern reports timeout code", async () => {
      const timeoutError = Object.assign(new Error("write concern timeout"), {
        writeConcernError: { code: 50 },
      });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValueOnce(timeoutError),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await expect(queryService.getQueueStats()).rejects.toBeInstanceOf(AggregationTimeoutError);
    });
    it("should throw ConnectionError when aggregation fails with other errors", async () => {
      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockRejectedValueOnce(new Error("Database connection lost")),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const error = await rejectionOf(queryService.getQueueStats());
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toMatch(/Failed to get queue stats/u);
    });
    it("should wrap non-Error thrown values in ConnectionError", async () => {
      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockRejectedValueOnce("Network failure"),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await expect(queryService.getQueueStats()).rejects.toBeInstanceOf(ConnectionError);
    });
    it("should handle empty avgDuration result gracefully", async () => {
      const mockAggregateResult = [
        {
          statusCounts: [{ _id: "pending", count: 3 }],
          // No completed jobs
          avgDuration: [],
          total: [{ count: 3 }],
        },
      ];

      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockResolvedValueOnce(mockAggregateResult),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const stats = await queryService.getQueueStats();
      expect({
        statsPending: stats.pending,
        statsTotal: stats.total,
        statsAvgProcessingDurationMs: stats.avgProcessingDurationMs,
      }).toStrictEqual({
        statsPending: 3,
        statsTotal: 3,
        statsAvgProcessingDurationMs: undefined,
      });
    });
    it("should handle NaN avgMs gracefully", async () => {
      const mockAggregateResult = [
        {
          statusCounts: [],
          avgDuration: [{ avgMs: Number.NaN }],
          total: [{ count: 0 }],
        },
      ];

      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockResolvedValueOnce(mockAggregateResult),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const stats = await queryService.getQueueStats();
      expect(stats.avgProcessingDurationMs).toBeUndefined();
    });
    describe("getQueueStats caching", () => {
      it("shares concurrent statistics reads without sharing mutable results", async () => {
        const pending = deferStats();
        const readers = Array.from({ length: 10 }, async () => await queryService.getQueueStats());
        pending.resolve([
          {
            statusCounts: [{ _id: "pending", count: 5 }],
            total: [{ count: 5 }],
            avgDuration: [],
          },
        ]);
        const results = await Promise.all(readers);
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledOnce();
        expect(results.every((result) => result.pending === 5)).toBe(true);
        expect(results[0]).not.toBe(results[1]);
        const cached = await queryService.getQueueStats();
        expect(cached).not.toBe(results[0]);
      });
      it("does not let an in-flight read repopulate an invalidated snapshot", async () => {
        const pending = deferStats();
        const oldRead = queryService.getQueueStats();
        queryService.clearStatsCache();
        mockStatsResult({ pending: 2, total: 2 });
        await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 2 });
        pending.resolve([
          {
            statusCounts: [{ _id: "pending", count: 1 }],
            total: [{ count: 1 }],
            avgDuration: [],
          },
        ]);
        await expect(oldRead).resolves.toMatchObject({ pending: 1 });
        await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 2 });
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
      });
      it("keeps sharing the read that replaced an invalidated one", async () => {
        const invalidated = deferStats();
        const oldRead = queryService.getQueueStats();
        queryService.clearStatsCache();
        const current = deferStats();
        const newRead = queryService.getQueueStats();
        invalidated.resolve([]);
        await oldRead;
        const sharedRead = queryService.getQueueStats();
        current.resolve([]);
        await Promise.all([newRead, sharedRead]);
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
      });
      it("shares a failed read but retries the next request", async () => {
        const pending = deferStats();
        const first = rejectionOf(queryService.getQueueStats());
        const second = rejectionOf(queryService.getQueueStats());
        pending.reject(new Error("Unavailable"));
        await expect(Promise.all([first, second])).resolves.toStrictEqual([
          anyMatcher(ConnectionError),
          anyMatcher(ConnectionError),
        ]);
        mockStatsResult({ pending: 3, total: 3 });
        await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 3 });
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
      });
      it("should return cached result on second call within TTL", async () => {
        mockStatsResult({ pending: 5, total: 5 });
        const first = await queryService.getQueueStats();
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledOnce();
        const second = await queryService.getQueueStats();
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          firstPending: first.pending,
          secondPending: second.pending,
          firstTotal: first.total,
          secondTotal: second.total,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 1,
          firstPending: 5,
          secondPending: 5,
          firstTotal: 5,
          secondTotal: 5,
        });
      });
      it.each([-60_000, 0, 60_000])(
        "expires cached results after elapsed TTL when wall time shifts by %i ms",
        async (shift) => {
          const { clock, advance } = createManualClock(0);
          let offset = 0;
          const shiftedClock = { ...clock, now: () => clock.now() + offset };
          queryService = new JobQueryService({
            ...ctx,
            clock: shiftedClock,
            options: { statsCacheTtlMs: 50 },
          });
          mockStatsResult({ pending: 5, total: 5 });
          await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 5 });
          offset = shift;
          advance(49);
          await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 5 });
          expect(ctx.mockCollection.aggregate).toHaveBeenCalledOnce();
          advance(1);
          mockStatsResult({ pending: 10, total: 10 });
          await expect(queryService.getQueueStats()).resolves.toMatchObject({ pending: 10 });
          expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
        },
      );
      it("should cache per-filter (different name filters have separate entries)", async () => {
        mockStatsResult({ pending: 3, total: 3 });
        await queryService.getQueueStats({ name: "job-a" });
        mockStatsResult({ pending: 7, total: 7 });
        await queryService.getQueueStats({ name: "job-b" });
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
        const cachedA = await queryService.getQueueStats({ name: "job-a" });
        const cachedB = await queryService.getQueueStats({ name: "job-b" });
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          cachedAPending: cachedA.pending,
          cachedBPending: cachedB.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 2,
          cachedAPending: 3,
          cachedBPending: 7,
        });
      });
      it("should not cache when statsCacheTtlMs is 0", async () => {
        ctx.options.statsCacheTtlMs = 0;
        mockStatsResult({ pending: 5, total: 5 });
        const first = await queryService.getQueueStats();
        mockStatsResult({ pending: 10, total: 10 });
        const second = await queryService.getQueueStats();
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          firstPending: first.pending,
          secondPending: second.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 2,
          firstPending: 5,
          secondPending: 10,
        });
      });
      it("should separate unfiltered and filtered cache entries", async () => {
        mockStatsResult({ pending: 20, total: 20 });
        await queryService.getQueueStats();
        mockStatsResult({ pending: 5, total: 5 });
        await queryService.getQueueStats({ name: "specific" });
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
        const cachedUnfiltered = await queryService.getQueueStats();
        const cachedFiltered = await queryService.getQueueStats({ name: "specific" });
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          cachedUnfilteredTotal: cachedUnfiltered.total,
          cachedFilteredTotal: cachedFiltered.total,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 2,
          cachedUnfilteredTotal: 20,
          cachedFilteredTotal: 5,
        });
      });
      it("should evict oldest entry when cache exceeds max size", async () => {
        ctx.options.statsCacheTtlMs = 60_000;

        // Fill cache with 101 entries (exceeds MAX_CACHE_SIZE of 100)
        await Promise.all(
          Array.from({ length: 101 }, async (_, i) => {
            mockStatsResult({ pending: i, total: i });
            await queryService.getQueueStats({ name: `job-${i}` });
          }),
        );

        // job-0 was the first entry and should have been evicted
        vi.mocked(ctx.mockCollection.aggregate).mockClear();
        mockStatsResult({ pending: 999, total: 999 });
        const evicted = await queryService.getQueueStats({ name: "job-0" });
        // Should have hit DB (cache miss — evicted)
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          evictedPending: evicted.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 1,
          evictedPending: 999,
        });
        // Most recent entry should still be cached
        vi.mocked(ctx.mockCollection.aggregate).mockClear();
        const cached = await queryService.getQueueStats({ name: "job-100" });
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          cachedPending: cached.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 0,
          cachedPending: 100,
        });
      });
      it("keeps an old entry that was read recently", async () => {
        await Promise.all(
          Array.from({ length: 100 }, async (_, index) => {
            await readStatsOf(index);
          }),
        );
        await readStatsOf(0);
        await readStatsOf(100);
        ctx.mockCollection.aggregate.mockClear();
        await readStatsOf(0);
        expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
        await readStatsOf(1);
        expect(ctx.mockCollection.aggregate).toHaveBeenCalledOnce();
      });
      it("clearStatsCache should clear all cached entries", async () => {
        mockStatsResult({ pending: 5, total: 5 });
        await queryService.getQueueStats();
        // Verify cached
        const cached = await queryService.getQueueStats();
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          cachedPending: cached.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 1,
          cachedPending: 5,
        });
        queryService.clearStatsCache();
        mockStatsResult({ pending: 99, total: 99 });
        const afterClear = await queryService.getQueueStats();
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          afterClearPending: afterClear.pending,
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 2,
          afterClearPending: 99,
        });
      });
    });
  });
  describe("getQueueViewSummaries", () => {
    it("should return persisted job names sorted by name with statistics", async () => {
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
          {
            _id: "report-daily",
            pending: 1,
            processing: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            total: 1,
            completedDurationTotal: 0,
            completedDurationCount: 0,
          },
          {
            _id: "email-send",
            pending: 2,
            processing: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            total: 2,
            completedDurationTotal: 0,
            completedDurationCount: 0,
          },
        ]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const summaries = await queryService.getQueueViewSummaries();
      expect(ctx.mockCollection.aggregate).toHaveBeenCalledWith(anyMatcher(Array), {
        maxTimeMS: 30_000,
      });
      expect(summaries.map((summary) => summary.name)).toStrictEqual([
        "email-send",
        "report-daily",
      ]);
      expect(summaries).toMatchObject([
        {
          name: "email-send",
          hasPersistedJobs: true,
          hasRegisteredWorker: false,
          stats: { pending: 2, total: 2 },
          worker: null,
        },
        {
          name: "report-daily",
          hasPersistedJobs: true,
          hasRegisteredWorker: false,
          stats: { pending: 1, total: 1 },
          worker: null,
        },
      ]);
    });
    it("should include registered-worker-only job names with zero statistics", async () => {
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      ctx.registerWorker("image-resize", createWorker({ concurrency: 7 }));
      const summaries = await queryService.getQueueViewSummaries();
      expect(summaries).toMatchObject([
        {
          name: "image-resize",
          hasPersistedJobs: false,
          hasRegisteredWorker: true,
          stats: {
            pending: 0,
            processing: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            total: 0,
          },
          worker: {
            concurrency: 7,
            activeCount: 0,
          },
        },
      ]);
    });
    it("observes replacement policy and surviving capacity after persisted stats finish", async () => {
      const stats = Promise.withResolvers<never[]>();
      ctx.mockCollection.aggregate.mockReturnValueOnce(
        fromPartial({
          toArray: async () => await stats.promise,
          close: async () => {
            await Promise.resolve();
          },
        }),
      );
      ctx.admission.register("email", () => {}, { concurrency: 2, maxRetries: 1 });

      const release = ctx.admission.beginExecution(
        "email",
        JobFactoryHelpers.processing({ name: "email" }),
      );

      const pending = queryService.getQueueViewSummaries({ name: "email" });
      ctx.admission.register("email", () => {}, {
        replace: true,
        concurrency: 3,
        maxRetries: 7,
      });
      ctx.admission.pause();
      stats.resolve([]);
      const beforeRelease = await pending;
      release();
      expect(beforeRelease).toMatchObject([
        {
          name: "email",
          worker: {
            concurrency: 3,
            activeCount: 1,
            paused: true,
            maxRetries: 7,
            baseRetryInterval: ctx.options.baseRetryInterval,
          },
        },
      ]);
      await expect(queryService.getQueueViewSummaries({ name: "email" })).resolves.toMatchObject([
        { worker: { activeCount: 0 } },
      ]);
      expect(beforeRelease[0]?.worker?.activeCount).toBe(1);
    });

    it("should return an empty immutable list when no jobs or workers exist", async () => {
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const summaries = await queryService.getQueueViewSummaries();
      expect({
        summaries,
        objectIsFrozenSummaries: Object.isFrozen(summaries),
      }).toStrictEqual({
        summaries: [],
        objectIsFrozenSummaries: true,
      });
    });
    it("should include historical-only job names with completed duration averages", async () => {
      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
          {
            _id: "archive-user",
            pending: 0,
            processing: 0,
            completed: 2,
            failed: 1,
            cancelled: 1,
            total: 4,
            completedDurationTotal: 5000,
            completedDurationCount: 2,
          },
        ]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const summaries = await queryService.getQueueViewSummaries();
      expect(summaries).toMatchObject([
        {
          name: "archive-user",
          hasPersistedJobs: true,
          hasRegisteredWorker: false,
          stats: {
            completed: 2,
            failed: 1,
            cancelled: 1,
            total: 4,
            avgProcessingDurationMs: 2500,
          },
          worker: null,
        },
      ]);
    });
    it("should combine persisted jobs and registered workers with active counts", async () => {
      const activeJob = JobFactory.build({ name: "email-send" });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
          {
            _id: "email-send",
            pending: 1,
            processing: 1,
            completed: 0,
            failed: 0,
            cancelled: 0,
            total: 2,
            completedDurationTotal: 0,
            completedDurationCount: 0,
          },
        ]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      ctx.registerWorker(
        "email-send",
        createWorker({
          concurrency: 3,
          activeJobs: new Map([[activeJob._id.toString(), activeJob]]),
        }),
      );
      const summaries = await queryService.getQueueViewSummaries();
      expect(summaries).toMatchObject([
        {
          name: "email-send",
          hasPersistedJobs: true,
          hasRegisteredWorker: true,
          stats: {
            pending: 1,
            processing: 1,
            total: 2,
          },
          worker: {
            concurrency: 3,
            activeCount: 1,
          },
        },
      ]);
    });
    it("should expose immutable public summaries without worker maps or active job ids", async () => {
      const activeJob = JobFactory.build({ name: "email-send" });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValueOnce([
          {
            _id: "email-send",
            pending: 0,
            processing: 1,
            completed: 0,
            failed: 0,
            cancelled: 0,
            total: 1,
            completedDurationTotal: 0,
            completedDurationCount: 0,
          },
        ]),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      ctx.registerWorker(
        "email-send",
        createWorker({
          concurrency: 3,
          activeJobs: new Map([[activeJob._id.toString(), activeJob]]),
        }),
      );
      const summaries = await queryService.getQueueViewSummaries();
      const [summary] = summaries;
      expect(summary).toBeDefined();

      if (!summary) {
        throw new Error("Expected Queue View summary");
      }

      expect({
        objectIsFrozenSummaries: Object.isFrozen(summaries),
        objectIsFrozenSummary: Object.isFrozen(summary),
        objectIsFrozenSummaryStats: Object.isFrozen(summary.stats),
        objectIsFrozenSummaryWorker: Object.isFrozen(summary.worker),
        objectKeysSummaryWorker: Object.keys(summary.worker ?? {}),
      }).toStrictEqual({
        objectIsFrozenSummaries: true,
        objectIsFrozenSummary: true,
        objectIsFrozenSummaryStats: true,
        objectIsFrozenSummaryWorker: true,
        objectKeysSummaryWorker: [
          "concurrency",
          "activeCount",
          "paused",
          "hasSchema",
          "maxRetries",
          "baseRetryInterval",
          "maxBackoffDelay",
        ],
      });
      expect(summary.worker).not.toHaveProperty("activeJobs");
      expect(summary.worker).not.toHaveProperty("activeJobIds");
    });
    it("should throw ConnectionError when aggregation fails", async () => {
      const mockAggregateCursor = {
        toArray: vi
          .fn<MockFunction<FindCursor["toArray"]>>()
          .mockRejectedValueOnce(new Error("Database connection lost")),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      const error = await rejectionOf(queryService.getQueueViewSummaries());
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toMatch(/Failed to get queue view summaries/u);
    });
    it("should throw AggregationTimeoutError when aggregation exceeds timeout", async () => {
      const timeoutError = Object.assign(new Error("max time expired"), { code: 50 });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValueOnce(timeoutError),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await expect(queryService.getQueueViewSummaries()).rejects.toBeInstanceOf(
        AggregationTimeoutError,
      );
    });
    it("should throw AggregationTimeoutError when write concern reports timeout code", async () => {
      const timeoutError = Object.assign(new Error("write concern timeout"), {
        writeConcernError: { code: 50 },
      });

      const mockAggregateCursor = {
        toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValueOnce(timeoutError),
      };

      vi.spyOn(ctx.mockCollection, "aggregate").mockReturnValueOnce(
        fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>(mockAggregateCursor),
      );
      await expect(queryService.getQueueViewSummaries()).rejects.toBeInstanceOf(
        AggregationTimeoutError,
      );
    });
  });
});
