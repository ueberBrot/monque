import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { parseDashboardRuntimeConfig } from "@/runtime-config";

describe(parseDashboardRuntimeConfig, () => {
  it("returns every mount path with one leading slash and no trailing slash", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[\w-]+$/u), { minLength: 1 }),
        fc.constantFrom("", "/"),
        fc.constantFrom("", "/"),
        (segments, leading, trailing) => {
          const path = segments.join("/");

          expect(
            parseDashboardRuntimeConfig({
              apiBaseUrl: "/api",
              basePath: `${leading}${path}${trailing}`,
            }).basePath,
          ).toBe(`/${path}`);
        },
      ),
    );
    expect(parseDashboardRuntimeConfig({ apiBaseUrl: "/api", basePath: "/" }).basePath).toBe("/");
  });

  it("returns HTTP(S) URLs and relative paths of the API unchanged", async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl({ validSchemes: ["http", "https"] }),
          fc.webPath().filter((path) => path !== "" && !path.startsWith("//")),
          fc.constantFrom("management", "http://localhost:3000/api"),
        ),
        (apiBaseUrl) => {
          const config = { apiBaseUrl, basePath: "/dashboard", pollingIntervalMs: 15_000 };

          expect(parseDashboardRuntimeConfig(config)).toStrictEqual(config);
        },
      ),
    );
  });

  it.each([
    "",
    "   ",
    "https://[",
    // oxlint-disable-next-line eslint/no-script-url -- The validator must reject script URLs.
    "javascript:alert(1)",
    "file:///api",
    "data:text/html,hello",
    " https://example.test",
    "/api\\management",
  ])("rejects invalid API base URL %j", (apiBaseUrl) => {
    expect(() => parseDashboardRuntimeConfig({ apiBaseUrl, basePath: "/dashboard" })).toThrow(
      "apiBaseUrl",
    );
  });

  it.each([
    "",
    " ",
    "//dashboard",
    "/dashboard?tab=jobs",
    "/dashboard#jobs",
    "/ops/../dashboard",
    "/%2e%2e/dashboard",
    "https://example.test/dashboard",
    "/ops\\dashboard",
  ])("rejects invalid mount path %j", (basePath) => {
    expect(() => parseDashboardRuntimeConfig({ apiBaseUrl: "/api", basePath })).toThrow("basePath");
  });

  it("rejects unknown runtime config keys", () => {
    expect(() =>
      parseDashboardRuntimeConfig({
        apiBaseUrl: "/api/management",
        basePath: "/dashboard",
        unexpected: true,
      }),
    ).toThrow(/Unrecognized key/u);
  });
});
