import type { JobDto, JobListQueryDto } from "@monque/management/contract";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createDashboardManagementApi } from "@/management-client";

import { createMockManagementFetch } from "../../src/mock/management-server.js";
import type { DashboardDevScenarioId } from "../../src/mock/scenario-catalog.js";

const createClient = (scenarioId: DashboardDevScenarioId = "pending-jobs") =>
  createDashboardManagementApi({
    apiBaseUrl: "/api",
    origin: "https://dashboard.test",
    fetch: createMockManagementFetch({ scenarioId }),
  }).client;

const findJob = async (
  client: ReturnType<typeof createClient>,
  query: JobListQueryDto = {},
): Promise<JobDto> => {
  const { jobs } = await client.jobs(query);
  const [job] = jobs;

  if (!job) {
    throw new Error("The scenario has no such job");
  }

  return job;
};

const toCursor = (value: string) => Buffer.from(value).toString("base64url");

describe("mock Management API", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["unauthorized", "UNAUTHORIZED"],
    ["forbidden", "FORBIDDEN"],
    ["api-error", "INTERNAL_SERVER_ERROR"],
  ] as const)("fails every request of the scenario %s with %s", async (scenarioId, code) => {
    await expect(createClient(scenarioId).queueViews()).rejects.toMatchObject({ code });
  });

  it.each([
    ["read-only", "FORBIDDEN"],
    ["mutation-conflict", "CONFLICT"],
  ] as const)("fails only actions of the scenario %s with %s", async (scenarioId, code) => {
    const client = createClient(scenarioId);
    const job = await findJob(client);

    await expect(client.deleteJob({ params: { id: job.id } })).rejects.toMatchObject({ code });
    await expect(client.deleteJobs({ name: job.name })).rejects.toMatchObject({ code });
    await expect(client.job({ params: { id: job.id } })).resolves.toStrictEqual(job);
  });

  it("keeps the changes of one server and does not share them with another", async () => {
    const client = createClient();
    const job = await findJob(client, { status: "pending" });
    const params = { id: job.id };
    const before = await client.jobStats({ name: job.name });

    await expect(
      client.rescheduleJob({ params, body: { nextRunAt: "2035-01-01T00:00:00Z" } }),
    ).resolves.toMatchObject({ nextRunAt: "2035-01-01T00:00:00.000Z" });
    await client.cancelJob({ params });
    const after = await client.jobStats({ name: job.name });

    expect(after.pending).toBe(before.pending - 1);
    await expect(client.job({ params })).resolves.toMatchObject({ status: "cancelled" });
    await expect(client.setJobPriority({ params, body: { priority: 1 } })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(createClient().job({ params })).resolves.toStrictEqual(job);
  });

  it("resets a retried job and runs it now", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2035-10-01T12:00:00.000Z") });
    const client = createClient("failed-jobs");
    const job = await findJob(client, { status: "failed" });

    await expect(client.retryJob({ params: { id: job.id } })).resolves.toMatchObject({
      status: "pending",
      failCount: 0,
      failureReason: null,
      nextRunAt: "2035-10-01T12:00:00.000Z",
    });
  });

  it("removes a Queue View without a worker after its last job is deleted", async () => {
    const client = createClient();
    await client.deleteJobs({ name: "dispatch-webhook" });
    await client.deleteJobs({ name: "send-email" });
    const { queueViews } = await client.queueViews();

    expect(queueViews.map(({ name, hasPersistedJobs }) => [name, hasPersistedJobs])).toStrictEqual([
      ["send-email", false],
      ["sync-billing", true],
    ]);
  });

  it("runs an action once per job and reports each failure", async () => {
    const client = createClient();
    const { id } = await findJob(client, { status: "pending" });
    const completed = await findJob(client, { status: "completed" });

    await expect(
      client.selectedJobActions({ action: "cancel", ids: [id, "missing-job", completed.id, id] }),
    ).resolves.toStrictEqual({
      count: 1,
      errors: [
        { jobId: "missing-job", error: "Job not found", status: 404 },
        {
          jobId: completed.id,
          error: "Job state changed before the mutation completed.",
          status: 409,
        },
      ],
    });
    await expect(client.deleteJob({ params: { id: "missing-job" } })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it.each([
    { sortBy: "identifier", sortDirection: "asc" },
    { sortBy: "nextRunAt", sortDirection: "desc" },
  ] as const)(
    "continues after the last job of a deleted page ($sortBy $sortDirection)",
    async (sort) => {
      const client = createClient();
      // Equal dates make the ID decide the order.
      const { jobs: pending } = await client.jobs({ status: "pending" });
      await client.selectedJobActions({
        action: "reschedule",
        ids: pending.map((job) => job.id),
        nextRunAt: "2035-01-01T00:00:00Z",
      });
      const all = await client.jobs(sort);
      const first = await client.jobs({ ...sort, limit: "3" });
      await client.selectedJobActions({ action: "delete", ids: first.jobs.map((job) => job.id) });
      const second = await client.jobs({ ...sort, cursor: first.cursor ?? "" });

      expect(second.jobs).toStrictEqual(all.jobs.slice(3));
      expect(second).toMatchObject({ hasPreviousPage: true, hasNextPage: false });
    },
  );

  it.each([
    ["a cursor without JSON", { cursor: "garbage" }],
    [
      "a cursor of another sort",
      { cursor: toCursor('{"id":"1","value":"1","sortBy":"identifier","sortDirection":"asc"}') },
    ],
    ["a limit of zero", { limit: "0" }],
  ])("rejects %s", async (_, query) => {
    await expect(createClient().jobs(query)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
