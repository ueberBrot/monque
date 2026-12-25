import { setTimeout as delay } from "node:timers/promises";
import { JobStateError } from "@monque/core";
import type { BulkOperationResult, JobSelector, PersistedJob } from "@monque/core";
import { vi, describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementMonque } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
  handleManagementPost,
} from "@tests/unit/management-test-utils";

interface Selected {
  readonly job: PersistedJob;
  readonly id: string;
}

const createSelected = (): Selected => {
  const job = createManagementJob({ status: "failed" });

  return { job, id: job._id.toHexString() };
};

describe("bulk job actions", () => {
  it("changes the priority of a selected job once when its ID repeats", async () => {
    const selected = createManagementJob({ priority: 3 });
    const other = createManagementJob({ priority: 7 });
    const jobs = [selected, other];
    const changes: { id: string; priority: number }[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJob: async (id) =>
          await Promise.resolve(jobs.find((job) => job._id.toHexString() === id) ?? null),
        setJobPriority: async (id, priority) => {
          changes.push({ id, priority });
          const selectedJob = jobs.find((candidate) => candidate._id.toHexString() === id);

          if (!selectedJob) {
            return await Promise.resolve(null);
          }

          selectedJob.priority = priority;

          return await Promise.resolve(selectedJob);
        },
      }),
    });

    const id = selected._id.toHexString();

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
      action: "priority",
      ids: [id, id.toUpperCase(), id],
      priority: -12,
    });

    await expectJsonResponse(response, 200, { count: 1, errors: [] });
    expect(changes).toStrictEqual([{ id, priority: -12 }]);
    const selectedRead = await handleManagementGet(surface, `/api/v1/jobs/${id}`);
    await expect(selectedRead.json()).resolves.toMatchObject({ priority: -12 });
    const otherRead = await handleManagementGet(surface, `/api/v1/jobs/${other._id.toHexString()}`);
    await expect(otherRead.json()).resolves.toMatchObject({ priority: 7 });
  });

  it("starts waiting jobs while one selected job is slow", async () => {
    const jobs = Array.from({ length: 8 }, () => createManagementJob({ status: "failed" }));
    const ids = jobs.map((job) => job._id.toHexString());
    const slow: PromiseWithResolvers<void> = Promise.withResolvers();
    const started: string[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque(
        {
          getJob: async (id) =>
            await Promise.resolve(jobs.find((job) => job._id.toHexString() === id) ?? null),
          retryJob: async (id) => {
            started.push(id);

            if (id === ids[0]) {
              await slow.promise;
            }

            return createManagementJob({ status: "pending" });
          },
        },
        { mutations: true },
      ),
    });

    const request = handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
      action: "retry",
      ids,
    });

    try {
      await expect.poll(() => started.length, { timeout: 200 }).toBe(8);
    } finally {
      slow.resolve();
      await request;
    }

    const response1 = await request;
    await expect(response1.json()).resolves.toMatchObject({ count: 8, errors: [] });
  });

  it("starts no more selected jobs after the client aborted the request", async () => {
    const jobs = Array.from({ length: 8 }, () => createManagementJob({ status: "failed" }));
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    const client = new AbortController();
    const started: string[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque(
        {
          getJob: async (id) =>
            await Promise.resolve(jobs.find((job) => job._id.toHexString() === id) ?? null),
          retryJob: async (id) => {
            started.push(id);
            await release.promise;

            return createManagementJob({ status: "pending" });
          },
        },
        { mutations: true },
      ),
    });

    const response = surface.openApiHandler.handle(
      new Request("http://localhost/api/v1/jobs/actions/selected", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "retry", ids: jobs.map((job) => job._id.toHexString()) }),
        signal: client.signal,
      }),
      { context: {} },
    );

    await expect.poll(() => started.length).toBe(5);
    client.abort();
    release.resolve();
    await Promise.allSettled([response]);
    await delay(20);

    expect(started).toHaveLength(5);
  });

  it("authorizes each selected job and reports each failure without touching other jobs", async () => {
    const allowed = createSelected();
    const denied = createSelected();
    const claimed = createSelected();
    const removed = createSelected();
    const missing = createManagementJob()._id.toHexString();
    const jobs = [allowed, denied, claimed, removed];
    const authorizations: unknown[] = [];

    const retryJob = vi.fn<NonNullable<ManagementMonque["retryJob"]>>(async (id) => {
      if (id === claimed.id) {
        throw new JobStateError("Job was claimed", id, "processing", "retry");
      }

      return await Promise.resolve(id === removed.id ? null : allowed.job);
    });

    const surface = createManagementSurface({
      monque: createManagementMonque(
        {
          getJob: async (id) =>
            await Promise.resolve(jobs.find((entry) => entry.id === id)?.job ?? null),
          retryJob,
        },
        { mutations: true },
      ),
      authorize: (input) => {
        authorizations.push(input);

        return input.job !== denied.job;
      },
      serializePayload: () => {
        throw new Error("Bulk actions do not return payloads");
      },
    });

    const context = { user: "operator" };
    const ids = [...jobs.map(({ id }) => id), missing];

    const response = await handleManagementPost(
      surface,
      "/api/v1/jobs/actions/selected",
      { action: "retry", ids: [...ids, allowed.id] },
      { managementContext: context },
    );

    await expectJsonResponse(response, 200, {
      count: 1,
      errors: [
        { jobId: denied.id, status: 403, error: "Action denied" },
        { jobId: claimed.id, status: 409, error: "Job was claimed" },
        { jobId: removed.id, status: 404, error: "Job not found" },
        { jobId: missing, status: 404, error: "Job not found" },
      ],
    });
    expect(retryJob.mock.calls).toStrictEqual([[allowed.id], [claimed.id], [removed.id]]);
    expect(authorizations).toStrictEqual([
      { action: "retryBulk", context, ids },
      ...jobs.map(({ job }) => ({ action: "retry", context, job })),
    ]);
  });

  it.each([
    { action: "cancel" },
    { action: "retry" },
    { action: "delete" },
    { action: "reschedule", nextRunAt: "2027-01-01T00:00:00.000Z" },
    { action: "priority", priority: 8 },
  ])("runs at most five selected jobs at the same time for %j", async (action) => {
    const jobs = Array.from({ length: 12 }, () => createManagementJob());
    let active = 0;
    let maximum = 0;
    const changed: string[] = [];

    const mutate = async (id: string) => {
      active += 1;
      maximum = Math.max(active, maximum);
      await delay(2);
      active -= 1;
      changed.push(id);

      return createManagementJob();
    };

    const surface = createManagementSurface({
      monque: createManagementMonque(
        {
          getJob: async (id) =>
            await Promise.resolve(jobs.find((job) => job._id.toHexString() === id) ?? null),
          cancelJob: mutate,
          retryJob: mutate,
          rescheduleJob: mutate,
          setJobPriority: mutate,
          deleteJob: async (id) => {
            await mutate(id);

            return true;
          },
        },
        { mutations: true },
      ),
    });

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
      ...action,
      ids: jobs.map((job) => job._id.toHexString()),
    });

    await expectJsonResponse(response, 200, { count: 12, errors: [] });
    expect(maximum).toBe(5);
    expect(changed).toHaveLength(12);
  });

  it.each([
    { ids: [] },
    { ids: Array.from({ length: 101 }, () => "507f1f77bcf86cd799439011") },
    { ids: ["507f1f77bcf86cd799439011", null] },
    { ids: ["507f1f77bcf86cd799439011"], name: "send-email" },
    { ids: ["507f1f77bcf86cd799439011"], selector: { status: "pending" } },
    { ids: ["507f1f77bcf86cd799439011"], priority: undefined },
    { ids: ["507f1f77bcf86cd799439011"], priority: 0.5 },
  ])("rejects the selection %j before authorization", async (body) => {
    const authorize = vi.fn<() => boolean>(() => true);

    const surface = createManagementSurface({
      monque: createManagementMonque({
        setJobPriority: vi.fn<NonNullable<ManagementMonque["setJobPriority"]>>(),
      }),
      authorize,
    });

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
      action: "priority",
      priority: 0,
      ...body,
    });

    await expectJsonResponse(response, 400, { error: "Input validation failed" });
    expect(authorize).not.toHaveBeenCalled();
  });

  it.each([
    ["cancel", "cancelJobs"],
    ["retry", "retryJobs"],
    ["delete", "deleteJobs"],
  ] as const)("%ss the jobs of a selector and returns each failure", async (route, method) => {
    const run = vi
      .fn<(selector: JobSelector) => Promise<BulkOperationResult>>()
      .mockResolvedValue({ count: 1, errors: [{ jobId: "job-1", error: "still processing" }] });

    const surface = createManagementSurface({
      monque: createManagementMonque({ [method]: run }),
    });

    const response = await handleManagementPost(surface, `/api/v1/jobs/actions/${route}`, {
      status: ["completed", "cancelled"],
    });

    await expectJsonResponse(response, 200, {
      count: 1,
      errors: [{ jobId: "job-1", error: "still processing" }],
    });
    expect(run).toHaveBeenCalledExactlyOnceWith({ status: ["completed", "cancelled"] });
  });

  it.each([
    [],
    {},
    { name: undefined },
    { status: [] },
    { createdBefore: "February 1, 2026 10:30:00" },
    { olderThen: "2026-02-01T10:30:00.000Z" },
  ])("rejects the selector %j before the mutation", async (selector) => {
    const cancelJobs = vi.fn<NonNullable<ManagementMonque["cancelJobs"]>>();
    const surface = createManagementSurface({ monque: createManagementMonque({ cancelJobs }) });

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/cancel", selector);

    await expectJsonResponse(response, 400, { error: "Input validation failed" });
    expect(cancelJobs).not.toHaveBeenCalled();
  });

  it.each([
    [
      new JobStateError("Cannot cancel selected jobs", "bulk", "processing", "cancel"),
      409,
      "Cannot cancel selected jobs",
    ],
    [new Error("Database unavailable"), 500, "Internal server error"],
  ])("answers the scheduler failure %s with %i", async (failure, status, error) => {
    const surface = createManagementSurface({
      monque: createManagementMonque({
        cancelJobs: vi.fn<NonNullable<ManagementMonque["cancelJobs"]>>().mockRejectedValue(failure),
      }),
    });

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/cancel", {
      name: "mail",
    });

    await expectJsonResponse(response, status, { error });
  });
});
