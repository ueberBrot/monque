import { InvalidJobQueryError } from "@monque/core";
import type {
  CursorOptions,
  CursorPage,
  PersistedJob,
  QueueStats,
  QueueViewSummary,
} from "@monque/core";
import { ObjectId } from "mongodb";
import { vi, describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  getManagementJobById,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const queueSummary = (name: string): QueueViewSummary => ({
  name,
  hasPersistedJobs: false,
  hasRegisteredWorker: true,
  stats: { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0, total: 0 },
  worker: { concurrency: 1, activeCount: 0 },
});

const pageOf = (job: PersistedJob): CursorPage => ({
  jobs: [job],
  cursor: null,
  hasNextPage: false,
  hasPreviousPage: false,
});

describe("read routes", () => {
  it("does not run a payload serializer for a summary", async () => {
    const job = createManagementJob();

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJobSummariesWithCursor: async () => await Promise.resolve(pageOf(job)),
      }),
      serializePayload: () => {
        throw new Error("Summary reads must not serialize payloads");
      },
    });

    const response = await handleManagementGet(surface, "/api/v1/jobs?view=summary");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      jobs: [{ id: job._id.toHexString(), payload: null }],
    });
  });

  it("returns a page of jobs with serialized payloads", async () => {
    const jobId = new ObjectId();
    let capturedOptions: CursorOptions | undefined;
    const serializedPayloads: unknown[] = [];

    const job = createManagementJob({
      _id: jobId,
      data: { to: "person@example.test", token: "secret" },
      status: "failed",
      lockedAt: null,
      claimedBy: null,
      lastHeartbeat: null,
      failCount: 2,
      failReason: "SMTP rejected",
    });

    const surface = createManagementSurface<{ userId: string }>({
      monque: createManagementMonque({
        getJobsWithCursor: async (options) => {
          capturedOptions = options;

          return await Promise.resolve({
            jobs: [job],
            cursor: "next-cursor",
            hasNextPage: true,
            hasPreviousPage: false,
          });
        },
      }),
      serializePayload: async ({ context, job: serializedJob, payload }) => {
        serializedPayloads.push(payload);

        return await Promise.resolve({
          visibleTo: context.userId,
          jobName: serializedJob.name,
        });
      },
    });

    const response = await handleManagementGet(
      surface,
      "/api/v1/jobs?cursor=current-cursor&limit=250&name=send-email&status=pending&status=failed",
      { managementContext: { userId: "operator-1" } },
    );

    expect(capturedOptions).toStrictEqual({
      cursor: "current-cursor",
      limit: 100,
      filter: {
        name: "send-email",
        status: ["pending", "failed"],
      },
      sort: {
        by: "createdAt",
        direction: "desc",
      },
    });
    expect(serializedPayloads).toStrictEqual([{ to: "person@example.test", token: "secret" }]);
    await expectJsonResponse(response, 200, {
      jobs: [
        {
          id: jobId.toHexString(),
          name: "send-email",
          status: "failed",
          payload: {
            visibleTo: "operator-1",
            jobName: "send-email",
          },
          priority: 0,
          nextRunAt: "2026-01-01T00:00:00.000Z",
          lockedAt: null,
          claimedBy: null,
          lastHeartbeat: null,
          failCount: 2,
          failureReason: "SMTP rejected",
          createdAt: "2025-12-31T23:00:00.000Z",
          updatedAt: "2026-01-01T00:01:00.000Z",
        },
      ],
      cursor: "next-cursor",
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  it("returns a job by ID and reports a missing or an invalid ID", async () => {
    const jobId = new ObjectId();

    const job = createManagementJob({
      _id: jobId,
      data: { visible: true },
      status: "completed",
    });

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJob: getManagementJobById(job),
      }),
    });

    const found = await handleManagementGet(surface, `/api/v1/jobs/${jobId.toHexString()}`);

    const missing = await handleManagementGet(
      surface,
      `/api/v1/jobs/${new ObjectId().toHexString()}`,
    );

    const invalid = await handleManagementGet(surface, "/api/v1/jobs/not-an-object-id");

    await expectJsonResponse(found, 200, {
      id: jobId.toHexString(),
      name: "send-email",
      status: "completed",
      payload: { visible: true },
      priority: 0,
      nextRunAt: "2026-01-01T00:00:00.000Z",
      lockedAt: null,
      claimedBy: null,
      lastHeartbeat: null,
      failCount: 0,
      failureReason: null,
      createdAt: "2025-12-31T23:00:00.000Z",
      updatedAt: "2026-01-01T00:01:00.000Z",
    });
    await expectJsonResponse(missing, 404, { error: "Job not found" });
    await expectJsonResponse(invalid, 400, { error: "Invalid job id" });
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

  it("lists Queue Views through the public scheduler summary API", async () => {
    const scopes: ({ name?: string } | undefined)[] = [];

    const queueViews = [
      {
        name: "send-email",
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
      },
      {
        name: "historical-report",
        hasPersistedJobs: true,
        hasRegisteredWorker: false,
        stats: {
          pending: 0,
          processing: 0,
          completed: 7,
          failed: 1,
          cancelled: 0,
          total: 8,
        },
        worker: null,
      },
    ] satisfies QueueViewSummary[];

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getQueueViewSummaries: async (filter?: { name?: string }) => {
          scopes.push(filter);

          return await Promise.resolve(queueViews);
        },
      }),
    });

    const response = await handleManagementGet(surface, "/api/v1/queue-views");
    expect(scopes).toStrictEqual([undefined]);

    await expectJsonResponse(response, 200, {
      queueViews: [
        {
          name: "send-email",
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
        },
        {
          name: "historical-report",
          hasPersistedJobs: true,
          hasRegisteredWorker: false,
          stats: {
            pending: 0,
            processing: 0,
            completed: 7,
            failed: 1,
            cancelled: 0,
            total: 8,
          },
          worker: null,
        },
      ],
    });
  });

  it("passes the Queue View name filter to core and returns only exact matches", async () => {
    const scopes: ({ name?: string } | undefined)[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getQueueViewSummaries: async (filter?: { name?: string }) => {
          scopes.push(filter);

          return await Promise.resolve([queueSummary("Beta"), queueSummary("beta")]);
        },
      }),
    });

    const response = await handleManagementGet(surface, "/api/v1/queue-views?name=beta");
    await expectJsonResponse(response, 200, { queueViews: [queueSummary("beta")] });
    expect(scopes).toStrictEqual([{ name: "beta" }]);
  });

  it("returns Job statistics through the public scheduler stats API", async () => {
    const calls: ({ name?: string } | undefined)[] = [];

    const stats = {
      pending: 4,
      processing: 3,
      completed: 20,
      failed: 2,
      cancelled: 1,
      total: 30,
      avgTimeToCompletionMs: 456,
    } satisfies QueueStats;

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getQueueStats: async (filter) => {
          calls.push(filter);

          return await Promise.resolve(stats);
        },
      }),
    });

    const response = await handleManagementGet(surface, "/api/v1/jobs/stats?name=send-email");
    const globalResponse = await handleManagementGet(surface, "/api/v1/jobs/stats");

    await expectJsonResponse(response, 200, {
      pending: 4,
      processing: 3,
      completed: 20,
      failed: 2,
      cancelled: 1,
      total: 30,
      avgTimeToCompletionMs: 456,
    });
    await expectJsonResponse(globalResponse, 200, {
      pending: 4,
      processing: 3,
      completed: 20,
      failed: 2,
      cancelled: 1,
      total: 30,
      avgTimeToCompletionMs: 456,
    });
    expect(calls).toStrictEqual([{ name: "send-email" }, undefined]);
  });
});
