import {
  getDashboardAssetDirectory,
  getDashboardContentSecurityPolicy,
  getDashboardHtmlEntrypointPath,
  parseDashboardRuntimeConfig,
  renderDashboardHtml,
  shouldServeDashboardHtml,
} from "@monque/dashboard";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpEffect, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

import type { DashboardEffectOptions } from "./options.js";

const ASSETS_PREFIX = "/assets/";

/** Reasons that mean a wrong path in the request. The others are failures of the host. */
const WRONG_PATH_REASONS = new Set<string>(["NotFound", "BadArgument", "BadResource"]);

/**
 * Creates a Layer that adds the Dashboard to the `HttpRouter` of your application.
 *
 * It does not serve the Management API and does not authenticate requests. Provide `FileSystem`,
 * `Path` and `HttpPlatform` for each request.
 */
export const createDashboardEffectLayer = <E = never, R = never>(
  options: DashboardEffectOptions<E, R>,
) => {
  const { basePath, frameAncestors, pollingIntervalMs } = options;
  const config = parseDashboardRuntimeConfig({ apiBaseUrl: "/", basePath, pollingIntervalMs });
  const contentSecurityPolicy = getDashboardContentSecurityPolicy(frameAncestors);

  const handler = Effect.gen(function* serveDashboard() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    if (request.method !== "GET" && request.method !== "HEAD") {
      return HttpServerResponse.empty({ status: 404 });
    }

    // The router can match a path without decoding all of it, for example after a semicolon.
    const decoded = yield* Effect.option(
      Effect.try(() => decodeURIComponent(request.url.replace(/\?.*/u, ""))),
    );

    if (Option.isNone(decoded)) {
      return HttpServerResponse.empty({ status: 404 });
    }

    const pathname = decoded.value;

    if (pathname.startsWith(ASSETS_PREFIX)) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const isBelow = (relative: string): boolean =>
        relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);

      return yield* Effect.gen(function* serveAsset() {
        const root = yield* fs.realPath(path.join(getDashboardAssetDirectory(), "assets"));
        const file = path.join(root, pathname.slice(ASSETS_PREFIX.length));

        // The file system can fail for a path outside, so the status must not depend on it.
        if (!isBelow(path.relative(root, file))) {
          return HttpServerResponse.empty({ status: 404 });
        }

        const target = yield* fs.realPath(file);

        if (!isBelow(path.relative(root, target))) {
          return HttpServerResponse.empty({ status: 404 });
        }

        return yield* HttpServerResponse.file(target, {
          headers: { "cache-control": "public, max-age=31536000, immutable" },
        });
      }).pipe(
        Effect.catchIf(
          ({ reason }) =>
            WRONG_PATH_REASONS.has(reason._tag) ||
            // Effect has no reason of its own for a path that is too long.
            (Predicate.hasProperty(reason.cause, "code") && reason.cause.code === "ENAMETOOLONG"),
          () => Effect.succeed(HttpServerResponse.empty({ status: 404 })),
        ),
      );
    }

    if (!shouldServeDashboardHtml(pathname)) {
      return HttpServerResponse.empty({ status: 404 });
    }

    const apiBaseUrl = Effect.isEffect(options.apiBaseUrl)
      ? yield* options.apiBaseUrl
      : options.apiBaseUrl;

    const runtimeConfig = parseDashboardRuntimeConfig({ ...config, apiBaseUrl });
    const fs = yield* FileSystem.FileSystem;
    const template = yield* fs.readFileString(getDashboardHtmlEntrypointPath());

    // A middleware of the host sets its headers after this handler and would replace this one.
    yield* HttpEffect.appendPreResponseHandler((_request, response) =>
      Effect.succeed(
        HttpServerResponse.appendHeader(response, "content-security-policy", contentSecurityPolicy),
      ),
    );

    return HttpServerResponse.text(renderDashboardHtml(template, runtimeConfig), {
      contentType: "text/html",
      headers: { "cache-control": "no-store" },
    });
  });

  return HttpRouter.addAll([HttpRouter.route("*", "/*", handler)], { prefix: config.basePath });
};
