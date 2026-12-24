import type { Request, Response } from "express";

interface DashboardExpressApiBaseUrlResolverContext {
  readonly req: Request;
  readonly res: Response;
}

type DashboardExpressApiBaseUrlResolver = (
  context: DashboardExpressApiBaseUrlResolverContext,
) => Promise<string> | string;

type DashboardExpressApiBaseUrlValue = DashboardExpressApiBaseUrlResolver | string;

interface DashboardExpressRouterOptions {
  /**
   * URL of the mounted Management router, for example `/ops`, or a function that returns it for a
   * request. The Dashboard adds `/rpc` to it.
   */
  readonly apiBaseUrl: DashboardExpressApiBaseUrlValue;
  /** Time between two refreshes in milliseconds. Without it, the Dashboard does not refresh alone. */
  readonly pollingIntervalMs?: number;
}

export type {
  DashboardExpressApiBaseUrlResolver,
  DashboardExpressApiBaseUrlResolverContext,
  DashboardExpressApiBaseUrlValue,
  DashboardExpressRouterOptions,
};
