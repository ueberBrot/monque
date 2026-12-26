// @vitest-environment jsdom
import { JobListQueryDtoSchema } from "@monque/management/contract";
import type { JobDto } from "@monque/management/contract";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { parseJobsRouteSearch } from "@/features/jobs/job-list-search";

import { createJobDetail } from "../setup/job-detail";
import { renderDashboardRoute } from "../setup/render-route";
import { rpcInput, rpcResponse } from "../setup/rpc";

const capabilitiesResponse = (cancel = true) =>
  rpcResponse({
    readOnly: false,
    actions: { cancel, read: true, delete: true, deleteBulk: true },
  });

const jobsResponse = (job: JobDto) =>
  rpcResponse({ jobs: [job], cursor: "next", hasNextPage: true, hasPreviousPage: false });

/** Answers each operation with its handler and records the requests. */
const createHost = (handlers: Partial<Record<string, () => Promise<Response> | Response>> = {}) => {
  const job = createJobDetail();
  const requests: { operation: string; name: string | undefined }[] = [];

  const answers: typeof handlers = {
    capabilities: () => capabilitiesResponse(),
    jobs: () => jobsResponse(job),
    job: () => rpcResponse(job),
    ...handlers,
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const operation = new URL(request.url).pathname.split("/").at(-1) ?? "";
    const data = await rpcInput(request);
    const answer = answers[operation];
    requests.push({ operation, name: data?.name });

    if (!answer) {
      throw new Error(`Unexpected request: ${operation}`);
    }

    return await answer();
  };

  const count = (name: string) => requests.filter(({ operation }) => operation === name).length;

  return { job, fetch, requests, count };
};

const renderJobsRoute = async ({
  path = "/jobs",
  fetch = createHost().fetch,
  pollingIntervalMs,
}: {
  readonly fetch?: typeof globalThis.fetch;
  readonly path?: string;
  readonly pollingIntervalMs?: number;
} = {}) => await renderDashboardRoute({ path, fetch, pollingIntervalMs });

const findRow = async () => await screen.findByRole("checkbox", { name: /^Select job row /u });

const isDisabled = (element: HTMLElement) =>
  element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true";

const openRowActions = async (job: JobDto) => {
  fireEvent.click(await screen.findByRole("button", { name: `Actions for ${job.id}` }));

  return await screen.findByRole("menuitem", { name: "Cancel job" });
};

const nameInput = () => screen.getByLabelText<HTMLInputElement>("Job name");

const typeName = async (value: string) => {
  await act(async () => {
    await Promise.resolve();
    fireEvent.change(nameInput(), { target: { value } });
  });
};

const wait = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const previousPage = () => screen.getByRole("link", { name: "Previous page" });

const openConfirmation = async () => {
  fireEvent.click(await findRow());
  const button = screen.getByRole("button", { name: "Delete selected jobs" });
  await waitFor(() => {
    expect(isDisabled(button)).toBe(false);
  });
  fireEvent.click(button);
  await screen.findByRole("button", { name: "Confirm delete selected jobs" });
};

