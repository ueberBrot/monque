import { InvalidJobQueryError } from "@monque/core";
import type { CursorPage, QueueStats, QueueViewSummary } from "@monque/core";
import { ObjectId } from "mongodb";
import { vi, describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementMonque } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const queueView = (name: string): QueueViewSummary => ({
  name,
  hasPersistedJobs: true,
  hasRegisteredWorker: true,
  stats: {
    pending: 1,
    processing: 2,
    completed: 3,
    failed: 4,
    cancelled: 5,
    total: 15,
    avgTimeToCompletionMs: 123,
  },
  worker: {
    concurrency: 10,
    activeCount: 2,
    paused: true,
    hasSchema: true,
    maxAttempts: 1,
    baseRetryInterval: 0.5,
    maxBackoffDelay: 100,
  },
});

describe("read routes", () => {
  it.each(["full", "summary"])(
    "returns the cursor and the page flags of a %s list",
    async (view) => {
      const position = { cursor: "next-cursor", hasNextPage: true, hasPreviousPage: false };
      const page: CursorPage = { jobs: [], ...position };

      const surface = createManagementSurface({
        monque: createManagementMonque({
          getJobsWithCursor: async () => await Promise.resolve(page),
          getJobSummariesWithCursor: async () => await Promise.resolve(page),
        }),
      });

      await expectJsonResponse(
        await handleManagementGet(surface, `/api/v1/jobs?view=${view}`),
        200,
        {
          jobs: [],
          ...position,
        },
      );
    },
  );

  it("does not run a payload serializer for a summary", async () => {
    const page = { jobs: [createManagementJob()], cursor: null, hasNextPage: false };

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJobSummariesWithCursor: async () =>
          await Promise.resolve({ ...page, hasPreviousPage: false }),
      }),
      serializePayload: () => {
        throw new Error("Summary reads must not serialize payloads");
      },
    });

    const response = await handleManagementGet(surface, "/api/v1/jobs?view=summary");
    expect(response.status).toBe(200);
  });

  it.each([
    [new ObjectId().toHexString(), 404, "Job not found"],
    ["not-an-object-id", 400, "Invalid job id"],
  ])("answers a read of the unknown job ID %s with %i", async (id, status, error) => {
    const surface = createManagementSurface({ monque: createManagementMonque() });
    await expectJsonResponse(await handleManagementGet(surface, `/api/v1/jobs/${id}`), status, {
      error,
    });
  });

  it.each([
    ["/jobs?status=wat", "Input validation failed"],
    ["/jobs?status=pending&status=wat", "Input validation failed"],
    ["/jobs?claimedBy=scheduler-1", "Input validation failed"],
    ["/jobs?limit=0", "Invalid limit"],
    ["/jobs?limit=1.5", "Invalid limit"],
    ["/jobs/stats?name=one&name=two", "Input validation failed"],
    ["/jobs/507f1f77bcf86cd799439011?id=507f1f77bcf86cd799439011", "Input validation failed"],
  ])("rejects %s before it calls the scheduler", async (path, error) => {
    const read = vi.fn<() => Promise<never>>();

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJob: read,
        getJobsWithCursor: read,
        getQueueStats: read,
      }),
    });

    await expectJsonResponse(await handleManagementGet(surface, `/api/v1${path}`), 400, { error });
    expect(read).not.toHaveBeenCalled();
  });

  it.each(["/jobs", "/jobs?view=summary", "/jobs/stats", "/queue-views"])(
    "tells the client why the scheduler rejects %s",
    async (path) => {
      const reject = vi
        .fn<() => Promise<never>>()
        .mockRejectedValue(new InvalidJobQueryError("Rejected"));

      const surface = createManagementSurface({
        monque: createManagementMonque({
          getJobsWithCursor: reject,
          getJobSummariesWithCursor: reject,
          getQueueStats: reject,
          getQueueViewSummaries: reject,
        }),
      });

      await expectJsonResponse(await handleManagementGet(surface, `/api/v1${path}`), 400, {
        error: "Rejected",
      });
    },
  );

  it("lists the queue views with and without a worker", async () => {
    const queueViews = [
      queueView("send-email"),
      { ...queueView("historical-report"), hasRegisteredWorker: false, worker: null },
    ];

    const getQueueViewSummaries = vi
      .fn<ManagementMonque["getQueueViewSummaries"]>()
      .mockResolvedValue(queueViews);

    const surface = createManagementSurface({
      monque: createManagementMonque({ getQueueViewSummaries }),
    });

    await expectJsonResponse(await handleManagementGet(surface, "/api/v1/queue-views"), 200, {
      queueViews,
    });
    expect(getQueueViewSummaries).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("reads one queue view and drops a name that differs in case", async () => {
    const getQueueViewSummaries = vi
      .fn<ManagementMonque["getQueueViewSummaries"]>()
      .mockResolvedValue([queueView("Beta"), queueView("beta")]);

    const surface = createManagementSurface({
      monque: createManagementMonque({ getQueueViewSummaries }),
    });

    await expectJsonResponse(
      await handleManagementGet(surface, "/api/v1/queue-views?name=beta"),
      200,
      { queueViews: [queueView("beta")] },
    );
    expect(getQueueViewSummaries).toHaveBeenCalledExactlyOnceWith({ name: "beta" });
  });

  it.each([
    ["/jobs/stats", undefined],
    ["/jobs/stats?name=send-email", { name: "send-email" }],
  ])("returns the statistics of %s", async (path, filter) => {
    const stats = {
      pending: 4,
      processing: 3,
      completed: 20,
      failed: 2,
      cancelled: 1,
      total: 30,
      avgTimeToCompletionMs: 456,
    } satisfies QueueStats;

    const getQueueStats = vi.fn<ManagementMonque["getQueueStats"]>().mockResolvedValue(stats);
    const surface = createManagementSurface({ monque: createManagementMonque({ getQueueStats }) });

    await expectJsonResponse(await handleManagementGet(surface, `/api/v1${path}`), 200, stats);
    expect(getQueueStats).toHaveBeenCalledExactlyOnceWith(filter);
  });
});
