import { createManagementSurface } from "@monque/management";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";

import { createRequest, createUrl, readOrigin, sendResponse } from "./http.js";
import { mountOpenApiRoute } from "./openapi.js";
import type { ManagementExpressRouterOptions } from "./types.js";

/**
 * Creates an Express router with the Management API: `/api/v1`, `/rpc` and `/openapi.json`.
 *
 * The router does not authenticate requests. Mount your authentication middleware before it.
 *
 * @template TContext - Type of the value that `context` returns and that the hooks receive.
 *
 * @example
 * ```typescript
 * app.use(
 *   "/monque",
 *   requireOperator,
 *   createManagementExpressRouter({
 *     monque,
 *     context: ({ res }) => ({ role: String(res.locals["role"]) }),
 *     authorize: ({ action, context }) => action === "read" || context.role === "operator",
 *   }),
 * );
 * ```
 */
export const createManagementExpressRouter = function createManagementExpressRouter<
  TContext = unknown,
>(options: ManagementExpressRouterOptions<TContext>): Router {
  const router = Router();
  // A copy would lose the options that a class instance inherits, for example `authorize`.
  const surface = createManagementSurface(options);
  const { openApi } = options;

  if (openApi !== false) {
    mountOpenApiRoute(router, openApi);
  }

  router.use(async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const origin = readOrigin(req);
    const rpc = req.path === "/rpc" || req.path.startsWith("/rpc/");

    if (origin === undefined && (rpc || req.path.startsWith("/api/v1/"))) {
      res.status(400).json({ error: "Invalid request URL" });

      return;
    }

    const url = origin === undefined ? undefined : createUrl(origin, req);
    const handler = rpc ? surface.rpcHandler : surface.openApiHandler;

    const result =
      url &&
      (await handler.handle(createRequest(url, req, res), {
        prefix: rpc ? "/rpc" : undefined,
        context: options.context ? { managementContext: await options.context({ req, res }) } : {},
      }));

    if (result?.matched !== true) {
      next();

      return;
    }

    await sendResponse(res, result.response);
  });

  return router;
};
