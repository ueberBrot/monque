// @effect-diagnostics unstableApiUsage:off
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { getDashboardAssetDirectory, parseDashboardRuntimeConfig } from "@monque/dashboard";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Etag, HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { createDashboardEffectLayer } from "../../src/index";
import type { DashboardEffectOptions } from "../../src/index";

interface IdentityService {
  readonly service: "Identity";
}

const Identity = Context.Service<IdentityService, string>("test/Identity");

type Options = DashboardEffectOptions<never, IdentityService | HttpServerRequest.HttpServerRequest>;

const serve = (
  options: Options,
  middleware: Layer.Layer<never, never, HttpRouter.HttpRouter> = Layer.empty,
  fileSystem: Layer.Layer<FileSystem.FileSystem> = NodeFileSystem.layer,
) => {
  const app = HttpRouter.toWebHandler(
    createDashboardEffectLayer(options).pipe(
      HttpRouter.provideRequest(
        Layer.mergeAll(
          HttpPlatform.layer.pipe(Layer.provide([fileSystem, Etag.layerWeak])),
          fileSystem,
          Path.layer,
          Layer.succeed(Identity, "operator"),
        ),
      ),
      Layer.provide(middleware),
    ),
  );

  onTestFinished(async () => {
    await app.dispose();
  });

  return async (url: string, init?: RequestInit) =>
    await app.handler(new Request(`http://localhost${url}`, init));
};

const makeClient = (
  options: Partial<Options> = {},
  ...layers: [middleware?: Parameters<typeof serve>[1], fileSystem?: Parameters<typeof serve>[2]]
) => serve({ basePath: "/ops/ui", apiBaseUrl: "/control", ...options }, ...layers);

const readRuntimeConfig = (html: string) =>
  parseDashboardRuntimeConfig(
    JSON.parse(/_CONFIG__ = (?<config>\{.*?\});<\/script>/u.exec(html)?.[1] ?? ""),
  );

describe("Dashboard Effect", () => {
  it.each(["", "/queue-views/email%2Esend"])(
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

  it("reads its options from a class with getters", async () => {
    class Settings implements Options {
      readonly basePath = "/ops/ui";
      readonly apiBaseUrl = "/control";
      readonly #interval = 15_000;
      get pollingIntervalMs() {
        return this.#interval;
      }
    }

    const page = await serve(new Settings())("/ops/ui");
    expect(readRuntimeConfig(await page.text()).pollingIntervalMs).toBe(15_000);
  });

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
    ["GET", "/ops/ui/assets/missing.js"],
    ["GET", "/ops/ui/api/v1/jobs"],
    ["GET", "/ops/ui/assets/%2e%2e%2findex.html"],
    ["GET", "/ops/ui/assets/%00.js"],
    ["GET", "/ops/ui/jobs;%ZZ"],
    ["POST", "/ops/ui/jobs"],
  ])("answers %s %s with 404 and no page", async (method, url) => {
    const response = await makeClient()(url, { method });

    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toBe("");
  });

  it("answers a path below a file and a path that is too long with 404", async () => {
    const send = makeClient();
    const page = await send("/ops/ui");
    const asset = /src="(?<asset>[^" ]+\.js)"/u.exec(await page.text())?.[1] ?? "";
    const child = await send(`${asset}/child.js`);
    const tooLong = await send(`/ops/ui/assets/${"a".repeat(300)}.js`);

    expect([child.status, tooLong.status]).toStrictEqual([404, 404]);
  });

  it.each(["PermissionDenied", "Unknown"] as const)(
    "answers an asset with 500 when the file system fails with %s",
    async (_tag) => {
      const send = makeClient(
        {},
        Layer.empty,
        FileSystem.layerNoop({
          realPath: (file) =>
            file.endsWith("/assets")
              ? Effect.succeed(file)
              : Effect.fail(
                  PlatformError.systemError({ _tag, module: "FileSystem", method: "realPath" }),
                ),
        }),
      );

      const response = await send("/ops/ui/assets/index.js");
      const outside = await send("/ops/ui/assets/..%2f..%2fprivate");

      expect(response.status).toBe(500);
      expect(outside.status).toBe(404);
    },
  );

  it("lets only its own origin and the given origins embed the page", async () => {
    const page = await makeClient()("/ops/ui");

    const embedded = await makeClient({ frameAncestors: ["https://portal.example.com"] })(
      "/ops/ui",
    );

    expect(page.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
    expect(embedded.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'self' https://portal.example.com",
    );
  });

  it("adds its policy to the Content-Security-Policy that a middleware of the host sets", async () => {
    const send = makeClient(
      {},
      HttpRouter.middleware(
        Effect.map(HttpServerResponse.setHeader("content-security-policy", "default-src 'self'")),
        { global: true },
      ),
    );

    const response = await send("/ops/ui");

    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self', frame-ancestors 'self'",
    );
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
