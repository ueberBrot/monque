import type { JobDto } from "@monque/management/contract";
import { describe, expect, it, vi } from "vite-plus/test";

import { jobActionMutationOptions } from "@/features/jobs/job-action-mutation";
import { getActionSuccessFeedback, runJobActions } from "@/features/jobs/job-actions";
import { createDashboardManagementApi } from "@/management-client";
import { createDashboardQueryClient } from "@/query-client";

import { rpcResponse, rpcInput } from "../setup/rpc";

describe(runJobActions, () => {
  it("stores the returned job after a single selected job is retried", async () => {
    const job: JobDto = {
      id: "000000000000000000000001",
      name: "email",
      status: "pending",
      priority: 0,
      payload: { recipient: "person@example.test" },
      nextRunAt: "2026-09-19T12:00:00.000Z",
      createdAt: "2026-09-19T11:00:00.000Z",
      updatedAt: "2026-09-19T12:00:00.000Z",
      lockedAt: null,
      claimedBy: null,
      lastHeartbeat: null,
      failCount: 0,
      failureReason: null,
    };

    const api = createDashboardManagementApi({
      apiBaseUrl: "/",
      origin: "https://dashboard.test",
      fetch: async () => await Promise.resolve(rpcResponse(job)),
    });

    const client = createDashboardQueryClient();
    const mutation = client.getMutationCache().build(client, jobActionMutationOptions(api, client));
    await expect(mutation.execute({ action: "retry", jobIds: [job.id] })).resolves.toMatchObject({
      count: 1,
      jobs: [job],
    });
    expect(
      client.getQueryData(api.orpc.job.queryKey({ input: { params: { id: job.id } } })),
    ).toStrictEqual(job);
    client.clear();
  });

  it("sends selected ids in one request and preserves failure selection order", async () => {
    const ids = [
      "000000000000000000000001",
      "000000000000000000000002",
      "000000000000000000000003",
    ];

    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(new URL(request.url).pathname).toBe("/rpc/selectedJobActions");
      await expect(rpcInput(request)).resolves.toStrictEqual({ action: "retry", ids });

      return rpcResponse({
        count: 1,
        errors: [
          { jobId: ids[2], error: "Denied", status: 403 },
          { jobId: ids[1], error: "Changed", status: 409 },
        ],
      });
    });

    const api = createDashboardManagementApi({
      apiBaseUrl: "/",
      origin: "https://dashboard.test",
      fetch,
    });

    const client = createDashboardQueryClient();
    const capabilities = api.orpc.capabilities.queryOptions();
    const health = api.orpc.health.queryOptions();
    client.getQueryCache().build(client, capabilities);
    client.getQueryCache().build(client, health);
    const mutation = client.getMutationCache().build(client, jobActionMutationOptions(api, client));
    await expect(mutation.execute({ action: "retry", jobIds: ids })).resolves.toMatchObject({
      count: 1,
      failed: [ids[1], ids[2]],
      firstError: { code: "CONFLICT" },
      authorizationChanged: true,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(client.getQueryState(capabilities.queryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(health.queryKey)?.isInvalidated).toBe(false);
    client.clear();
  });

  it("changes selected priorities in one request and preserves failed IDs", async () => {
    const ids = ["000000000000000000000001", "000000000000000000000002"];

    const api = createDashboardManagementApi({
      apiBaseUrl: "/",
      origin: "https://dashboard.test",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/rpc/selectedJobActions");
        await expect(rpcInput(request)).resolves.toStrictEqual({
          ids,
          action: "priority",
          priority: -8,
        });

        return rpcResponse({
          count: 1,
          errors: [{ jobId: ids[1], error: "Job is processing", status: 409 }],
        });
      },
    });

    await expect(
      runJobActions(api, { action: "priority", jobIds: ids, priority: -8 }),
    ).resolves.toMatchObject({
      count: 1,
      failed: [ids[1]],
      firstError: { code: "CONFLICT", message: "Job is processing" },
    });
  });

  it("returns an empty result without issuing requests when nothing is selected", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();

    const api = createDashboardManagementApi({
      apiBaseUrl: "/",
      origin: "https://dashboard.test",
      fetch,
    });

    await expect(runJobActions(api, { action: "delete", jobIds: [] })).resolves.toStrictEqual({
      action: "delete",
      count: 0,
      jobs: [],
      failed: [],
      firstError: null,
      authorizationChanged: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe(getActionSuccessFeedback, () => {
  it.each([
    ["cancel", 1, "Job cancelled", "1 job will not run."],
    ["cancel", 2, "Jobs cancelled", "2 jobs will not run."],
    ["retry", 1, "Job retried", "1 job will run again."],
    ["retry", 2, "Jobs retried", "2 jobs will run again."],
    ["reschedule", 1, "Job rescheduled", "Set a new run time for 1 job."],
    ["reschedule", 2, "Jobs rescheduled", "Set a new run time for 2 jobs."],
    ["priority", 1, "Job priority changed", "Set a new priority for 1 job."],
    ["priority", 2, "Job priorities changed", "Set a new priority for 2 jobs."],
    ["delete", 1, "Job deleted", "1 job deleted permanently."],
    ["delete", 2, "Jobs deleted", "2 jobs deleted permanently."],
  ] as const)("describes %s of %i", (action, count, title, description) => {
    expect(getActionSuccessFeedback(action, count)).toStrictEqual({ title, description });
  });
});
