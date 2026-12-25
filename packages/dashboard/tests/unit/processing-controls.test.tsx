// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ProcessingControls } from "@/components/processing-controls";
import { createDashboardManagementApi } from "@/management-client";
import { createDashboardQueryClient } from "@/query-client";

import { rpcResponse, rpcInput } from "../setup/rpc";

const renderControls = (
  options: {
    readOnly?: boolean;
    globallyPaused?: boolean;
    conflict?: boolean;
  } = {},
) => {
  let paused = options.globallyPaused ?? false;
  let failure: number | undefined;

  const requests: {
    pathname: string;
    body: unknown;
  }[] = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (failure !== undefined) {
      return rpcResponse({ error: "Host rejected the request" }, { status: failure });
    }

    const request = new Request(input, init);
    const data = await rpcInput(request);
    const url = new URL(request.url);

    if (url.pathname.endsWith("/capabilities")) {
      expect(data?.name).toBe("email");

      return rpcResponse({
        readOnly: options.readOnly ?? false,
        actions: {
          read: true,
          pause: options.readOnly !== true,
          resume: options.readOnly !== true,
        },
      });
    }

    if (url.pathname.endsWith("Processing")) {
      requests.push({ pathname: url.pathname, body: await rpcInput(request) });

      if (options.conflict === true) {
        return rpcResponse(
          { error: "Scheduler instance changed; refresh before retrying" },
          { status: 409 },
        );
      }

      paused = url.pathname.endsWith("/pauseProcessing");
    }

    return rpcResponse({
      paused,
      instanceId: "scheduler-1",
      name: "email",
      globallyPaused: options.globallyPaused ?? false,
    });
  };

  const api = createDashboardManagementApi({ apiBaseUrl: "https://management.test", fetch });
  const queryClient = createDashboardQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ProcessingControls managementApi={api} name="email" />
    </QueryClientProvider>,
  );

  const failRefresh = async (status: number) => {
    failure = status;
    await queryClient.invalidateQueries();
  };

  return { requests, failRefresh };
};

describe("processing controls", () => {
  it("sends the displayed instance and worker, then refreshes the state after pause and resume", async () => {
    const { requests } = renderControls();
    fireEvent.click(await screen.findByRole("button", { name: "Pause worker" }));
    const resume = await screen.findByRole("button", { name: "Resume worker" });
    await waitFor(() => {
      expect(resume.hasAttribute("disabled")).toBe(false);
    });
    fireEvent.click(resume);
    await screen.findByRole("button", { name: "Pause worker" });
    expect(requests).toStrictEqual([
      {
        pathname: "/rpc/pauseProcessing",
        body: { instanceId: "scheduler-1", name: "email" },
      },
      {
        pathname: "/rpc/resumeProcessing",
        body: { instanceId: "scheduler-1", name: "email" },
      },
    ]);
  });

  it("keeps the controls and shows the error if a refresh fails", async () => {
    const { failRefresh } = renderControls();
    await screen.findByRole("button", { name: "Pause worker" });
    await failRefresh(500);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Host rejected the request");
    expect(screen.getByRole("button", { name: "Pause worker" })).toBeInstanceOf(HTMLElement);
  });

  it("hides the controls if the host denies a refresh", async () => {
    const { failRefresh } = renderControls();
    await screen.findByRole("button", { name: "Pause worker" });
    await failRefresh(403);
    await expect(screen.findByText(/Host rejected the request/u)).resolves.toBeInstanceOf(
      HTMLElement,
    );
    expect(screen.queryByRole("button", { name: "Pause worker" })).toBeNull();
  });

  it("explains read-only controls and sends no mutation", async () => {
    const { requests } = renderControls({ readOnly: true });
    const button = await screen.findByRole("button", { name: "Pause worker" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(screen.getByText("This dashboard is read-only.")).toBeInstanceOf(HTMLElement);
    expect(requests).toHaveLength(0);
  });

  it("explains why a globally paused worker cannot be resumed here", async () => {
    const { requests } = renderControls({ globallyPaused: true });
    const button = await screen.findByRole("button", { name: "Resume worker" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Instance paused. Resume it from Health.")).toBeInstanceOf(HTMLElement);
    expect(requests).toHaveLength(0);
  });

  it("shows the instance conflict without retrying a mutation", async () => {
    const { requests } = renderControls({ conflict: true });
    fireEvent.click(await screen.findByRole("button", { name: "Pause worker" }));
    const awaitedResult1 = await screen.findByRole("alert");
    expect(awaitedResult1.textContent).toContain("Scheduler instance changed");
    expect(requests).toHaveLength(1);
  });
});
