import { HttpRouter } from "effect/http";

import { createManagementEffectHandler } from "./handler.js";
import { normalizeBasePath } from "./options.js";
import type { ManagementEffectOptions } from "./options.js";

/**
 * Creates a Layer that adds the Management API to the `HttpRouter` of your application.
 *
 * The routes do not authenticate requests. Add your authentication middleware to them.
 *
 * @template R - Services that the hooks use.
 */
export const createManagementEffectLayer = function createManagementEffectLayer<R = never>(
  options: ManagementEffectOptions<R>,
) {
  const path = `${normalizeBasePath(options.basePath)}/*` as const;
  const handler = createManagementEffectHandler(options);

  return HttpRouter.use((router) => router.add("*", path, handler));
};
