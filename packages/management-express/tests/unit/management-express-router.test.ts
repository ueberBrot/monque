import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout } from "node:timers/promises";
import type { BulkOperationResult, JobSelector } from "@monque/core";
import type { ManagementAuthorizationInput, ManagementMonque } from "@monque/management";
import { fromPartial } from "@total-typescript/shoehorn";
import express from "express";
import type { ErrorRequestHandler, Express, RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementExpressRouter } from "@/index";
import type { ManagementExpressOpenApiOptions, ManagementExpressRouterOptions } from "@/index";

const createManagementMonque = (overrides: Partial<ManagementMonque> = {}) =>
  fromPartial<ManagementMonque>({
    isRunning: () => true,
    getJobsWithCursor: async () =>
      await Promise.resolve({ jobs: [], cursor: null, hasNextPage: false, hasPreviousPage: false }),
    ...overrides,
  });

const createBulkAction = () =>
  vi
    .fn<(selector: JobSelector) => Promise<BulkOperationResult>>()
    .mockResolvedValue({ count: 2, errors: [] });

const createManagementApp = function createManagementApp<TContext>(
  options: ManagementExpressRouterOptions<TContext>,
): Express {
  const app = express();

  app.use("/monque", createManagementExpressRouter(options));

  return app;
};

const failHostCallback = (): never => {
  throw new Error("Host callback failed");
};

const sendErrorJson: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
};

