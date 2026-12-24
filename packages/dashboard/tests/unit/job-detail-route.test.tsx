// @vitest-environment jsdom
import type { JobDto } from "@monque/management/contract";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { parseJobsRouteSearch } from "@/features/jobs/job-list-search";
import { createDashboardManagementApi } from "@/management-client";
import { DashboardProviders } from "@/providers";
import { createDashboardQueryClient } from "@/query-client";
import { getRouter } from "@/router";
import { parseDashboardRuntimeConfig } from "@/runtime-config";

import { createJobDetail } from "../setup/job-detail";
import { rpcInput, rpcResponse } from "../setup/rpc";

const renderJobDetailRoute = async (options: {
  readonly fetch: typeof fetch;
  readonly jobId: string;
  readonly queryClient?: ReturnType<typeof createDashboardQueryClient>;
}): Promise<ReturnType<typeof getRouter>> => {
  Object.defineProperty(window, "scrollTo", {
    configurable: true,
    value: vi.fn<typeof Element.prototype.scrollTo>(),
  });
  window.history.pushState({}, "", `/jobs/${options.jobId}`);

  const runtimeConfig = parseDashboardRuntimeConfig({
    apiBaseUrl: "/",
    basePath: "/",
    pollingIntervalMs: 10_000,
  });

  const managementApi = createDashboardManagementApi({
    apiBaseUrl: runtimeConfig.apiBaseUrl,
    fetch: options.fetch,
    origin: window.location.origin,
  });

  const queryClient = options.queryClient ?? createDashboardQueryClient();
  const router = getRouter({ managementApi, queryClient, runtimeConfig });
  await router.load();
  render(<DashboardProviders queryClient={queryClient} router={router} />);

  return router;
};

const createOrpcErrorResponse = (code: string, status: number, message: string): Response =>
  rpcResponse({ code, message, data: { error: message }, defined: false }, { status });

const createJobDetailFetch =
  (job: JobDto): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const data = await rpcInput(request);

    if (pathname === "/rpc/capabilities") {
      return rpcResponse({
        readOnly: false,
        actions: {
          read: true,
          cancel: true,
          cancelBulk: true,
          retry: true,
          retryBulk: true,
          reschedule: true,
          delete: true,
          deleteBulk: true,
        },
      });
    }

    return pathname === "/rpc/job" && data?.params?.id === job.id
      ? rpcResponse(job)
      : createOrpcErrorResponse("NOT_FOUND", 404, "Route not found");
  };

