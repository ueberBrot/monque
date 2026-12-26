import { setTimeout as delay } from "node:timers/promises";
import { JobStateError } from "@monque/core";
import type { BulkOperationResult, JobSelector, PersistedJob } from "@monque/core";
import { ORPCError } from "@orpc/server";
import { vi, describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementMonque } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  getManagementJobById,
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
  it.each([
    {
      action: { action: "reschedule", nextRunAt: "2027-01-01T00:00:00.000Z" },
      method: "rescheduleJob",
      argument: new Date("2027-01-01T00:00:00.000Z"),
    },
    { action: { action: "priority", priority: -12 }, method: "setJobPriority", argument: -12 },
  ] as const)(
    "runs $method once with its value when a selected ID repeats",
    async ({ action, argument, method }) => {
      const { job, id } = createSelected();

      const mutate = vi
        .fn<(...args: readonly unknown[]) => Promise<PersistedJob>>()
        .mockResolvedValue(job);

      const surface = createManagementSurface({
        monque: createManagementMonque({ getJob: getManagementJobById(job), [method]: mutate }),
      });

      const response = await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
        ...action,
        ids: [id, id.toUpperCase(), id],
      });

      await expectJsonResponse(response, 200, { count: 1, errors: [] });
      expect(mutate).toHaveBeenCalledExactlyOnceWith(id, argument);
    },
  );

  it("runs five selected jobs at the same time and does not wait for a slow one", async () => {
    const jobs = Array.from({ length: 12 }, () => createManagementJob());
    const [slowId, ...otherIds] = jobs.map((job) => job._id.toHexString());
    const othersDone: PromiseWithResolvers<void> = Promise.withResolvers();
    const done: string[] = [];
    let active = 0;
    let maximum = 0;

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJob: async (id) => await Promise.resolve(jobs.find((job) => job._id.equals(id)) ?? null),
        retryJob: async (id) => {
          active += 1;
          maximum = Math.max(active, maximum);
          await (id === slowId ? othersDone.promise : delay(1));
          active -= 1;
          done.push(id);

          if (done.length === otherIds.length) {
            othersDone.resolve();
          }

          return createManagementJob();
        },
        retryJobs: vi.fn<NonNullable<ManagementMonque["retryJobs"]>>(),
      }),
    });

    const response = await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
      action: "retry",
      ids: [slowId, ...otherIds],
    });

    await expectJsonResponse(response, 200, { count: 12, errors: [] });
    expect(maximum).toBe(5);
    expect(done.at(-1)).toBe(slowId);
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
    const broken = createSelected();
    const limited = createSelected();
    const missing = createManagementJob()._id.toHexString();
    const jobs = [denied, claimed, removed, broken, limited, allowed];
    const authorizations: unknown[] = [];

    const failures = new Map([
      [claimed.id, new JobStateError("Job was claimed", claimed.id, "processing", "retry")],
      [broken.id, new Error("private diagnostic")],
      [limited.id, new ORPCError("QUOTA_REACHED", { message: "Quota reached" })],
    ]);

    const retryJob = vi.fn<NonNullable<ManagementMonque["retryJob"]>>(async (id) => {
      const failure = failures.get(id);

      if (failure) {
        throw failure;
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
    const ids = [missing, ...jobs.map(({ id }) => id)];

    const response = await handleManagementPost(
      surface,
      "/api/v1/jobs/actions/selected",
      { action: "retry", ids },
      { managementContext: context },
    );

    await expectJsonResponse(response, 200, {
      count: 1,
      errors: [
        { jobId: missing, status: 404, error: "Job not found" },
        { jobId: denied.id, status: 403, error: "Action denied" },
        { jobId: claimed.id, status: 409, error: "Job was claimed" },
        { jobId: removed.id, status: 404, error: "Job not found" },
        { jobId: broken.id, status: 500, error: "Job action failed" },
        { jobId: limited.id, status: 400, error: "Quota reached" },
      ],
    });
    expect(retryJob.mock.calls.map(([id]) => id)).not.toContain(denied.id);
    expect(authorizations).toStrictEqual([
      { action: "retryBulk", context, ids },
      { action: "retry", context },
      ...jobs.map(({ job }) => ({ action: "retry", context, job })),
    ]);
  });

  it.each([
    { ids: [] },
    { ids: Array.from({ length: 101 }, () => "507f1f77bcf86cd799439011") },
    { ids: ["507f1f77bcf86cd799439011", null] },
    { ids: ["507f1f77bcf86cd799439011"], name: "send-email" },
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
