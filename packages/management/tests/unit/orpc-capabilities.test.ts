import { describe, expect, vi, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementOptions } from "@/surface";
import {
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

describe("capabilities", () => {
  it("evaluates authorization checks sequentially by default", async () => {
    const checks: string[] = [];
    let active = 0;
    let maximum = 0;

    const surface = createManagementSurface({
      monque: createManagementMonque({}, { mutations: true }),
      authorize: async ({ action }) => {
        checks.push(action);
        active += 1;
        maximum = Math.max(maximum, active);
        await Promise.resolve();
        active -= 1;

        return true;
      },
    });

    const response = await handleManagementGet(surface, "/api/v1/capabilities");

    expect(response.status).toBe(200);
    expect(maximum).toBe(1);
    expect(checks).toStrictEqual([
      "read",
      "cancel",
      "cancelBulk",
      "retry",
      "retryBulk",
      "reschedule",
      "delete",
      "deleteBulk",
    ]);
  });

  it("can evaluate independent capability checks concurrently without sharing request context", async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const checks: string[] = [];

    const surface = createManagementSurface<{ user: string }>({
      monque: createManagementMonque({}, { mutations: true }),
      parallelCapabilityChecks: true,
      authorize: async ({ action, context }) => {
        checks.push(`${context.user}:${action}`);
        await gate.promise;

        return action === (context.user === "alice" ? "read" : "retry");
      },
    });

    const pending = Promise.all([
      handleManagementGet(surface, "/api/v1/capabilities", {
        managementContext: { user: "alice" },
      }),
      handleManagementGet(surface, "/api/v1/capabilities", {
        managementContext: { user: "bob" },
      }),
    ]);

    try {
      await vi.waitFor(() => {
        expect(checks).toHaveLength(16);
      });
    } finally {
      gate.resolve();
    }

    const [aliceResponse, bobResponse] = await pending;
    expect(aliceResponse.status).toBe(200);
    expect(bobResponse.status).toBe(200);
    await expect(aliceResponse.json()).resolves.toMatchObject({
      actions: { read: true, retry: false, delete: false },
    });
    await expect(bobResponse.json()).resolves.toMatchObject({
      actions: { read: false, retry: true, delete: false },
    });
    expect({
      alice: checks.filter((check) => check.startsWith("alice:")).length,
      bob: checks.filter((check) => check.startsWith("bob:")).length,
    }).toStrictEqual({ alice: 8, bob: 8 });
  });

  it("uses adapter-provided request context for action authorization", async () => {
    const authorizedActions = new Set(["read", "retry"]);

    const surface = createManagementSurface<{ role: string }>({
      monque: createManagementMonque({}, { mutations: true }),
      authorize: ({ action, context }) => {
        expect(context).toStrictEqual({ role: "viewer" });

        return authorizedActions.has(action);
      },
    });

    const response = await handleManagementGet(surface, "/api/v1/capabilities", {
      managementContext: { role: "viewer" },
    });

    await expectJsonResponse(response, 200, {
      readOnly: false,
      actions: {
        read: true,
        cancel: false,
        cancelBulk: false,
        retry: true,
        retryBulk: false,
        reschedule: false,
        setJobPriority: false,
        delete: false,
        deleteBulk: false,
        pause: false,
        resume: false,
      },
    });
  });

  it("does not require managementContext when no hooks need it", async () => {
    const surface = createManagementSurface({
      monque: createManagementMonque({}, { mutations: true }),
    });

    const result = await surface.openApiHandler.handle(
      new Request("https://management.example/api/v1/capabilities"),
      {},
    );

    if (!result.matched) {
      throw new Error("Expected oRPC OpenAPI handler to match capabilities route");
    }

    await expectJsonResponse(result.response, 200, {
      readOnly: false,
      actions: {
        read: true,
        cancel: true,
        cancelBulk: true,
        retry: true,
        retryBulk: true,
        reschedule: true,
        setJobPriority: false,
        delete: true,
        deleteBulk: true,
        pause: false,
        resume: false,
      },
    });
  });

  it.each<[string, Partial<ManagementOptions<{ role: string }>>]>([
    ["authorize", { authorize: () => true }],
    ["serializePayload", { serializePayload: async () => await Promise.resolve(null) }],
    [
      "serializePayloadByJobName",
      { serializePayloadByJobName: { mail: async () => await Promise.resolve(null) } },
    ],
  ])("returns a clear error when managementContext is missing for %s", async (_hook, hooks) => {
    const surface = createManagementSurface<{ role: string }>({
      monque: createManagementMonque({}, { mutations: true }),
      ...hooks,
    });

    const result = await surface.openApiHandler.handle(
      new Request("https://management.example/api/v1/capabilities"),
      {},
    );

    if (!result.matched) {
      throw new Error("Expected oRPC OpenAPI handler to match capabilities route");
    }

    await expectJsonResponse(result.response, 500, {
      error:
        "Missing managementContext in openApiHandler.handle() context; managementContext is required for authorize/serializePayload hooks.",
    });
  });
});
