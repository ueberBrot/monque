import { setTimeout } from "node:timers/promises";

import { expect, test } from "./fixture.js";

test("a cold command search receives keyboard focus after its chunk loads", async ({
  page,
  app,
}) => {
  await app.seed();
  await page.route("**/command-search-*.js", async (route) => {
    await setTimeout(250);
    await route.continue();
  });
  await page.goto(`${app.base}/dashboard/jobs`);
  await page.getByRole("button", { name: /Commands/u }).click();
  await expect(page.getByRole("combobox", { name: "Search commands" })).toBeFocused();
  await page.keyboard.type("Health");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Health", exact: true })).toBeVisible();
});
