// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { parseJobsRouteSearch } from "@/features/jobs/job-list-search";
import { JobsFilters } from "@/features/jobs/jobs-filters";

describe(JobsFilters, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the exact date of a filter that is applied without a change", async () => {
    // Two instants have the local time 02:30 on this day.
    vi.stubEnv("TZ", "Europe/Berlin");
    let search = parseJobsRouteSearch({ createdAtFrom: "2026-10-25T01:30:45.123Z" });

    const updateSearch = vi.fn<ComponentProps<typeof JobsFilters>["updateSearch"]>((updater) => {
      search = updater(search);
    });

    render(<JobsFilters search={search} updateSearch={updateSearch} />);
    fireEvent.click(screen.getByRole("button", { name: /Date filters/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Created from" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply" }, { timeout: 5000 }));
    await waitFor(() => {
      expect(updateSearch).toHaveBeenCalledOnce();
    });
    expect(search.createdAtFrom).toBe("2026-10-25T01:30:45.123Z");
  });
});
