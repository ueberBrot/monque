// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DashboardShell } from "@/components/dashboard-shell";

const renderShell = async (path: string) => {
  const root = createRootRoute({
    component: () => (
      <DashboardShell>
        <div>Route content</div>
      </DashboardShell>
    ),
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren(
      ["/jobs", "/health"].map((currentPath) =>
        createRoute({ getParentRoute: () => root, path: currentPath }),
      ),
    ),
  });

  await router.load();
  render(<RouterProvider router={router} />);
  await screen.findByText("Route content");

  return router;
};

describe(DashboardShell, () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps navigation and theme changes working when browser storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    const router = await renderShell("/jobs");
    // The desktop and the mobile header each have a theme button.
    const [themeButton] = screen.getAllByRole("button", { name: "Change theme" });
    fireEvent.click(themeButton ?? document.body);
    fireEvent.click(screen.getByRole("menuitem", { name: "Dark theme" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: "Health" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/health");
    });
  });
});
