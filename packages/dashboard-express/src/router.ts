import { readFileSync } from "node:fs";
import path from "node:path";
import {
  getDashboardAssetDirectory,
  getDashboardContentSecurityPolicy,
  getDashboardHtmlEntrypointPath,
  parseDashboardRuntimeConfig,
  renderDashboardHtml,
  shouldServeDashboardHtml,
} from "@monque/dashboard";
import { Router, static as serveStatic } from "express";

import type { DashboardExpressRouterOptions } from "./types.js";

/**
 * Creates an Express router that serves the Dashboard.
 *
 * It does not authenticate requests. Mount your authentication middleware before it.
 *
 * @example
 * ```typescript
 * app.use(
 *   "/monque",
 *   requireOperator,
 *   createManagementExpressRouter({ monque }),
 *   createDashboardExpressRouter(),
 * );
 * ```
 */
export const createDashboardExpressRouter = function createDashboardExpressRouter(
  options: DashboardExpressRouterOptions = {},
): Router {
  const router = Router();
  const assetDirectory = getDashboardAssetDirectory();
  const htmlTemplate = readFileSync(getDashboardHtmlEntrypointPath(), "utf-8");
  const contentSecurityPolicy = getDashboardContentSecurityPolicy(options.frameAncestors);

  router.use(
    "/assets",
    serveStatic(path.join(assetDirectory, "assets"), {
      immutable: true,
      index: false,
      maxAge: "1y",
    }),
  );
  router.use(async (req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || !shouldServeDashboardHtml(req.path)) {
      next();

      return;
    }

    const basePath = req.baseUrl || "/";
    const { apiBaseUrl = basePath } = options;

    const runtimeConfig = parseDashboardRuntimeConfig({
      basePath,
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- The option is a typed string or resolver, not unparsed input.
      apiBaseUrl: await (typeof apiBaseUrl === "string"
        ? apiBaseUrl
        : apiBaseUrl.call(options, { req, res })),
      pollingIntervalMs: options.pollingIntervalMs,
    });

    res.setHeader("Cache-Control", "no-store");
    res.append("Content-Security-Policy", contentSecurityPolicy);
    res.type("html").send(renderDashboardHtml(htmlTemplate, runtimeConfig));
  });

  return router;
};
