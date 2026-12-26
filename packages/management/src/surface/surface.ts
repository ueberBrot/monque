import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type {
  FriendlyStandardHandlerHandleOptions,
  StandardHandlerInterceptorOptions,
} from "@orpc/server/standard";

import type { ManagementOptions } from "../operations/index.js";
import { createManagementRouter } from "../orpc/index.js";
import type { ManagementOpenApiContext } from "../orpc/index.js";
import { createLimitedRequest } from "./body-limit.js";
import { createRequestCheck } from "./request-check.js";

/**
 * The handlers of the Management API.
 *
 * Use `openApiHandler` for HTTP, and `rpcHandler` with a `prefix` for RPC.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export interface ManagementSurface<TContext = unknown> {
  readonly rpcHandler: Omit<RPCHandler<ManagementOpenApiContext<TContext>>, "handle"> & {
    // oxlint-disable-next-line typescript/method-signature-style -- Preserve public handler method bivariance.
    handle(
      request: Request,
      options?: Partial<Parameters<RPCHandler<ManagementOpenApiContext<TContext>>["handle"]>[1]>,
    ): ReturnType<RPCHandler<ManagementOpenApiContext<TContext>>["handle"]>;
  };
  readonly openApiHandler: Omit<OpenAPIHandler<ManagementOpenApiContext<TContext>>, "handle"> & {
    // oxlint-disable-next-line typescript/method-signature-style -- Preserve public handler method bivariance.
    handle(
      request: Request,
      options?: Partial<
        Parameters<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>[1]
      >,
    ): ReturnType<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>;
  };
}

/**
 * Creates the RPC and the HTTP handler of the Management API.
 *
 * Both handlers take a standard `Request`. Pass data about the request, for example the signed-in
 * user, as `managementContext`. The hooks receive it as `context`.
 *
 * @example
 * ```typescript
 * const management = createManagementSurface<{ role: string }>({
 *   monque,
 *   authorize: ({ action, context }) => action === "read" || context.role === "operator",
 * });
 *
 * await management.openApiHandler.handle(request, {
 *   context: { managementContext: { role: "operator" } },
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

  const checkRequest = createRequestCheck(options);

  const denials = new WeakMap<object, string>();

  type Handler = RPCHandler<C>;

  type HandleOptions = Partial<FriendlyStandardHandlerHandleOptions<C>>;

  const prepare = (request: Request, handleOptions: HandleOptions) => {
    const denial = checkRequest(request);

    // SAFETY: The context factory below is always present, satisfying the official required/optional context union.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Normalize a conditional generic options type.
    const preparedOptions = {
      ...handleOptions,
      context: async (standardRequest: StandardHandlerInterceptorOptions<C>["request"]) => {
        if (denial !== undefined) {
          denials.set(standardRequest, denial);
        }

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
    handler.handle = async (request: Request, handleOptions: HandleOptions = {}) => {
      const path = new URL(request.url).pathname.slice(handleOptions.prefix?.length);

      // A rule of the host for `/api/v1/jobs` can miss `/api/v1/%6Aobs` and `/api/v1/jobs/`.
      if (path.includes("%") || path.endsWith("/")) {
        return { matched: false };
      }

      const prepared = prepare(request, handleOptions);

      return await handle(prepared.request, prepared.options);
    };

    return handler;
  };

  const rejectDenied = async <A>(interceptorOptions: {
    request: object;
    next: () => Promise<A>;
  }): Promise<A> => {
    const message = denials.get(interceptorOptions.request);

    if (message !== undefined) {
      throw new ORPCError("FORBIDDEN", { message });
    }

    return await interceptorOptions.next();
  };

  return {
    rpcHandler: protect(new RPCHandler(router, { interceptors: [rejectDenied] })),
    openApiHandler: protect(
      new OpenAPIHandler(router, {
        errorResponseBodyEncoder: (error) => ({
          error:
            error.code === "INTERNAL_SERVER_ERROR" && error.message === "Internal Server Error"
              ? "Internal server error"
              : error.message,
        }),
        interceptors: [rejectDenied],
      }),
    ),
  };
};
