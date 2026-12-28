import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type { StandardHandlerInterceptorOptions } from "@orpc/server/standard";

import { reportError } from "../operations/index.js";
import type { ManagementOptions } from "../operations/index.js";
import { createManagementRouter, generateManagementOpenApiDocument } from "../orpc/index.js";
import type { RequestContext } from "../orpc/index.js";
import { createLimitedRequest } from "./body-limit.js";
import { createRequestCheck } from "./request-check.js";

/**
 * Options of `createManagementHandler()`.
 *
 * @template TContext - Type of the `context` that the hooks receive.
 */
export interface ManagementHandlerOptions<
  TContext = undefined,
> extends ManagementOptions<TContext> {
  /** Path below which the application serves the API, for example `/monque`. Defaults to the root. */
  basePath?: string;
}

/**
 * Data about one request.
 *
 * `context` is the value that the hooks receive, for example the signed-in user. It is optional if its
 * type includes `undefined`.
 */
export type ManagementRequestOptions<TContext = undefined> = {
  /** Replaces `basePath` of the handler for this request. */
  basePath?: string;
} & (undefined extends TContext ? { context?: TContext } : { context: TContext });

/**
 * Answers a request of the Management API. It resolves to `undefined` if the API has no route for the
 * request.
 */
export type ManagementHandler<TContext = undefined> = (
  request: Request,
  ...options: undefined extends TContext
    ? [options?: ManagementRequestOptions<TContext>]
    : [options: ManagementRequestOptions<TContext>]
) => Promise<Response | undefined>;

/** `null` from an untyped caller must not turn off a check. */
const rejectNullOptions = <TContext>(options: ManagementOptions<TContext>): void => {
  for (const name of [
    "allowedHosts",
    "authorize",
    "readOnly",
    "serializePayload",
    "serializePayloadByJobName",
    "serializeText",
  ] as const) {
    const option: unknown = options[name];

    if (option === null) {
      throw new TypeError(`${name} must not be null`);
    }
  }
};

/** Ignored, the API would answer below another path, where a rule of the host for the old path does not match. */
const rejectPrefix = <TContext>(
  options: ManagementHandlerOptions<TContext> | Partial<ManagementRequestOptions<TContext>>,
): void => {
  if ("prefix" in options) {
    throw new TypeError("The prefix option is gone. Use basePath instead");
  }
};

/** Returns an empty string for the root. */
const toPrefix = (basePath: string): `/${string}` | "" => {
  const path = basePath.split("/").filter(Boolean).join("/");

  return path === "" ? "" : `/${path}`;
};

const serveDocument = async (serverUrl: string, denial?: string): Promise<Response> =>
  denial === undefined
    ? Response.json({
        ...(await generateManagementOpenApiDocument()),
        servers: [{ url: serverUrl }],
      })
    : Response.json({ error: denial }, { status: 403 });

/**
 * Creates the handler of the Management API for hosts that use the standard `Request` and `Response`.
 *
 * It serves the HTTP API at `/api/v1`, the RPC API of the Dashboard at `/rpc`, and the OpenAPI document
 * at `/openapi.json`. It does not authenticate requests.
 *
 * @template TContext - Type of the `context` that the hooks receive.
 *
 * @example
 * ```typescript
 * const handleManagement = createManagementHandler<{ role: string }>({
 *   monque,
 *   basePath: "/monque",
 *   authorize: ({ action, context }) => action === "read" || context.role === "operator",
 * });
 *
 * const response = await handleManagement(request, { context: { role: "operator" } });
 *
 * return response ?? new Response("Not found", { status: 404 });
 * ```
 */
export const createManagementHandler = function createManagementHandler<TContext = undefined>(
  options: ManagementHandlerOptions<TContext>,
): ManagementHandler<TContext> {
  rejectNullOptions(options);
  rejectPrefix(options);

  const { maxBodySize = 64 * 1024 } = options;

  if (!Number.isSafeInteger(maxBodySize) || maxBodySize < 0) {
    throw new TypeError("maxBodySize must be a nonnegative safe integer");
  }

  const openApi = options.openApi ?? {};
  const checkRequest = createRequestCheck(options);
  const router = createManagementRouter(options);

  const reportFailure = async <A>({
    request: { signal },
    next,
  }: StandardHandlerInterceptorOptions<RequestContext<TContext>> & {
    next: () => Promise<A>;
  }): Promise<A> => {
    try {
      return await next();
    } catch (error) {
      if (!(error instanceof ORPCError) || error.code === "INTERNAL_SERVER_ERROR") {
        await reportError(options, error, signal);
      }

      throw error;
    }
  };

  const rejectDenied = async <A>({
    context: { denial },
    next,
  }: StandardHandlerInterceptorOptions<RequestContext<TContext>> & {
    next: () => Promise<A>;
  }): Promise<A> => {
    if (denial !== undefined) {
      throw new ORPCError("FORBIDDEN", { message: denial });
    }

    return await next();
  };

  const rpcHandler = new RPCHandler(router, { interceptors: [reportFailure, rejectDenied] });

  const openApiHandler = new OpenAPIHandler(router, {
    errorResponseBodyEncoder: (error) => ({
      error:
        error.code === "INTERNAL_SERVER_ERROR" && error.message === "Internal Server Error"
          ? "Internal server error"
          : error.message,
    }),
    interceptors: [reportFailure, rejectDenied],
  });

  return async (
    request: Request,
    requestOptions: Partial<ManagementRequestOptions<TContext>> = {},
  ): Promise<Response | undefined> => {
    rejectPrefix(requestOptions);
    const prefix = toPrefix(requestOptions.basePath ?? options.basePath ?? "");
    const { pathname } = new URL(request.url);

    if (!pathname.startsWith(`${prefix}/`)) {
      return undefined;
    }

    const path = pathname.slice(prefix.length);
    const denial = checkRequest(request);

    if (
      openApi !== false &&
      path === (openApi.path ?? "/openapi.json") &&
      ["GET", "HEAD"].includes(request.method)
    ) {
      return await serveDocument(openApi.serverUrl ?? (prefix === "" ? "/" : prefix), denial);
    }

    // A rule of the host for `/api/v1/jobs` can miss `/api/v1/%6Aobs` and `/api/v1/jobs/`.
    if (path.includes("%") || path.endsWith("/")) {
      return undefined;
    }

    // SAFETY: `ManagementHandler` requires a context if its type does not include `undefined`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Keeps `TContext` free of `undefined` in the hooks.
    const context = { hookContext: requestOptions.context as TContext, denial };
    const limitedRequest = createLimitedRequest(request, maxBodySize);

    const { response } = await (path.startsWith("/rpc/")
      ? rpcHandler.handle(limitedRequest, { prefix: `${prefix}/rpc`, context })
      : openApiHandler.handle(limitedRequest, {
          prefix: prefix === "" ? undefined : prefix,
          context,
        }));

    return response;
  };
};
