import type { Request, Response } from "express";

export interface DashboardExpressRouterOptions {
  /**
   * URL of the Management router, or a function that returns it for a request. Without it, the
   * Dashboard uses its own mount path, so you can mount both routers at the same path.
   */
  readonly apiBaseUrl?:
    | string
    | ((context: { readonly req: Request; readonly res: Response }) => string | Promise<string>);
  /** Time between two refreshes in milliseconds. Without it, the Dashboard does not refresh alone. */
  readonly pollingIntervalMs?: number;
  /**
   * Origins of other websites that may show the Dashboard in a frame, for example
   * `https://portal.example.com`. Its own origin always may.
   */
  readonly frameAncestors?: readonly string[];
}