const listen = async (app: Express) => {
  const server = createServer((req, res) => {
    app(req, res);
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();

  const isNetworkListener = (value: ReturnType<typeof server.address>): value is AddressInfo =>
    value !== null && "port" in new Object(value);

  if (!isNetworkListener(address)) {
    throw new Error("Expected a local HTTP listener");
  }

  return { server, port: address.port };
};

describe("Express Management Adapter", () => {
  it.each(["HTTP", "RPC"] as const)(
    "applies host authentication and request context to %s",
    async (transport) => {
      const app = express();
      app.use(
        "/custom",
        (req, res, next) => {
          if (req.get("x-session") !== "operator") {
            res.status(401).json({ error: "Sign in required" });

            return;
          }

          next();
        },
        createManagementExpressRouter({
          monque: createManagementMonque(),
          context: ({ req }) => req.get("x-session"),
          authorize: ({ context }) => context === "operator",
        }),
      );

      const send = () =>
        transport === "RPC"
          ? request(app).post("/custom/rpc/jobs").send({ json: {} })
          : request(app).get("/custom/api/v1/jobs");

      await send().expect(401, { error: "Sign in required" });
      const response = await send().set("x-session", "operator").expect(200);
      expect(response.body).toMatchObject(
        transport === "RPC" ? { json: { jobs: [] } } : { jobs: [] },
      );
    },
  );

  it.each([
    ["http", "http://ops.example.com", 200],
    ["https", "https://ops.example.com", 200],
    ["https", "https://dashboard.example.com", 200],
    ["http", "http://evil.example.com", 403],
  ])("answers a mutation over %s from the origin %s with %i", async (protocol, origin, status) => {
    const deleteJobs = createBulkAction();

    const app = createManagementApp({
      monque: createManagementMonque({ deleteJobs }),
      trustedOrigins: ["https://dashboard.example.com"],
    });

    app.set("trust proxy", true);

    await request(app)
      .post("/monque/api/v1/jobs/actions/delete")
      .set("Host", "ops.example.com")
      .set("X-Forwarded-Proto", protocol)
      .set("Origin", origin)
      .send({ name: "mail" })
      .expect(status);

    expect(deleteJobs).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it.each(["//evil.example.com", "/\\evil.example.com"])(
    "does not take the origin of a request from the path %s",
    async (path) => {
      const deleteJobs = createBulkAction();
      const app = createManagementApp({ monque: createManagementMonque({ deleteJobs }) });

      const response = await request(app)
        .post(`/monque${path}/api/v1/jobs/actions/delete`)
        .set("Host", "ops.example.com")
        .set("Origin", "http://evil.example.com")
        .send({ name: "mail" });

      expect(response.status).toBe(404);
      expect(deleteJobs).not.toHaveBeenCalled();
    },
  );

  it("uses the options that a class instance inherits", async () => {
    const deleteJobs = createBulkAction();

    class Options implements ManagementExpressRouterOptions<string> {
      public readonly monque = createManagementMonque({ deleteJobs });

      private readonly role = "operator";

      context() {
        return this.role;
      }

      authorize({ action, context }: ManagementAuthorizationInput<string>) {
        return action === "read" && context === this.role;
      }
    }

    const app = createManagementApp(new Options());

    await request(app).get("/monque/api/v1/jobs").expect(200);
    await request(app)
      .post("/monque/api/v1/jobs/actions/delete")
      .send({ name: "mail" })
      .expect(403, { error: "Action denied" });
    expect(deleteJobs).not.toHaveBeenCalled();
  });

  it.each([
    ["/monque/api/v1/health", 200],
    ["/monque/api/v1/jobs", 401],
    ["/monque/api/v1/health/../jobs", 404],
    ["/monque/api/v1/health/%2e%2e/jobs", 404],
    ["/monque/api/v1/%6Aobs", 404],
    ["/monque/api/v1/health/..\\jobs", 404],
  ])("answers %s behind a sign-in for all other paths with %i", async (path, status) => {
    const app = express();
    app.all("/monque/api/v1/jobs", (_req, res) => {
      res.sendStatus(401);
    });
    app.use("/monque", createManagementExpressRouter({ monque: createManagementMonque() }));
    const { server, port } = await listen(app);

    try {
      const received: PromiseWithResolvers<IncomingMessage> = Promise.withResolvers();
      httpRequest({ host: "127.0.0.1", path, port }, received.resolve)
        .on("error", received.reject)
        .end();
      const incoming = await received.promise;
      incoming.resume();

      expect(incoming.statusCode).toBe(status);
    } finally {
      await server[Symbol.asyncDispose]();
    }
  });

  it.each(["a b", "ops.example.com:99999", "user@ops.example.com", "ops.example.com/path", ""])(
    "answers 400 to the invalid Host header '%s'",
    async (host) => {
      const isRunning = vi.fn<ManagementMonque["isRunning"]>();

      const apps = [undefined, ["ops.example.com"]].map((allowedHosts) =>
        createManagementApp({
          monque: createManagementMonque({ isRunning }),
          ...(allowedHosts && { allowedHosts }),
        }),
      );

      await Promise.all(
        apps.map(async (app) => {
          await request(app)
            .get("/monque/api/v1/health")
            .set("Host", host)
            .expect(400, { error: "Invalid request URL" });
        }),
      );

      expect(isRunning).not.toHaveBeenCalled();
    },
  );

  it("leaves requests that it does not know to the host", async () => {
    const app = createManagementApp({ monque: createManagementMonque() });
    app.post("/monque/host-feature", (_req, res) => res.status(202).json({ accepted: true }));

    const response = await request(app)
      .post("/monque/host-feature")
      .set("Origin", "https://other.example.com")
      .send({});

    const withInvalidHost = await request(app).post("/monque/host-feature").set("Host", "a b");

    expect(response).toMatchObject({ status: 202, body: { accepted: true } });
    expect(withInvalidHost.status).toBe(202);
  });

  it("serves management routes only under the mount path", async () => {
    const app = createManagementApp({ monque: createManagementMonque({ isRunning: () => false }) });

    const mounted = await request(app).get("/monque/api/v1/health");
    const outside = await request(app).get("/api/v1/health");

    expect(mounted.body).toStrictEqual({ status: "unavailable", scheduler: { running: false } });
    expect(mounted.headers["content-type"]).toContain("json");
    expect(outside.status).toBe(404);
  });

  it.each<[string, RequestHandler[]]>([
    ["that no middleware read", []],
    ["that express.json() parsed", [express.json({ limit: "1mb" })]],
    ["that express.text() parsed", [express.text({ limit: "1mb", type: "*/*" })]],
    ["that express.raw() parsed", [express.raw({ limit: "1mb", type: "*/*" })]],
  ])("reads and limits a body %s", async (_, parsers) => {
    const cancelJobs = createBulkAction();
    const app = express();

    app.use(
      "/monque",
      ...parsers,
      createManagementExpressRouter({ monque: createManagementMonque({ cancelJobs }) }),
    );

    const cancel = (body: { name: string; createdBefore?: string }) =>
      request(app).post("/monque/api/v1/jobs/actions/cancel").send(body);

    await cancel({ name: "send-email", createdBefore: "2026-02-01T10:30:00.000Z" }).expect(200, {
      count: 2,
      errors: [],
    });
    await cancel({ name: "x".repeat(70_000) }).expect(413, { error: "Payload Too Large" });

    expect(cancelJobs).toHaveBeenCalledExactlyOnceWith({
      name: "send-email",
      createdBefore: new Date("2026-02-01T10:30:00.000Z"),
    });
  });

  it("measures a parsed body instead of its declared length", async () => {
    const cancelJobs = createBulkAction();
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    app.use(createManagementExpressRouter({ monque: createManagementMonque({ cancelJobs }) }));

    const response = await request(app)
      .post("/api/v1/jobs/actions/cancel")
      .set("Content-Type", "application/json")
      .send(`{"name":"mail"}${" ".repeat(70_000)}`);

    expect(response.status).toBe(200);
  });

  it("rejects an oversized chunked upload before it ends", async () => {
    const getJob = vi.fn<NonNullable<ManagementMonque["getJob"]>>().mockResolvedValue(null);
    const cancelJob = vi.fn<NonNullable<ManagementMonque["cancelJob"]>>().mockResolvedValue(null);
    const app = createManagementApp({ monque: createManagementMonque({ getJob, cancelJob }) });

    const { server, port } = await listen(app);
    let client: ReturnType<typeof httpRequest> | undefined;

    try {
      const received: PromiseWithResolvers<IncomingMessage> = Promise.withResolvers();
      client = httpRequest(
        {
          port,
          host: "127.0.0.1",
          method: "POST",
          path: "/monque/api/v1/jobs/507f1f77bcf86cd799439011/actions/cancel",
          headers: { "content-type": "application/json" },
        },
        received.resolve,
      );
      client.on("error", received.reject);
      client.write(Buffer.alloc(65_537, 32));
      const incoming = await received.promise;
      incoming.setEncoding("utf-8");
      const chunks: string[] = [];

      for await (const chunk of incoming) {
        chunks.push(String(chunk));
      }

      const response = { status: incoming.statusCode, body: chunks.join("") };

      expect(response.status).toBe(413);
      expect(JSON.parse(response.body)).toStrictEqual({ error: "Payload Too Large" });
      expect(getJob).not.toHaveBeenCalled();
      expect(cancelJob).not.toHaveBeenCalled();
    } finally {
      client?.destroy();
      server.closeAllConnections();
      await server[Symbol.asyncDispose]();
    }
  });

  it("ends a selected-jobs action when the client disconnects", async () => {
    const ids = Array.from({ length: 20 }, (_, index) => index.toString(16).padStart(24, "0"));
    const disconnected = Promise.withResolvers<undefined>();
    const controller = new AbortController();

    const getJob = vi.fn<ManagementMonque["getJob"]>(async () => {
      controller.abort();
      await disconnected.promise;

      return null;
    });

    const cancelJobs = createBulkAction();
    const cancelJob = vi.fn<NonNullable<ManagementMonque["cancelJob"]>>();
    const app = express();
    app.use((_req, res, next) => {
      res.once("close", () => {
        disconnected.resolve(undefined);
      });
      next();
    });
    app.use(
      createManagementExpressRouter({
        monque: createManagementMonque({ getJob, cancelJob, cancelJobs }),
      }),
    );
    const { server, port } = await listen(app);

    try {
      await expect(
        fetch(`http://127.0.0.1:${port}/api/v1/jobs/actions/selected`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "cancel", ids }),
          signal: controller.signal,
        }),
      ).rejects.toThrow("aborted");
      await disconnected.promise;
      const started = getJob.mock.calls.length;
      await setTimeout(20);
      expect(getJob).toHaveBeenCalledTimes(started);
      expect(started).toBeLessThan(ids.length);
    } finally {
      await server[Symbol.asyncDispose]();
    }
  });

  it("starts no action if the client disconnects during the authentication", async () => {
    const authenticated = Promise.withResolvers<undefined>();
    const controller = new AbortController();
    const getJob = vi.fn<ManagementMonque["getJob"]>().mockResolvedValue(null);
    const cancelJobs = createBulkAction();
    const cancelJob = vi.fn<NonNullable<ManagementMonque["cancelJob"]>>();
    const app = express();
    app.use(express.json());
    app.use(async (_req, res, next) => {
      controller.abort();
      await once(res, "close");
      authenticated.resolve(undefined);
      next();
    });
    app.use(
      createManagementExpressRouter({
        monque: createManagementMonque({ getJob, cancelJob, cancelJobs }),
      }),
    );
    const { server, port } = await listen(app);

    try {
      await expect(
        fetch(`http://127.0.0.1:${port}/api/v1/jobs/actions/selected`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "cancel", ids: ["0".repeat(24)] }),
          signal: controller.signal,
        }),
      ).rejects.toThrow("aborted");
      await authenticated.promise;
      await setTimeout(20);
      expect(getJob).not.toHaveBeenCalled();
    } finally {
      await server[Symbol.asyncDispose]();
    }
  });

  it.each([
    ["/", "/openapi.json"],
    ["/monque", "/monque/openapi.json"],
  ])("names its mount path %s as the server of the OpenAPI document", async (mount, path) => {
    const app = express();
    app.use(mount, createManagementExpressRouter({ monque: createManagementMonque() }));

    const response = await request(app).get(path).expect(200).expect("content-type", /json/u);

    expect(response.body).toMatchObject({
      info: { title: "Monque Management API" },
      servers: [{ url: mount }],
    });
    expect(response.body).toHaveProperty(["paths", "/api/v1/health"]);
  });

  it("serves the OpenAPI document at the configured path with the configured server", async () => {
    const app = createManagementApp({
      monque: createManagementMonque(),
      openApi: {
        path: "docs/openapi.json",
        serverUrl: "https://ops.example.test/monque",
      },
    });

    const response = await request(app).get("/monque/docs/openapi.json").expect(200);

    expect(response.body).toHaveProperty("servers", [{ url: "https://ops.example.test/monque" }]);
    await request(app).get("/monque/openapi.json").expect(404);
  });

  it("resolves the server of the OpenAPI document from the request", async () => {
    const app = createManagementApp({
      monque: createManagementMonque(),
      openApi: {
        serverUrl: async ({ req, res }) => {
          res.setHeader("x-openapi-server-source", "resolver");

          return await Promise.resolve(
            `https://${req.get("x-forwarded-host") ?? req.get("host")}${req.baseUrl}`,
          );
        },
      },
    });

    const response = await request(app)
      .get("/monque/openapi.json")
      .set("x-forwarded-host", "ops.example.test")
      .expect(200)
      .expect("x-openapi-server-source", "resolver");

    expect(response.body).toHaveProperty("servers", [{ url: "https://ops.example.test/monque" }]);
  });

  it("calls the server URL resolver as a method of its options", async () => {
    const openApi: ManagementExpressOpenApiOptions = {
      path: "/docs.json",
      serverUrl() {
        return `https://ops.example.test${this.path ?? ""}`;
      },
    };

    const app = createManagementApp({ monque: createManagementMonque(), openApi });

    const response = await request(app).get("/monque/docs.json").expect(200);

    expect(response.body).toHaveProperty("servers", [
      { url: "https://ops.example.test/docs.json" },
    ]);
  });

  it("serves no OpenAPI document when it is disabled", async () => {
    const app = createManagementApp({ monque: createManagementMonque(), openApi: false });

    const document = await request(app).get("/monque/openapi.json");
    const health = await request(app).get("/monque/api/v1/health");

    expect([document.status, health.status]).toStrictEqual([404, 200]);
  });

  it.each([
    ["server URL resolver", "/monque/openapi.json"],
    ["context factory", "/monque/api/v1/health"],
  ])("passes an error of the %s to the Express error handler", async (_, path) => {
    const app = createManagementApp({
      monque: createManagementMonque(),
      context: failHostCallback,
      openApi: { serverUrl: failHostCallback },
    });

    app.use(sendErrorJson);

    const response = await request(app).get(path);

    expect(response).toMatchObject({ status: 500, body: { error: "Host callback failed" } });
  });
});
