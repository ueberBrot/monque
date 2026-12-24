import type { ManagementOptions } from "@monque/management";
import type { Request, Response } from "express";

/** The Express objects of the request that the router handles. */
export interface ManagementExpressContextInput {
  req: Request;
  res: Response;
}

/**
 * Creates the `context` of the Management hooks from a request.
 *
 * Read the identity from what your authentication middleware stored. Do not trust request headers.
 *
 * @template TContext - Type of the returned value.
 *
 * @example
 * ```typescript
 * const context: ManagementExpressContextFactory<{ role: string }> = ({ res }) => ({
 *   role: String(res.locals["role"]),
 * });
 * ```
 */
export type ManagementExpressContextFactory<TContext = unknown> = (
  input: ManagementExpressContextInput,
) => TContext | Promise<TContext>;

/**
 * Server URL in the OpenAPI document. Use a function if the URL depends on the request.
 *
 * An empty string becomes `/`.
 */
export type ManagementExpressOpenApiServerUrl =
  | string
  | ((input: ManagementExpressContextInput) => string | Promise<string>);

/** Where the router serves the OpenAPI document, and which server URL the document names. */
export interface ManagementExpressOpenApiOptions {
  /**
   * Path relative to the mount path of the router. The leading slash is optional.
   *
   * @default `/openapi.json`
   */
  path?: string;
  /**
   * URL at which clients reach the router. It does not change the routes.
   *
   * @default The mount path of the router.
   */
  serverUrl?: ManagementExpressOpenApiServerUrl;
}

/**
 * Options of `createManagementExpressRouter()`: the Management options, plus the two options of the
 * Express adapter.
 *
 * @template TContext - Type of the value that `context` returns and that the hooks receive.
 */
export interface ManagementExpressRouterOptions<
  TContext = unknown,
> extends ManagementOptions<TContext> {
  /** Creates the `context` that `authorize` and the payload serializers receive. */
  context?: ManagementExpressContextFactory<TContext>;
  /** Path and server URL of the OpenAPI document. `false` disables the route. */
  openApi?: false | ManagementExpressOpenApiOptions;
}
