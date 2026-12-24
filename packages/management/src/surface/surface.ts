import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type {
  FriendlyStandardHandlerHandleOptions,
  StandardHandlerInterceptorOptions,
} from "@orpc/server/standard";

import { createManagementRouter } from "../orpc/index.js";
import { createLimitedRequest } from "./body-limit.js";
import { isTrustedMutationRequest, parseTrustedOrigins } from "./csrf.js";
import type { ManagementOpenApiContext, ManagementOptions, ManagementSurface } from "./types.js";

/**
 * Create protected RPC and OpenAPI handlers over one Management router.
 *
 * The returned handler can be mounted by any framework that can provide a standard
 * `Request` object. Pass application request state through `managementContext` when
 * calling either handler’s `handle()` method.
 *
 * @example
 * ```typescript
 * const management = createManagementSurface({
 * 	monque,
 * 	readOnly: true,
 * 	authorize: ({ action }) => action === 'read',
 * });
 *
 * await management.openApiHandler.handle(request, {
 * 	context: { managementContext: { userId: 'operator-1' } },
 * });
 * ```
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export const createManagementSurface = function createManagementSurface<TContext = unknown>(
  options: ManagementOptions<TContext>,
): ManagementSurface<TContext> {
  type C = ManagementOpenApiContext<TContext>;

  const router = createManagementRouter(options);
  const maxBodySize = options.maxBodySize ?? 64 * 1024;

  if (!Number.isSafeInteger(maxBodySize) || maxBodySize < 0) {
    throw new TypeError("maxBodySize must be a nonnegative safe integer");
  }

  const trustedOrigins = parseTrustedOrigins(options.trustedOrigins ?? []);

  const trustedRequests = new WeakMap<object, boolean>();

  type Handler = RPCHandler<C>;

  type HandleOptions = Partial<FriendlyStandardHandlerHandleOptions<C>>;

  const prepare = (request: Request, handleOptions: HandleOptions) => {
    const trusted = isTrustedMutationRequest(request, trustedOrigins);

    // SAFETY: The context factory below is always present, satisfying the official required/optional context union.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Normalize a conditional generic options type.
    const preparedOptions = {
      ...handleOptions,
      context: async (standardRequest: StandardHandlerInterceptorOptions<C>["request"]) => {
        trustedRequests.set(standardRequest, trusted);

        // oxlint-disable-next-line anti-slop/no-runtime-typeof -- oRPC accepts a context or a function that creates it.
        return await (typeof handleOptions.context === "function"
          ? handleOptions.context(standardRequest)
          : (handleOptions.context ?? {}));
      },
    } as FriendlyStandardHandlerHandleOptions<C>;

    return { request: createLimitedRequest(request, maxBodySize), options: preparedOptions };
  };

  const protect = <T extends Handler>(handler: T): T => {
    const handle = handler.handle.bind(handler);
    // Preserve the official handler instance and its public optional-options contract.
    handler.handle = async (request: Request, handleOptions: HandleOptions = {}) => {
      const prepared = prepare(request, handleOptions);

      return await handle(prepared.request, prepared.options);
    };

    return handler;
  };

  const requireTrustedOrigin = async <A>(interceptorOptions: {
    request: object;
    next: () => Promise<A>;
  }): Promise<A> => {
    if (trustedRequests.get(interceptorOptions.request) === false) {
      throw new ORPCError("FORBIDDEN", { message: "Untrusted request origin" });
    }

    return await interceptorOptions.next();
  };

  return {
    rpcHandler: protect(new RPCHandler(router, { interceptors: [requireTrustedOrigin] })),
    openApiHandler: protect(
      new OpenAPIHandler(router, {
        errorResponseBodyEncoder: (error) => ({
          error:
            error.code === "INTERNAL_SERVER_ERROR" && error.message === "Internal Server Error"
              ? "Internal server error"
              : error.message,
        }),
        interceptors: [requireTrustedOrigin],
      }),
    ),
  };
};