describe("Jobs route", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads the jobs when the address has a parameter of another application", async () => {
    const job = createJobDetail();
    await renderDashboardRoute({
      path: `/jobs?name=${job.name}&utm_source=mail`,
      fetch: async (input, init) => {
        const request = new Request(input, init);

        if (new URL(request.url).pathname === "/rpc/capabilities") {
          return rpcResponse({ readOnly: true, actions: { read: true } });
        }

        const query = JobListQueryDtoSchema.safeParse(await rpcInput(request));

        return query.success && query.data.name === job.name
          ? rpcResponse({ jobs: [job], cursor: null, hasNextPage: false, hasPreviousPage: false })
          : rpcResponse({ error: "Invalid query" }, { status: 400 });
      },
    });
    await expect(screen.findByRole("link", { name: job.name })).resolves.toBeInstanceOf(
      HTMLElement,
    );
  });

  describe("permissions", () => {
    it.each(["/jobs", "/jobs/job-123"])("follow a grant of the host on %s", async (path) => {
      let granted = false;
      const { job, fetch } = createHost({ capabilities: () => capabilitiesResponse(granted) });
      await renderJobsRoute({ fetch, path, pollingIntervalMs: 50 });

      const action =
        path === "/jobs"
          ? await openRowActions(job)
          : await screen.findByRole("button", { name: "Cancel" });

      expect(isDisabled(action)).toBe(true);
      granted = true;
      await waitFor(() => {
        expect(isDisabled(action)).toBe(false);
      });
    });

    it("hide a shown job and its actions when the host denies access", async () => {
      let denied = false;

      const { fetch } = createHost({
        capabilities: () =>
          denied
            ? rpcResponse({ error: "Access revoked" }, { status: 403 })
            : capabilitiesResponse(),
      });

      await renderJobsRoute({ fetch, path: "/jobs/job-123", pollingIntervalMs: 50 });
      const action = await screen.findByRole("button", { name: "Cancel" });
      await waitFor(() => {
        expect(isDisabled(action)).toBe(false);
      });
      denied = true;
      await screen.findByRole("heading", { name: "Access denied" });
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });

    it("follow the Refresh button when polling is off", async () => {
      let granted = false;
      const { job, fetch } = createHost({ capabilities: () => capabilitiesResponse(granted) });
      await renderJobsRoute({ fetch });
      const action = await openRowActions(job);
      granted = true;
      fireEvent.click(screen.getByRole("button", { name: "Refresh", hidden: true }));
      await waitFor(() => {
        expect(isDisabled(action)).toBe(false);
      });
    });
  });

  describe("name filter", () => {
    it("shows the typed name at once and requests it once after a pause", async () => {
      const { fetch, requests } = createHost();
      await renderJobsRoute({ fetch });
      await findRow();
      requests.length = 0;
      vi.useFakeTimers({ shouldClearNativeTimers: true });
      await typeName("send");
      await wait(299);
      await typeName("send ");
      expect(nameInput().value).toBe("send ");
      await wait(299);
      expect(requests).toStrictEqual([]);
      await wait(1);
      expect(requests).toStrictEqual([{ operation: "jobs", name: "send " }]);
      expect(nameInput().value).toBe("send ");
    });

    it("is empty after Clear filters", async () => {
      const router = await renderJobsRoute();
      await findRow();
      vi.useFakeTimers({ shouldClearNativeTimers: true });
      await typeName("send-email");
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      await wait(300);
      expect(router.state.location.search.name).toBeUndefined();
      expect(nameInput().value).toBe("");
    });

    it("follows the URL and does not restore a name typed before a navigation", async () => {
      const router = await renderJobsRoute();
      await findRow();
      vi.useFakeTimers({ shouldClearNativeTimers: true });
      await typeName("unfinished");

      const open = async (name?: string) => {
        await act(async () => {
          await router.navigate({ to: "/jobs", search: parseJobsRouteSearch({ name }) });
        });
      };

      await open("send-email");
      expect(nameInput().value).toBe("send-email");
      await open();
      await wait(300);
      expect(nameInput().value).toBe("");
      expect(router.state.location.search.name).toBeUndefined();
    });
  });

  it("returns to the first page when a filter changes", async () => {
    const router = await renderJobsRoute();
    await findRow();
    fireEvent.click(screen.getByRole("link", { name: "Next page" }));
    await waitFor(() => {
      expect(isDisabled(previousPage())).toBe(false);
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Pending" }));
    await waitFor(() => {
      expect(isDisabled(previousPage())).toBe(true);
    });
    expect(router.state.location.search.cursor).toBeUndefined();
  });

  it("disables row actions until an action and its refresh finish", async () => {
    const cancelled = createJobDetail({ status: "cancelled" });
    const response = Promise.withResolvers<Response>();
    const refresh = Promise.withResolvers<Response>();

    const { job, fetch, count } = createHost({
      cancelJob: async () => await response.promise,
      jobs: async () =>
        count("jobs") > 1 ? await refresh.promise : jobsResponse(createJobDetail()),
    });

    await renderJobsRoute({ fetch });
    fireEvent.click(await openRowActions(job));
    const actions = () => screen.getByRole("button", { name: `Actions for ${job.id}` });
    await waitFor(() => {
      expect(count("cancelJob")).toBe(1);
    });
    expect(isDisabled(actions())).toBe(true);
    response.resolve(rpcResponse(cancelled));
    await waitFor(() => {
      expect(count("jobs")).toBe(2);
    });
    expect(isDisabled(actions())).toBe(true);
    refresh.resolve(jobsResponse(cancelled));
    await waitFor(() => {
      expect(isDisabled(actions())).toBe(false);
    });
    expect(isDisabled(await openRowActions(job))).toBe(true);
  });

  describe("bulk confirmation", () => {
    it("closes when browser Back shows another list", async () => {
      const router = await renderJobsRoute();
      await findRow();
      await act(async () => {
        await router.navigate({
          to: "/jobs",
          search: parseJobsRouteSearch({ status: ["pending"] }),
        });
      });
      await openConfirmation();
      act(() => {
        router.history.back();
      });
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    });

    it("stays open when the list polls", async () => {
      const { fetch, count } = createHost();
      await renderJobsRoute({ fetch, pollingIntervalMs: 50 });
      await openConfirmation();
      const reads = count("jobs");
      await waitFor(() => {
        expect(count("jobs")).toBeGreaterThan(reads);
      });
      expect(screen.getByRole("button", { name: "Confirm delete selected jobs" })).toBeInstanceOf(
        HTMLElement,
      );
    });
  });
});
