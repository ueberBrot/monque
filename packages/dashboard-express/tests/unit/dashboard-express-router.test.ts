import { parseDashboardRuntimeConfig } from "@monque/dashboard";
import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import request from "supertest";
import { describe, expect, it } from "vite-plus/test";

import { createDashboardExpressRouter } from "@/index";
import type { DashboardExpressRouterOptions } from "@/index";

const createDashboardApp = (
  options: Partial<DashboardExpressRouterOptions> = {},
  mountPath = "/dashboard",
): Express => {
  const app = express();
  app.use(mountPath, createDashboardExpressRouter({ apiBaseUrl: "/ops", ...options }));

  return app;
};

const readRuntimeConfig = (html: string) =>
  parseDashboardRuntimeConfig(
    JSON.parse(/_CONFIG__ = (?<config>\{.*?\});<\/script>/u.exec(html)?.[1] ?? ""),
  );

const sendErrorJson: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
};

describe("Dashboard Express Adapter", () => {
  it.each(["", "/jobs/a.b"])(
    "serves the page with its runtime configuration at %j",
    async (path) => {
      const app = createDashboardApp({ pollingIntervalMs: 15_000 });
      const response = await request(app).get(`/dashboard${path}`).expect(200);

      expect(readRuntimeConfig(response.text)).toStrictEqual({
        apiBaseUrl: "/ops",
        basePath: "/dashboard",
        pollingIntervalMs: 15_000,
      });
      expect(response.headers["content-type"]).toContain("html");
      expect(response.headers["cache-control"]).toBe("no-store");
    },
  );

  it.each(["/", "/ops/queue"])(
    "serves immutable assets for a page mounted at %s",
    async (mountPath) => {
      const app = createDashboardApp({}, mountPath);
      const prefix = mountPath === "/" ? "" : mountPath;
      const page = await request(app).get(`${prefix}/jobs/job-123`).expect(200);
      const source = /src="(?<source>[^"]+\.js)"/u.exec(page.text)?.[1] ?? "";
      const asset = await request(app).get(source).expect(200);

      expect(source.startsWith(`${prefix}/assets/`)).toBe(true);
      expect(asset.headers["content-type"]).toContain("javascript");
      expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    },
  );

  it.each([
    ["GET", "/dashboard/assets/missing.js"],
    ["POST", "/dashboard/jobs"],
  ] as const)("leaves %s %s to the host", async (method, path) => {
    const app = createDashboardApp();
    app.use((_req, res) => res.status(404).json({ host: true }));
    const response = await (method === "GET" ? request(app).get(path) : request(app).post(path));

    expect(response).toMatchObject({ status: 404, body: { host: true } });
  });

  it("lets only its own origin and the given origins embed the page", async () => {
    const page = await request(createDashboardApp()).get("/dashboard").expect(200);
    const app = createDashboardApp({ frameAncestors: ["https://portal.example.com"] });
    const embedded = await request(app).get("/dashboard").expect(200);

    expect(page.headers["content-security-policy"]).toBe("frame-ancestors 'self'");
    expect(embedded.headers["content-security-policy"]).toBe(
      "frame-ancestors 'self' https://portal.example.com",
    );
  });

  it("keeps the Content-Security-Policy of the host", async () => {
    const app = express();
    app.use((_req, res, next) => {
      res.setHeader("Content-Security-Policy", "default-src 'self'");
      next();
    });
    app.use(createDashboardApp());

    const response = await request(app).get("/dashboard").expect(200);

    expect(response.headers["content-security-policy"]).toBe(
      "default-src 'self', frame-ancestors 'self'",
    );
  });

  it("resolves the API base URL for each request", async () => {
    const app = createDashboardApp(
      { apiBaseUrl: ({ req }) => req.get("x-api-base-url") ?? "/ops" },
      "/",
    );

    const response = await request(app).get("/jobs").set("x-api-base-url", "/tenant").expect(200);

    expect(readRuntimeConfig(response.text)).toStrictEqual({
      apiBaseUrl: "/tenant",
      basePath: "/",
    });
  });

  it.each(["/", "/monque"])("uses its mount path %s as the API base URL", async (mountPath) => {
    const app = express().use(mountPath, createDashboardExpressRouter());
    const response = await request(app).get(mountPath).expect(200);

    expect(readRuntimeConfig(response.text)).toStrictEqual({
      apiBaseUrl: mountPath,
      basePath: mountPath,
    });
  });

  it("keeps `this` of a resolver that is a method", async () => {
    class Options implements DashboardExpressRouterOptions {
      private readonly prefix = "/tenant";

      public apiBaseUrl(): string {
        return this.prefix;
      }
    }

    const app = express().use("/dashboard", createDashboardExpressRouter(new Options()));
    const response = await request(app).get("/dashboard").expect(200);

    expect(readRuntimeConfig(response.text).apiBaseUrl).toBe("/tenant");
  });

  it.each<[string, NonNullable<DashboardExpressRouterOptions["apiBaseUrl"]>, string]>([
    ["an invalid API base URL", () => "https://[", "apiBaseUrl must be"],
    [
      "a resolver failure",
      () => {
        throw new Error("Resolver failed");
      },
      "Resolver failed",
    ],
  ])("passes %s to the Express error handler", async (_, apiBaseUrl, message) => {
    const app = createDashboardApp({ apiBaseUrl });
    app.use(sendErrorJson);
    const response = await request(app).get("/dashboard/jobs");

    expect(response.status).toBe(500);
    expect(response.text).toContain(message);
  });
});
