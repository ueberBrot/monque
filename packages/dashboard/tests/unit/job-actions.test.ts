import type { JobDto } from "@monque/management/contract";
import { describe, expect, it, vi } from "vite-plus/test";

import { jobActionMutationOptions } from "@/features/jobs/job-action-mutation";
import { getActionSuccessFeedback } from "@/features/jobs/job-actions";
import { createDashboardManagementApi } from "@/management-client";
import { createDashboardQueryClient } from "@/query-client";

import { rpcResponse, rpcInput } from "../setup/rpc";

describe(jobActionMutationOptions, () => {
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
      firstError: { message: "Changed", response: { status: 409 } },
      authorizationChanged: true,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(client.getQueryState(capabilities.queryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(health.queryKey)?.isInvalidated).toBe(false);
    client.clear();
  });
});

describe(getActionSuccessFeedback, () => {
  it.each([
    ["delete", 1, "Job deleted", "1 job deleted permanently."],
    ["delete", 2, "Jobs deleted", "2 jobs deleted permanently."],
  ] as const)("counts the jobs: %s of %i", (action, count, title, description) => {
    expect(getActionSuccessFeedback(action, count)).toStrictEqual({ title, description });
  });
});
