import { createManagementHandler } from "@monque/management";
import { Router } from "express";

import { createRequest, createUrl, readOrigin, sendResponse } from "./http.js";
import type { ManagementExpressContext, ManagementExpressRouterOptions } from "./types.js";

/**
 * Creates an Express router with the Management API: `/api/v1`, `/rpc` and `/openapi.json`.
 *
 * The router does not authenticate requests. Mount your authentication middleware before it.
 *
 * @example
 * ```typescript
 * app.use(
 *   "/monque",
 *   requireUser,
 *   createManagementExpressRouter({
 *     monque,
 *     authorize: ({ action, context: { res } }) =>
 *       action === "read" || res.locals["role"] === "operator",
 *   }),
 * );
 * ```
 */
export const createManagementExpressRouter = function createManagementExpressRouter(
  options: ManagementExpressRouterOptions,
): Router {
  // Hooks that expect the old value would decide with the wrong object.
  if ("context" in options) {
    throw new TypeError("The context option is gone. The hooks receive { req, res } as context");
  }

  const router = Router();
  const handle = createManagementHandler<ManagementExpressContext>(options);

  router.use(async (req, res, next) => {
    const origin = readOrigin(req);

    if (origin === undefined && /^\/(?:api\/v1|rpc)\//u.test(req.path)) {
      res.status(400).json({ error: "Invalid request URL" });

      return;
    }

    const url = origin === undefined ? undefined : createUrl(origin, req);

    const response =
      url &&
      (await handle(createRequest(url, req, res), {
        context: { req, res },
        basePath: req.baseUrl,
      }));

    if (!response) {
      next();

      return;
    }

    await sendResponse(res, response);
  });

  return router;
};
