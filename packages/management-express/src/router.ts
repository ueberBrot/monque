import { createManagementSurface } from "@monque/management";
import type { ManagementOptions } from "@monque/management";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";

import { createRequest, createUrl, sendResponse } from "./http.js";
import { mountOpenApiRoute } from "./openapi.js";
import type { ManagementExpressRouterOptions } from "./types.js";

/** Object rest and spread would lose the options that a class instance inherits, for example `authorize`. */
const copyManagementOptions = function copyManagementOptions<TContext>(
  options: ManagementOptions<TContext>,
): ManagementOptions<TContext> {
  const {
    monque,
    maxBodySize,
    trustedOrigins,
    readOnly,
    parallelCapabilityChecks,
    authorize,
    serializePayload,
    serializePayloadByJobName,
  } = options;

  return {
    monque,
    ...(maxBodySize !== undefined && { maxBodySize }),
    ...(trustedOrigins !== undefined && { trustedOrigins }),
    ...(readOnly !== undefined && { readOnly }),
    ...(parallelCapabilityChecks !== undefined && { parallelCapabilityChecks }),
    ...(serializePayloadByJobName !== undefined && { serializePayloadByJobName }),
    ...(authorize !== undefined && { authorize: authorize.bind(options) }),
    ...(serializePayload !== undefined && { serializePayload: serializePayload.bind(options) }),
  };
};

/**
 * Creates an Express router for the Monque Management Surface.
 *
 * Mount the returned router in the host Express application at the path where operators
 * should access management endpoints. Management API routes are served by the oRPC OpenAPI
 * HTTP handler from `@monque/management`, so the Express adapter follows the same
 * Management Route Map contract and response DTOs as other Management Adapters.
 *
 * By default, the router also serves OpenAPI JSON at `/openapi.json` relative to the mount
 * path. Disable that route with `openApi: false`, or configure its path and server URL with
 * `openApi`.
 *
 * Authentication belongs to the host Express app. Mount authentication middleware before
 * this router, then use `context` and the framework-neutral `authorize` hook for
 * action-grained Management Surface authorization.
 *
 * @template TContext - Application-specific context exposed to management hooks.
 * @param options - Monque Management Surface options plus Express adapter options.
 * @returns An Express router that can be mounted with `app.use()`.
 *
 * @example Basic mount.
 * ```typescript
 * app.use(
 * 	'/monque',
 * 	createManagementExpressRouter({
 * 		monque,
 * 	}),
 * );
 * ```
 *
 * @example Host authentication plus request context.
 * ```typescript
 * app.use(
 * 	'/monque',
 * 	requireOperator,
 * 	createManagementExpressRouter<{ userId: string; role: string }>({
 * 		monque,
 * 		context: ({ req }) => ({
 * 			userId: req.get('x-user-id') ?? 'anonymous',
 * 			role: req.get('x-role') ?? 'viewer',
 * 		}),
 * 		authorize: ({ action, context }) => {
 * 			return context.role === 'operator' || action === 'read';
 * 		},
 * 	}),
 * );
 * ```
 *
 * @example Custom OpenAPI JSON path and public server URL.
 * ```typescript
 * app.use(
 * 	'/internal/management',
 * 	createManagementExpressRouter({
 * 		monque,
 * 		openApi: {
 * 			path: '/docs/openapi.json',
 * 			serverUrl: 'https://ops.example.com/internal/management',
 * 		},
 * 	}),
 * );
 * ```
 */
export const createManagementExpressRouter = function createManagementExpressRouter<
  TContext = unknown,
>(options: ManagementExpressRouterOptions<TContext>): Router {
  const router = Router();
  const surface = createManagementSurface(copyManagementOptions(options));
  const { context, openApi } = options;
  mountOpenApiRoute(router, openApi);

  // oxlint-disable-next-line oxc/no-async-endpoint-handlers -- Express 5 supports Promise-returning handlers.
  router.use(async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const url = createUrl(req);
      const rpc = req.path === "/rpc" || req.path.startsWith("/rpc/");
      const handler = rpc ? surface.rpcHandler : surface.openApiHandler;

      const result =
        url &&
        (await handler.handle(createRequest(url, req), {
          prefix: rpc ? "/rpc" : undefined,
          context:
            context === undefined
              ? {}
              : { managementContext: await context.call(options, { req, res }) },
        }));

      if (result?.matched !== true) {
        next();

        return;
      }

      await sendResponse(res, result.response);
    } catch (error) {
      /* oxlint-disable node/callback-return -- The terminal Express error callback ends the handler. */
      next(error);
      /* oxlint-enable node/callback-return */
    }
  });

  return router;
};
