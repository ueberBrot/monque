import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/real-db",
  outputDir: "test-results",
  timeout: 30_000,
  workers: 4,
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    // The headless shell can lose the events of a new tab, so the tests use the full browser.
    channel: "chromium",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    timezoneId: "Europe/Berlin",
  },
  projects: [
    { name: "mongo-desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mongo-mobile", use: { ...devices["Pixel 7"] } },
  ],
});
