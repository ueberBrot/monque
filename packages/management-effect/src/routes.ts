/* This adapter exposes effect/http types so hosts can mount its routes. */
// @effect-diagnostics apiStabilityLeak:off unstableApiUsage:off
import { HttpRouter } from "effect/http";

import { createManagementEffectHandler } from "./handler.js";
import { normalizeBasePath } from "./options.js";
import type { ManagementEffectOptions } from "./options.js";

/**
 * Creates a Layer that adds the Management API to the `HttpRouter` of your application.
 *
 * The routes do not authenticate requests. Add your authentication middleware to them.
 */
export const createManagementEffectLayer = function createManagementEffectLayer<
  TContext = unknown,
  R = never,
  E = never,
>(options: ManagementEffectOptions<TContext, R, E>) {
  const basePath = normalizeBasePath(options.basePath);
  const handler = createManagementEffectHandler(options);

  return HttpRouter.use((router) => router.add("*", `${basePath ?? ""}/*` as const, handler));
};
