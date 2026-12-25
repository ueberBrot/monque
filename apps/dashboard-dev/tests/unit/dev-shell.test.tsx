// @vitest-environment jsdom
import { createMockManagementFetch } from "@dashboard-dev/mock/management-server";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DashboardDevShellApp } from "../../src/dev-shell-app.js";

const storageKey = "monque-dashboard-dev-scenario";

describe(DashboardDevShellApp, () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it.each([
    [null, "failed-jobs"],
    ["invalid-scenario", "failed-jobs"],
    ["empty-state", "empty-state"],
  ])("with the saved scenario %s requests %s", async (saved, expected) => {
    const scenarios = new Set<string | null>();
    const mock = createMockManagementFetch();
    vi.stubGlobal("fetch", async (request: Request) => {
      scenarios.add(request.headers.get("x-monque-dev-scenario"));

      return await mock(request);
    });

    if (saved !== null) {
      localStorage.setItem(storageKey, saved);
    }

    render(<DashboardDevShellApp environment={{ mode: "mock", scenarioId: "failed-jobs" }} />);
    await screen.findByRole("heading", { name: "Queue Views" });
    expect([...scenarios]).toStrictEqual([expected]);
    expect(localStorage.getItem(storageKey)).toBe(expected);
  });
});
