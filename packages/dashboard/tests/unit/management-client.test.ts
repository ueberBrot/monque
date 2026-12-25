import { describe, expect, it } from "vite-plus/test";

import { createDashboardManagementApi } from "@/management-client";

import { rpcResponse } from "../setup/rpc";

describe(createDashboardManagementApi, () => {
  it("appends RPC beneath a custom mount and preserves URL search parameters", async () => {
    let url: URL | undefined;

    const api = createDashboardManagementApi({
      apiBaseUrl: "/custom/management/?tenant=one",
      origin: "https://dashboard.example",
      fetch: async (request) => {
        url = new URL(request instanceof Request ? request.url : String(request));

        return await Promise.resolve(rpcResponse({ status: "ok", scheduler: { running: true } }));
      },
    });

    await api.client.health();
    expect(url?.pathname).toBe("/custom/management/rpc/health");
    expect(url?.searchParams.get("tenant")).toBe("one");
  });

  it.each([
    ['{"error":"Sign in again"}', { message: "Sign in again" }],
    ["{", {}],
  ])("keeps the status that a host sends with the JSON body %s", async (body, failure) => {
    const api = createDashboardManagementApi({
      apiBaseUrl: "/custom/management",
      origin: "https://dashboard.example",
      fetch: async () =>
        await Promise.resolve(
          new Response(body, { status: 401, headers: { "content-type": "application/json" } }),
        ),
    });

    await expect(api.client.health()).rejects.toMatchObject({
      ...failure,
      response: { status: 401 },
    });
  });

  it("includes browser credentials by default on Management API requests", async () => {
    let capturedCredentials: RequestCredentials | undefined;

    const managementApi = createDashboardManagementApi({
      apiBaseUrl: "/api/management",
      fetch: async (_request, init) => {
        capturedCredentials = init?.credentials;

        return await Promise.resolve(
          rpcResponse(
            { status: "ok", scheduler: { running: true } },
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
        );
      },
      origin: "https://dashboard.example",
    });

    await managementApi.client.health();
    expect(capturedCredentials).toBe("include");
  });
});
