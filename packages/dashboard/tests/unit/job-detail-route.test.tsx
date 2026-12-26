// @vitest-environment jsdom
import type { JobDto } from "@monque/management/contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { parseJobsRouteSearch } from "@/features/jobs/job-list-search";
import { createDashboardQueryClient } from "@/query-client";

import { createJobDetail } from "../setup/job-detail";
import { refetchQueries, renderDashboardRoute } from "../setup/render-route";
import { rpcInput, rpcResponse } from "../setup/rpc";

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
      : rpcResponse({ error: "Route not found" }, { status: 404 });
  };

const notEnabled = "Your host application has not enabled this action for you.";
const notLoaded = "Your permissions have not loaded yet.";

type Answers = Record<string, () => Promise<Response> | Response>;

const failWith = (status: number) => () => rpcResponse({ error: "Request failed." }, { status });

/** Opens a job. The answers, which a test can change later, replace the default ones. */
const openJob = async (answers: Answers = {}) => {
  const job = createJobDetail();
  const queryClient = createDashboardQueryClient();
  await renderDashboardRoute({
    queryClient,
    path: `/jobs/${job.id}`,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const answer = answers[new URL(request.url).pathname];

      return await (answer ? answer() : createJobDetailFetch(job)(request));
    },
  });
  await screen.findByRole("heading", { name: job.name });

  return { job, queryClient, answers };
};

/** Opens the delete confirmation, then refreshes the page while the read of the job fails. */
const refreshWithOpenConfirmation = async (failRead: () => Response) => {
  const { job, queryClient, answers } = await openJob();
  fireEvent.click(screen.getByRole("button", { name: "Delete job" }));
  await screen.findByRole("dialog");
  answers["/rpc/job"] = failRead;
  await refetchQueries(queryClient);

  return job;
};

const cancelButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" });

describe("Job detail route", () => {
  it("closes an open confirmation when the operator returns to another job", async () => {
    const first = createJobDetail({ id: "first-job", name: "first-job" });
    const second = createJobDetail({ id: "second-job", name: "second-job" });

    const router = await renderDashboardRoute({
      path: `/jobs/${first.id}`,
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
    await refreshWithOpenConfirmation(() => {
      throw new TypeError("Failed to fetch");
    });
    await screen.findByText("Failed to fetch");
    expect(screen.getByRole("button", { name: "Confirm delete job" })).toBeInstanceOf(HTMLElement);
  });

  it.each([
    [401, "Sign in required"],
    [403, "Access denied"],
    [404, "Job not found"],
  ])(
    "hides the cached job and its confirmation when a refresh fails with %i",
    async (status, heading) => {
      const job = await refreshWithOpenConfirmation(failWith(status));

      await screen.findByRole("heading", { name: heading });
      expect(screen.queryByRole("heading", { name: job.name })).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("returns to the jobs list after deletion without another read of the deleted job", async () => {
    const job = createJobDetail({ id: "job-delete-me" });
    const requests: string[] = [];
    await renderDashboardRoute({
      path: `/jobs/${job.id}`,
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

  describe("permissions", () => {
    it("are not reported as missing while they load", async () => {
      const pending = Promise.withResolvers<Response>();
      await openJob({ "/rpc/capabilities": async () => await pending.promise });

      expect(cancelButton()).toMatchObject({ disabled: true, title: notLoaded });
      fireEvent.click(screen.getByRole("button", { name: "Why are actions unavailable?" }));
      expect(document.body.textContent).toContain(notLoaded);
      expect(document.body.textContent).not.toContain(notEnabled);
    });

    it("can be requested again after the first request failed", async () => {
      const { answers } = await openJob({
        "/rpc/capabilities": () => {
          throw new TypeError("Failed to fetch");
        },
      });

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your permissions could not be loaded");
      expect(cancelButton()).toMatchObject({ disabled: true, title: notLoaded });
      delete answers["/rpc/capabilities"];
      const panel = within(alert.closest("section") ?? alert);
      fireEvent.click(panel.getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(cancelButton().disabled).toBe(false);
      });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each([500, 404])("stay in use when a refresh fails with %i", async (status) => {
      const { job, queryClient, answers } = await openJob();
      await waitFor(() => {
        expect(cancelButton().disabled).toBe(false);
      });
      answers["/rpc/capabilities"] = failWith(status);
      await refetchQueries(queryClient);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your permissions could not be refreshed");
      expect(screen.getByRole("heading", { name: job.name })).toBeInstanceOf(HTMLElement);
      expect(cancelButton().disabled).toBe(false);
    });
  });

  it.each([
    [500, 404, "Job detail could not be refreshed", true],
    [404, 403, "Access denied", false],
  ])(
    "shows the error that matters when the job fails with %d and the permissions with %d",
    async (jobStatus, permissionStatus, message, showsJob) => {
      const { job, queryClient, answers } = await openJob();
      await waitFor(() => {
        expect(cancelButton().disabled).toBe(false);
      });
      answers["/rpc/job"] = failWith(jobStatus);
      answers["/rpc/capabilities"] = failWith(permissionStatus);
      await refetchQueries(queryClient);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(message);
      expect(screen.queryByRole("heading", { name: job.name }) !== null).toBe(showsJob);
    },
  );

  it.each(["queueLimit=many", "queueLimit=500", "queueCursor=123"])(
    "opens the job when the address has the invalid parameter %s",
    async (parameter) => {
      const job = createJobDetail();
      await renderDashboardRoute({
        path: `/jobs/${job.id}?queueView=${job.name}&${parameter}`,
        fetch: createJobDetailFetch(job),
      });

      await expect(screen.findByRole("heading", { name: job.name })).resolves.toBeInstanceOf(
        HTMLElement,
      );
      const link = screen.getByRole("link", { name: `← Back to ${job.name}` });
      expect(link.getAttribute("href")).toBe(`/queue-views/${job.name}`);
    },
  );
});