describe("Job detail route", () => {
  afterEach(() => {
    cleanup();
  });

  it("retries a failed job and resets its attempts", async () => {
    let job = createJobDetail({
      failCount: 2,
      status: "failed",
      failureReason: "Account no longer exists",
    });

    await renderJobDetailRoute({
      jobId: job.id,
      fetch: async (input, init) => {
        const request = new Request(input, init);

        if (request.method === "POST" && new URL(request.url).pathname.endsWith("/retryJob")) {
          job = { ...job, status: "pending", failCount: 0 };

          return rpcResponse(job);
        }

        return await createJobDetailFetch(job)(request);
      },
    });
    const label = await screen.findByText("Attempts since reset");
    expect(label.parentElement?.textContent).toBe("Attempts since reset2");
    expect(screen.getByText("Account no longer exists")).toBeInstanceOf(HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByText("Attempts since reset").parentElement?.textContent).toBe(
        "Attempts since reset0",
      );
    });
  });

  it("closes an open confirmation when the operator returns to another job", async () => {
    const first = createJobDetail({ id: "first-job", name: "first-job" });
    const second = createJobDetail({ id: "second-job", name: "second-job" });

    const router = await renderJobDetailRoute({
      jobId: first.id,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const data = await rpcInput(request);
        const job = data?.params?.id === second.id ? second : first;

        return await createJobDetailFetch(job)(request);
      },
    });

    await expect(screen.findByRole("heading", { name: first.name })).resolves.toBeInstanceOf(
      HTMLElement,
    );
    await act(async () => {
      await router.navigate({
        to: "/jobs/$jobId",
        params: { jobId: second.id },
        search: parseJobsRouteSearch({}),
      });
    });
    await expect(screen.findByRole("heading", { name: second.name })).resolves.toBeInstanceOf(
      HTMLElement,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete job" }));
    await expect(screen.findByRole("dialog")).resolves.toBeInstanceOf(HTMLElement);
    await act(async () => {
      await Promise.resolve();
      router.history.back();
    });
    await expect(
      screen.findByRole("heading", { name: first.name, hidden: true }),
    ).resolves.toBeInstanceOf(HTMLElement);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("keeps an open confirmation when a background read fails", async () => {
    const job = createJobDetail();
    const queryClient = createDashboardQueryClient();
    let failReads = false;
    await renderJobDetailRoute({
      queryClient,
      jobId: job.id,
      fetch: async (input, init) => {
        const request = new Request(input, init);

        if (failReads && new URL(request.url).pathname === "/rpc/job") {
          throw new TypeError("Failed to fetch");
        }

        return await createJobDetailFetch(job)(request);
      },
    });
    await screen.findByRole("heading", { name: job.name });
    fireEvent.click(screen.getByRole("button", { name: "Delete job" }));
    await screen.findByRole("dialog");
    failReads = true;
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await screen.findByText("Failed to fetch");
    expect(screen.getByRole("button", { name: "Confirm delete job" })).toBeInstanceOf(HTMLElement);
  });

  it.each([
    ["UNAUTHORIZED", 401, "Sign in required"],
    ["FORBIDDEN", 403, "Job detail is forbidden"],
    ["NOT_FOUND", 404, "Job not found"],
  ] satisfies readonly (readonly [string, number, string])[])(
    "hides the cached job and its confirmation when a refresh fails with %s",
    async (code, status, heading) => {
      const job = createJobDetail();
      const queryClient = createDashboardQueryClient();
      let failReads = false;
      await renderJobDetailRoute({
        queryClient,
        jobId: job.id,
        fetch: async (input, init) => {
          const request = new Request(input, init);

          if (failReads && new URL(request.url).pathname === "/rpc/job") {
            return createOrpcErrorResponse(code, status, "Host rejected the request.");
          }

          return await createJobDetailFetch(job)(request);
        },
      });
      await screen.findByRole("heading", { name: job.name });
      fireEvent.click(screen.getByRole("button", { name: "Delete job" }));
      await screen.findByRole("dialog");
      failReads = true;
      await act(async () => {
        await queryClient.refetchQueries();
      });
      await screen.findByRole("heading", { name: heading });
      expect(screen.queryByRole("heading", { name: job.name })).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("shows the error when the job cannot be loaded", async () => {
    await renderJobDetailRoute({
      jobId: "job-error-state",
      fetch: async () =>
        await Promise.resolve(
          createOrpcErrorResponse("INTERNAL_SERVER_ERROR", 500, "The database is unavailable."),
        ),
    });
    await screen.findByRole("heading", { name: "Job detail could not be loaded" });
    expect(screen.getByText("The database is unavailable.")).toBeInstanceOf(HTMLElement);
  });

  it("returns to the jobs list after deletion without another read of the deleted job", async () => {
    const job = createJobDetail({ id: "job-delete-me" });
    const requests: string[] = [];
    await renderJobDetailRoute({
      jobId: job.id,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        requests.push(pathname);

        if (pathname === "/rpc/deleteJob") {
          return rpcResponse({ deleted: true });
        }

        if (pathname === "/rpc/jobs") {
          return rpcResponse({
            jobs: [],
            hasNextPage: false,
            hasPreviousPage: false,
            cursor: null,
          });
        }

        return await createJobDetailFetch(job)(request);
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Delete job" }));
    const confirm = await screen.findByRole("button", { name: "Confirm delete job" });
    expect(requests).not.toContain("/rpc/deleteJob");
    fireEvent.click(confirm);
    await screen.findByRole("heading", { name: "No jobs found" });
    expect(requests.filter((path) => path === "/rpc/deleteJob")).toHaveLength(1);
    expect(requests.filter((path) => path === "/rpc/job")).toHaveLength(1);
  });
});
