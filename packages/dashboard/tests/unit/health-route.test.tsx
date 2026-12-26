// @vitest-environment jsdom
import { act, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { createDashboardQueryClient } from "@/query-client";

import { renderDashboardRoute } from "../setup/render-route";
import { rpcResponse } from "../setup/rpc";

const answers = new Map<string, object>([
  ["/rpc/health", { scheduler: { running: true } }],
  ["/rpc/capabilities", { readOnly: false, actions: { read: true, pause: true, resume: true } }],
  ["/rpc/processingState", { paused: false, globallyPaused: false, instanceId: "scheduler-1" }],
]);

const renderHealth = async (failures: Record<string, number>) => {
  const queryClient = createDashboardQueryClient();

  await renderDashboardRoute({
    queryClient,
    path: "/health",
    fetch: async (input, init) => {
      const { pathname } = new URL(new Request(input, init).url);
      const status = failures[pathname];

      return await Promise.resolve(
        status === undefined
          ? rpcResponse(answers.get(pathname))
          : rpcResponse({ error: `Failed with ${status}` }, { status }),
      );
    },
  });

  return queryClient;
};

/** Opens the page, then refreshes it while the given operations fail with a status. */
const refreshWithFailures = async (failures: Record<string, number>) => {
  const current: Record<string, number> = {};
  const queryClient = await renderHealth(current);
  await screen.findByRole("button", { name: "Pause instance" });
  Object.assign(current, failures);
  await act(async () => {
    await queryClient.refetchQueries();
  });
};

describe("Health route", () => {
  it.each(["/rpc/health", "/rpc/capabilities"])(
    "keeps the loaded data and the pause button when a refresh of %s fails",
    async (operation) => {
      await refreshWithFailures({ [operation]: 500 });

      await expect(
        screen.findByRole("heading", { name: "Health could not be refreshed" }),
      ).resolves.toBeInstanceOf(HTMLElement);
      expect(screen.getByRole("button", { name: "Retry" })).toBeInstanceOf(HTMLElement);
      expect(screen.getByRole("heading", { name: "Scheduler running" })).toBeInstanceOf(
        HTMLElement,
      );
      expect(screen.getByRole("button", { name: "Pause instance" })).toBeInstanceOf(HTMLElement);
      expect(screen.queryByText("Management API reachable")).toBeNull();
    },
  );

  it("hides the loaded data when the host denies access and the other request fails", async () => {
    await refreshWithFailures({ "/rpc/health": 500, "/rpc/capabilities": 403 });

    await expect(screen.findByRole("heading", { name: "Access denied" })).resolves.toBeInstanceOf(
      HTMLElement,
    );
    expect(screen.queryByRole("button", { name: "Pause instance" })).toBeNull();
  });

  it("asks to sign in when the other first request fails", async () => {
    await renderHealth({ "/rpc/health": 500, "/rpc/capabilities": 401 });

    await expect(
      screen.findByRole("heading", { name: "Sign in required" }),
    ).resolves.toBeInstanceOf(HTMLElement);
  });
});
