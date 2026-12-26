// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { createDashboardQueryClient } from "@/query-client";

import { createJobDetail } from "../setup/job-detail";
import { refetchQueries, renderDashboardRoute } from "../setup/render-route";
import { createRpcFetch } from "../setup/rpc";

const job = createJobDetail();

const answers = new Map<string, object>([
  ["/rpc/jobs", { jobs: [job], cursor: null, hasNextPage: false, hasPreviousPage: false }],
  [
    "/rpc/queueViews",
    {
      queueViews: [
        {
          name: job.name,
          hasRegisteredWorker: true,
          hasPersistedJobs: true,
          stats: { pending: 1, processing: 0, completed: 0, failed: 0, cancelled: 0, total: 1 },
          worker: {
            concurrency: 1,
            activeCount: 0,
            paused: false,
            hasSchema: false,
            maxAttempts: 3,
            baseRetryInterval: 1000,
            maxBackoffDelay: 60_000,
          },
        },
      ],
    },
  ],
  ["/rpc/capabilities", { readOnly: false, actions: { read: true, pause: true, resume: true } }],
  [
    "/rpc/processingState",
    { paused: false, globallyPaused: false, instanceId: "scheduler-1", name: job.name },
  ],
]);

/** Opens the page, then refreshes it while the given operations fail with a status. */
const refreshWithFailures = async (path: string, failures: Record<string, number>) => {
  const queryClient = createDashboardQueryClient();
  const active: Record<string, number> = {};

  await renderDashboardRoute({
    path,
    queryClient,
    fetch: createRpcFetch(answers, active),
  });

  await screen.findByRole("heading", { name: job.name });
  Object.assign(active, failures);
  await refetchQueries(queryClient);

  return await screen.findByRole("alert");
};

describe("Queue View routes", () => {
  it("ignores unknown and invalid parameters in the address", async () => {
    await renderDashboardRoute({
      path: `/queue-views/${job.name}?utm_source=mail&limit=many`,
      fetch: createRpcFetch(answers),
    });

    await expect(screen.findByRole("link", { name: job.id })).resolves.toBeInstanceOf(HTMLElement);
  });

  it("keeps the list when a refresh fails", async () => {
    const alert = await refreshWithFailures("/queue-views", { "/rpc/queueViews": 500 });

    expect(alert.textContent).toContain("Queue Views could not be refreshed");
    expect(screen.getByRole("heading", { name: job.name })).toBeInstanceOf(HTMLElement);
    expect(screen.getByText("1 job name")).toBeInstanceOf(HTMLElement);
  });

  it.each(["/rpc/queueViews", "/rpc/jobs"])(
    "keeps the jobs and the pause button when a refresh of %s fails",
    async (operation) => {
      const alert = await refreshWithFailures(`/queue-views/${job.name}`, { [operation]: 500 });

      expect(alert.textContent).toContain(`${job.name} could not be refreshed`);
      expect(screen.getByRole("link", { name: job.id })).toBeInstanceOf(HTMLElement);
      expect(screen.getByRole("button", { name: "Pause worker" })).toBeInstanceOf(HTMLElement);
    },
  );

  it.each([
    ["/queue-views", { "/rpc/queueViews": 403 }],
    [`/queue-views/${job.name}`, { "/rpc/queueViews": 500, "/rpc/jobs": 403 }],
  ])("hides the data of %s when the host denies access", async (path, failures) => {
    const alert = await refreshWithFailures(path, failures);

    expect(alert.textContent).toContain("Access denied");
    expect(screen.queryByRole("heading", { name: job.name })).toBeNull();
  });
});
