import { describe, expect, vi, it } from "vite-plus/test";

import { createManagementHandler } from "@/index";
import { createManagementMonque, handleManagementGet } from "@tests/unit/management-test-utils";

describe("capabilities", () => {
  it("evaluates one authorization check at a time by default", async () => {
    const checks: string[] = [];
    let active = 0;
    let maximum = 0;

    const handle = createManagementHandler({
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

    const response = await handleManagementGet(handle, "/api/v1/capabilities");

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

  it("evaluates the checks of each request at the same time on request", async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const checks: string[] = [];

    const handle = createManagementHandler<{ user: string }>({
      monque: createManagementMonque({}, { mutations: true }),
      parallelCapabilityChecks: true,
      authorize: async ({ action, context }) => {
        checks.push(`${context.user}:${action}`);
        await gate.promise;

        return action === (context.user === "alice" ? "read" : "retry");
      },
    });

    const pending = Promise.all(
      ["alice", "bob"].map(
        async (user) =>
          await handle(new Request("https://management.example/api/v1/capabilities"), {
            context: { user },
          }),
      ),
    );

    try {
      await vi.waitFor(() => {
        expect(checks).toHaveLength(16);
      });
    } finally {
      gate.resolve();
    }

    const [aliceResponse, bobResponse] = await pending;
    await expect(aliceResponse?.json()).resolves.toMatchObject({
      actions: { read: true, retry: false, delete: false },
    });
    await expect(bobResponse?.json()).resolves.toMatchObject({
      actions: { read: false, retry: true, delete: false },
    });
  });
});
