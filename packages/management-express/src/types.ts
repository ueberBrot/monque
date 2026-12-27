import type { ManagementOptions } from "@monque/management";
import type { Request, Response } from "express";

/** The Express objects of a request. `authorize` and the serializers receive them as `context`. */
export interface ManagementExpressContext {
  req: Request;
  res: Response;
}

/** Options of `createManagementExpressRouter()`. */
export type ManagementExpressRouterOptions = ManagementOptions<ManagementExpressContext>;
