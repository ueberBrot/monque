// @effect-diagnostics unstableApiUsage:off
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

import { createManagementEffectHandler, createManagementEffectLayer } from "../../src/index.js";
import { makeOfflineScheduler } from "../setup/scheduler.js";

describe("portable handler", () => {
  it.effect("serves the API and its OpenAPI document under the base path", () =>
    Effect.gen(function* mountRoutes() {
      const monque = yield* makeOfflineScheduler("native-691");

      const routes = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(createManagementEffectLayer({ monque, basePath: "/ops/" })),
        ),
        (app) =>
          Effect.promise(async () => {
            await app.dispose();
          }),
      );

      const response = yield* Effect.promise(
        async () => await routes.handler(new Request("http://localhost/ops/api/v1/processing")),
      );

      expect(response.status).toBe(200);
      expect(yield* Effect.promise(async () => await response.json())).toStrictEqual({
        instanceId: "native-691",
        paused: false,
        globallyPaused: false,
      });

      const document = yield* Effect.promise(async () => {
        const documentResponse = await routes.handler(
          new Request("http://localhost/ops/openapi.json"),
        );

        return await documentResponse.json();
      });

      expect(document).toMatchObject({ servers: [{ url: "/ops" }] });
    }),
  );
});

describe("host request modifications", () => {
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
});

describe("host failures", () => {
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
