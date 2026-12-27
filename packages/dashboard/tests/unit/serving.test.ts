// @vitest-environment jsdom
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { DASHBOARD_RUNTIME_CONFIG_GLOBAL } from "@/asset-metadata";
import {
  getDashboardContentSecurityPolicy,
  renderDashboardHtml,
  shouldServeDashboardHtml,
} from "@/serving";

const template = `<!doctype html>
<html>
  <head>
    <script id="monque-dashboard-runtime-config">
      window.__MONQUE_DASHBOARD_CONFIG__ = { basePath: "/" };
    </script>
    <link rel="stylesheet" href="./assets/index.css" />
  </head>
  <body><script type="module" src="./assets/index.js"></script></body>
</html>`;

const pathSegments = fc.array(
  fc.oneof(
    fc.string({ minLength: 1 }),
    fc.constantFrom("$&", "$$", "$`", "$'", "</script>", "<!--", '"', "&amp;"),
  ),
  { maxLength: 3 },
);

describe("Dashboard HTML", () => {
  it("contains every runtime configuration unchanged", async () => {
    await fc.assert(
      fc.property(pathSegments, pathSegments, (base, api) => {
        const config = { basePath: `/${base.join("/")}`, apiBaseUrl: `/${api.join("/")}` };

        const document = new DOMParser().parseFromString(
          renderDashboardHtml(template, config),
          "text/html",
        );

        const script = document.querySelector("#monque-dashboard-runtime-config")?.textContent;
        const prefix = `window.${DASHBOARD_RUNTIME_CONFIG_GLOBAL} = `;

        expect(script?.startsWith(prefix)).toBe(true);
        expect(JSON.parse(script?.slice(prefix.length, -1) ?? "")).toStrictEqual(config);
      }),
    );
  });

  it.each([
    ["/", "/assets/"],
    ["/ops/queue", "/ops/queue/assets/"],
    [`/a"b'c<d>&`, `/a"b'c<d>&/assets/`],
  ])("loads its assets below the mount path %s", (basePath, assets) => {
    const document = new DOMParser().parseFromString(
      renderDashboardHtml(template, { basePath, apiBaseUrl: "/" }),
      "text/html",
    );

    expect(document.querySelector("link")?.getAttribute("href")).toBe(`${assets}index.css`);
    expect(document.querySelector("script[src]")?.getAttribute("src")).toBe(`${assets}index.js`);
  });

  it.each([
    ["/", true],
    ["/jobs", true],
    ["/index.html", true],
    ["/jobs/a.b", true],
    ["/queue-views/email.send", true],
    ["/api", false],
    ["/api/v1/jobs", false],
    ["/rpc/jobs", false],
    ["/rpcs", true],
    ["/assets", false],
    ["/assets/index.js", false],
    ["/favicon.ico", false],
  ])("answers the path %s: %s", (pathname, expected) => {
    expect(shouldServeDashboardHtml(pathname)).toBe(expected);
  });
});

describe(getDashboardContentSecurityPolicy, () => {
  it.each([
    "https://portal.example.com/",
    "https://portal.example.com/app",
    "portal.example.com",
    "https://*.example.com",
    "https://portal.example.com;",
    "https://portal.example.com,",
    "'none'",
  ])("rejects %s, which is not an exact origin", (origin) => {
    expect(() => getDashboardContentSecurityPolicy([origin])).toThrow(
      `Invalid frame ancestor: ${origin}`,
    );
  });
});
