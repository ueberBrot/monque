/* This adapter exposes effect/http types so hosts can mount its routes. */
// @effect-diagnostics apiStabilityLeak:off unstableApiUsage:off
import { HttpRouter } from "effect/http";

import { createManagementEffectHandler } from "./handler.js";
import { normalizePrefix } from "./options.js";
import type { ManagementEffectOptions } from "./options.js";

/**
 * Creates a Layer that adds the Management API to the `HttpRouter` of your application.
 *
 * The routes do not authenticate requests. Add your authentication middleware to them.
 */
export const createManagementEffectRoutes = function createManagementEffectRoutes<
  TContext = unknown,
  R = never,
  E = never,
>(options: ManagementEffectOptions<TContext, R, E>) {
  const prefix = normalizePrefix(options.prefix);
  const handler = createManagementEffectHandler(options);

  return HttpRouter.use((router) => router.add("*", `${prefix ?? ""}/*` as const, handler));
};
