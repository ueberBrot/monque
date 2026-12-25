// @vitest-environment jsdom
import { JobListQueryDtoSchema } from "@monque/management/contract";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { createJobDetail } from "../setup/job-detail";
import { renderDashboardRoute } from "../setup/render-route";
import { rpcInput, rpcResponse } from "../setup/rpc";

describe("Jobs route", () => {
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
});
