// @vitest-environment jsdom
import type { DashboardDevScenarioId } from "@dashboard-dev/mock/scenario-catalog";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { createDashboardHarness } from "../setup/dashboard-harness.js";

const renderHealthRoute = (scenarioId: DashboardDevScenarioId) => {
  createDashboardHarness("/health", {
    scenarioId,
    pollingIntervalMs: 15_000,
    origin: "https://dashboard.example",
  }).render();
};

describe("Health route", () => {
  it("shows scheduler health and Management capabilities", async () => {
    renderHealthRoute("pending-jobs");
    await expect(screen.findByRole("heading", { name: "Health" })).resolves.toBeInstanceOf(
      HTMLElement,
    );

    const labels = [
      "Scheduler healthy",
      "Management API reachable",
      "9 of 9 available",
      "Cancel job",
      "Change job priority",
    ];

    const elements = await Promise.all(labels.map(async (label) => await screen.findByText(label)));
    expect(elements.map((element) => element.textContent)).toStrictEqual(labels);
  });

  it.each([
    ["unauthorized", "Authentication required", "Sign in to see this scenario."],
    ["forbidden", "Access denied", "You do not have access to this scenario."],
    ["api-error", "Dashboard data unavailable", "The Management API fails in this scenario."],
  ] as const)("explains the error of the scenario %s", async (scenarioId, title, message) => {
    renderHealthRoute(scenarioId);
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(title);
    expect(alert.textContent).toContain(message);
  });

  it("marks every action as unavailable for a read-only Management API", async () => {
    renderHealthRoute("read-only");
    await expect(screen.findByText("Read-only access")).resolves.toBeInstanceOf(HTMLElement);
    await expect(screen.findByText("1 of 9 available")).resolves.toBeInstanceOf(HTMLElement);
    const disabled = await screen.findAllByText("This dashboard is read-only.");
    expect(disabled).toHaveLength(9);
  });
});
