// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { createJobDetail } from "../setup/job-detail";
import { renderDashboardRoute } from "../setup/render-route";
import { rpcResponse } from "../setup/rpc";

const checkedStates = () =>
  screen
    .getAllByRole("checkbox", { name: /^Select /u })
    .map((box) => [box.getAttribute("aria-label"), box.getAttribute("aria-checked")]);

describe("Jobs selection", () => {
  it("shows a new row as not selected without a React or Base UI error", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue();
    let jobs = [createJobDetail({ id: "first" })];

    await renderDashboardRoute({
      path: "/jobs",
      fetch: async (input, init) => {
        const { pathname } = new URL(new Request(input, init).url);

        return await Promise.resolve(
          rpcResponse(
            pathname === "/rpc/capabilities"
              ? { readOnly: false, actions: { read: true } }
              : { jobs, cursor: null, hasNextPage: false, hasPreviousPage: false },
          ),
        );
      },
    });

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select job row send-email first" }),
    );

    jobs = [createJobDetail({ id: "first" }), createJobDetail({ id: "second" })];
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
