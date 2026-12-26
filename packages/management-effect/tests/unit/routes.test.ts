// @effect-diagnostics unstableApiUsage:off
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

import { createManagementEffectHandler, createManagementEffectLayer } from "../../src/index.js";
import type { ManagementEffectOptions } from "../../src/index.js";
import { makeOfflineScheduler } from "../setup/scheduler.js";

/** Mounts the routes on the router of an application. */
const mount = Effect.fnUntraced(function* mount(options: Partial<ManagementEffectOptions> = {}) {
  const monque = yield* makeOfflineScheduler("routes");

  const app = yield* Effect.acquireRelease(
    Effect.sync(() => HttpRouter.toWebHandler(createManagementEffectLayer({ monque, ...options }))),
    ({ dispose }) => Effect.promise(dispose),
  );

  return (path: string, init?: RequestInit) =>
    Effect.promise(async () => await app.handler(new Request(`http://localhost${path}`, init)));
});

const readJson = (response: Response) => Effect.promise(async () => await response.json());

describe("management routes", () => {
  it.effect("serve the API and its OpenAPI document under the base path", () =>
    Effect.gen(function* mountRoutes() {
      const send = yield* mount({ basePath: "/ops/" });
      const state = yield* send("/ops/api/v1/processing");
      const document = yield* send("/ops/openapi.json");
      const outside = yield* send("/api/v1/processing");

      expect(yield* readJson(state)).toStrictEqual({
        instanceId: "routes",
        paused: false,
        globallyPaused: false,
      });
      expect(yield* readJson(document)).toMatchObject({ servers: [{ url: "/ops" }] });
      expect(outside.status).toBe(404);
    }),
  );

  it.effect("serve the OpenAPI document at the configured path with the configured server", () =>
    Effect.gen(function* configuredDocument() {
      const send = yield* mount({
        openApi: { path: "/docs.json", serverUrl: "https://ops.example.test" },
      });

      const document = yield* send("/docs.json");
      const posted = yield* send("/docs.json", { method: "POST" });

      expect(yield* readJson(document)).toMatchObject({
        servers: [{ url: "https://ops.example.test" }],
      });
      expect(posted.status).toBe(405);
      expect(posted.headers.get("allow")).toBe("GET, HEAD");
    }),
  );

  it.effect("serve no OpenAPI document when it is disabled", () =>
    Effect.gen(function* disabledDocument() {
      const send = yield* mount({ openApi: false });
      const document = yield* send("/openapi.json");

      expect(document.status).toBe(404);
    }),
  );
});

describe("management handler", () => {
  it.effect("uses the URL that the host middleware changed", () =>
    Effect.gen(function* requestModifications() {
      const monque = yield* makeOfflineScheduler("modified");

      const request = HttpServerRequest.fromWeb(
        new Request("http://localhost/original", {
          method: "POST",
          body: JSON.stringify({ instanceId: "modified" }),
          headers: { "content-type": "application/json", origin: "http://localhost" },
        }),
      ).modify({ url: "/ops/api/v1/processing/actions/pause" });

      const response = yield* createManagementEffectHandler({
        monque,
        basePath: "/ops",
      }).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request));

      expect(response.status).toBe(200);
    }),
  );

  it.effect.each([
    ["/ops/api/v1/health?verbose=1", 200],
    ["/ops/x/../api/v1/health", 404],
    ["/ops/x/%2e%2e/api/v1/health", 404],
    ["/ops\\api/v1/health", 404],
  ] as const)("answers the original path %s with %i", ([url, status]) =>
    Effect.gen(function* originalPath() {
      const monque = yield* makeOfflineScheduler("original-path");
      const request = HttpServerRequest.fromWeb(new Request("http://localhost")).modify({ url });

      const response = yield* createManagementEffectHandler({ monque, basePath: "/ops" }).pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, request),
      );

      expect(response.status).toBe(status);
    }),
  );

  it.effect.each([
    "a b",
    "localhost:99999",
    "user@localhost",
    ":secret@localhost",
    "localhost/path",
    "localhost?query",
    "",
  ])("answers 400 to the invalid Host header '%s'", (host) =>
    Effect.gen(function* invalidHost() {
      const send = yield* mount({ allowedHosts: ["localhost"] });
      const response = yield* send("/api/v1/health", { headers: { host } });

      expect(response.status).toBe(400);
      expect(yield* readJson(response)).toStrictEqual({ error: "Invalid request URL" });
    }),
  );

  it.effect("fails with the error of the context hook", () =>
    Effect.gen(function* contextFailure() {
      const monque = yield* makeOfflineScheduler("context-error");
      const failure = new Error("host context failed");

      const result = yield* createManagementEffectHandler({
        monque,
        context: () => Effect.fail(failure),
      }).pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(new Request("http://localhost/api/v1/processing")),
        ),
        Effect.flip,
      );

      expect(result).toBe(failure);
    }),
  );
});
