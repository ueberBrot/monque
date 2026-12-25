import { createManagementSurface } from "@monque/management";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";

import { createRequest, sendResponse } from "./http.js";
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
  const { context, openApi, ...managementOptions } = options;
  const surface = createManagementSurface(managementOptions);

  if (openApi !== false) {
    mountOpenApiRoute(router, openApi);
  }

  router.use(async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const rpc = req.path === "/rpc" || req.path.startsWith("/rpc/");
    const handler = rpc ? surface.rpcHandler : surface.openApiHandler;

    const result = await handler.handle(createRequest(req, res), {
      prefix: rpc ? "/rpc" : undefined,
      context: context === undefined ? {} : { managementContext: await context({ req, res }) },
    });

    if (!result.matched) {
      next();

      return;
    }

    await sendResponse(res, result.response);
  });

  return router;
};
