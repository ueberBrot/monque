import { generateManagementOpenApiDocument } from "@monque/management";
import type { Request, Response, Router } from "express";

import type { ManagementExpressOpenApiOptions } from "./types.js";

export const mountOpenApiRoute = function mountOpenApiRoute(
  router: Router,
  { path = "/openapi.json", serverUrl }: ManagementExpressOpenApiOptions = {},
): void {
  router.get(
    path.startsWith("/") ? path : `/${path}`,
    async (req: Request, res: Response): Promise<void> => {
      const document = await generateManagementOpenApiDocument();

      const url =
        // oxlint-disable-next-line anti-slop/no-runtime-typeof -- The option is a typed string or resolver, not unparsed input.
        typeof serverUrl === "function"
          ? await serverUrl({ req, res })
          : (serverUrl ?? req.baseUrl);

      res.json({ ...document, servers: [{ url: url === "" ? "/" : url }] });
    },
  );
};
