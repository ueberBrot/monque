import { expect, test } from "./fixture.js";

for (const [view, label, heading] of [
  ["queue-views", "Loading Queue Views…", "Queue Views"],
  ["queue-views/email", "Loading Queue View…", "email"],
  ["jobs", "Loading jobs…", "Jobs"],
  ["job-detail", "Loading job details…", "email"],
  ["health", "Loading Health…", "Health"],
] as const) {
  test(`${view} shows its own skeleton without blocking navigation`, async ({ page, app }) => {
    const job = await app.seed();

    const { promise: pending, resolve: release }: PromiseWithResolvers<void> =
      Promise.withResolvers();

    await page.route("**/rpc/**", async (request) => {
      await pending;
      await request.continue();
    });
    const path = view === "job-detail" ? `jobs/${String(job._id)}` : view;
    await page.goto(`${app.base}/dashboard/${path}`);

    const loading = page.getByRole("status", { name: label });
    await expect(loading).toBeVisible();
    await expect(page.getByRole("button", { name: /Commands/u })).toBeEnabled();
    expect(await loading.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    release();
    await expect(loading).toHaveCount(0);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  });
}
