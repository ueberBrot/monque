import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { getDashboardAssetDirectory, parseDashboardRuntimeConfig } from "@monque/dashboard";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Etag, HttpPlatform, HttpRouter, HttpServerRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { createDashboardEffectLayer } from "../../src/index";
import type { DashboardEffectOptions } from "../../src/index";

class Identity extends Context.Service<Identity, string>()("test/Identity") {}

const makeClient = (
  options: Partial<
    DashboardEffectOptions<never, Identity | HttpServerRequest.HttpServerRequest>
  > = {},
) => {
  const app = HttpRouter.toWebHandler(
    createDashboardEffectLayer({ basePath: "/ops/ui", apiBaseUrl: "/control", ...options }).pipe(
      HttpRouter.provideRequest(
        Layer.mergeAll(
          HttpPlatform.layer.pipe(Layer.provide([NodeFileSystem.layer, Etag.layerWeak])),
          NodeFileSystem.layer,
          Path.layer,
          Layer.succeed(Identity, "operator"),
        ),
      ),
    ),
  );

  onTestFinished(async () => {
    await app.dispose();
  });

  return async (url: string, init?: RequestInit) =>
    await app.handler(new Request(`http://localhost${url}`, init));
};

const readRuntimeConfig = (html: string) =>
  parseDashboardRuntimeConfig(
    JSON.parse(/_CONFIG__ = (?<config>\{.*?\});<\/script>/u.exec(html)?.[1] ?? ""),
  );

describe("Dashboard Effect", () => {
  it.each(["", "/jobs/a.b", "/queue-views/email%2Esend"])(
    "serves the page with its runtime configuration at %j",
    async (pathname) => {
      const send = makeClient({ pollingIntervalMs: 15_000 });
      const page = await send(`/ops/ui${pathname}`);
      const head = await send(`/ops/ui${pathname}`, { method: "HEAD" });

      expect([page.status, head.status]).toStrictEqual([200, 200]);
      expect(page.headers.get("content-type")).toContain("html");
      expect(page.headers.get("cache-control")).toBe("no-store");
      expect(readRuntimeConfig(await page.text())).toStrictEqual({
        apiBaseUrl: "/control",
        basePath: "/ops/ui",
        pollingIntervalMs: 15_000,
      });
      await expect(head.text()).resolves.toBe("");
    },
  );

  it.each(["/", "/ops/ui"])(
    "serves immutable assets for a page mounted at %s",
    async (basePath) => {
      const send = makeClient({ basePath });
      const prefix = basePath === "/" ? "" : basePath;
      const page = await send(`${prefix}/jobs/job-123`);
      const asset = /src="(?<asset>[^" ]+\.js)"/u.exec(await page.text())?.[1] ?? "";
      const get = await send(asset);
      const head = await send(asset, { method: "HEAD" });

      expect(asset.startsWith(`${prefix}/assets/`)).toBe(true);
      expect([get.status, head.status]).toStrictEqual([200, 200]);
      expect(get.headers.get("content-type")).toContain("javascript");
      expect(get.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(head.headers.get("content-length")).toBe(get.headers.get("content-length"));
    },
  );

  it.each([
    "/ops/ui/assets/missing.js",
    "/ops/ui/assets",
    "/ops/ui/api/v1/jobs",
    "/ops/ui/unknown.js",
    "/ops/ui/assets/%2e%2e%2findex.html",
    "/ops/ui/assets/%5cindex.js",
    "/ops/ui/assets/%00.js",
    "/ops/ui/jobs;%ZZ",
    "/control/rpc/health",
  ])("answers %s with 404 and no page", async (url) => {
    const response = await makeClient()(url);

    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toBe("");
  });

  it("answers a write with 404", async () => {
    const response = await makeClient()("/ops/ui/jobs", { method: "POST" });

    expect(response.status).toBe(404);
  });

  it("resolves the API base URL with the services and the headers of each request", async () => {
    const send = makeClient({
      apiBaseUrl: Effect.gen(function* resolveManagement() {
        const identity = yield* Identity;
        const request = yield* HttpServerRequest.HttpServerRequest;

        return `/${identity}/${request.headers["x-tenant"]}`;
      }),
    });

    const response = await send("/ops/ui/jobs", { headers: { "x-tenant": "tenant-a" } });

    expect(readRuntimeConfig(await response.text()).apiBaseUrl).toBe("/operator/tenant-a");
  });

  it("does not follow a symlink out of the asset directory", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "dashboard-secret-"));
    const link = path.join(getDashboardAssetDirectory(), "assets", "test-outside.txt");

    onTestFinished(async () => {
      await rm(link, { force: true });
      await rm(directory, { recursive: true, force: true });
    });

    await writeFile(path.join(directory, "secret.txt"), "private host data");
    await symlink(path.join(directory, "secret.txt"), link);

    const response = await makeClient()("/ops/ui/assets/test-outside.txt");

    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toBe("");
  });
});
