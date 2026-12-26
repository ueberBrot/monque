// @vitest-environment jsdom
import { createMockManagementFetch } from "@dashboard-dev/mock/management-server";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { renderDashboardRoute } from "../../../../packages/dashboard/tests/setup/render-route";
import { rpcInput } from "../../../../packages/dashboard/tests/setup/rpc";

const readSetting = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

describe("Queue View route", () => {
  it("shows the worker settings from one read of the queue and its job summaries", async () => {
    const requests: unknown[] = [];
    const mock = createMockManagementFetch({ scenarioId: "pending-jobs" });

    await renderDashboardRoute({
      path: "/queue-views/send-email",
      apiBaseUrl: "/api",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const data = await rpcInput(request);
        requests.push([new URL(request.url).pathname, data?.view]);

        return await mock(request);
      },
    });
    await screen.findByRole("heading", { name: "Filtered jobs" });
    expect(
      ["Attempt limit", "Base retry delay", "Payload validation"].map(readSetting),
    ).toStrictEqual(["3", "1000 ms", "Not configured"]);
    expect(requests).toHaveLength(4);
    expect(requests).toStrictEqual(
      expect.arrayContaining([
        ["/api/rpc/queueViews", undefined],
        ["/api/rpc/jobs", "summary"],
        ["/api/rpc/capabilities", undefined],
        ["/api/rpc/processingState", undefined],
      ]),
    );
  });

  it("offers another page only while more jobs exist", async () => {
    await renderDashboardRoute({
      path: "/queue-views/send-email?limit=4",
      apiBaseUrl: "/api",
      fetch: createMockManagementFetch(),
    });
    fireEvent.click(await screen.findByRole("link", { name: "Next page" }));
    await screen.findByRole("link", { name: "Back to first page" });
    expect(screen.getByText("4 jobs on this page")).toBeInstanceOf(HTMLElement);
    expect(screen.queryByRole("link", { name: "Next page" })).toBeNull();
  });
});
