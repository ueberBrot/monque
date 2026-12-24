// @vitest-environment jsdom
import type { JobDto } from "@monque/management/contract";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { rpcResponse } from "../../../../packages/dashboard/tests/setup/rpc";
import { createDashboardHarness } from "../setup/dashboard-harness.js";

const createJob = (id: string): JobDto => ({
  id,
  name: "send-email",
  status: "pending",
  priority: 0,
  payload: {},
  nextRunAt: "2026-06-03T12:00:00.000Z",
  lockedAt: null,
  claimedBy: null,
  lastHeartbeat: null,
  failCount: 0,
  failureReason: null,
  createdAt: "2026-06-03T11:45:00.000Z",
  updatedAt: "2026-06-03T11:55:00.000Z",
});

const checkedStates = () =>
  screen
    .getAllByRole("checkbox", { name: /^Select /u })
    .map((box) => [box.getAttribute("aria-label"), box.getAttribute("aria-checked")]);

describe("Jobs selection", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows a new row as not selected without a React or Base UI error", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue();
    let jobs = [createJob("first")];

    const { render } = createDashboardHarness("/jobs", {
      history: "memory",
      fetch: async (input, init) => {
        const { pathname } = new URL(new Request(input, init).url);

        return await Promise.resolve(
          rpcResponse(
            pathname === "/api/rpc/capabilities"
              ? { readOnly: false, actions: { read: true } }
              : { jobs, cursor: null, hasNextPage: false, hasPreviousPage: false },
          ),
        );
      },
    });

    render();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select job row send-email first" }),
    );

    jobs = [createJob("first"), createJob("second")];
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await screen.findByRole("checkbox", { name: "Select job row send-email second" });
    expect(checkedStates()).toStrictEqual([
      ["Select all jobs on this page", "mixed"],
      ["Select job row send-email first", "true"],
      ["Select job row send-email second", "false"],
    ]);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all jobs on this page" }));
    expect(checkedStates()).toStrictEqual([
      ["Select all jobs on this page", "true"],
      ["Select job row send-email first", "true"],
      ["Select job row send-email second", "true"],
    ]);
    expect(consoleError.mock.calls).toStrictEqual([]);
  });
});
