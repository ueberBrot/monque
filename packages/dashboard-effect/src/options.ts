import type * as Effect from "effect/Effect";

export interface DashboardEffectOptions<E = never, R = never> {
  /** Mount path of the Dashboard. Mount the Management API at another path. */
  readonly basePath: string;
  /**
   * URL of the mounted Management API, or an Effect that returns it for a request. The Dashboard adds
   * `/rpc` to it.
   */
  readonly apiBaseUrl: string | Effect.Effect<string, E, R>;
  /** Time between two refreshes in milliseconds. Without it, the Dashboard does not refresh alone. */
  readonly pollingIntervalMs?: number;
  /**
   * Origins of other websites that may show the Dashboard in a frame, for example
   * `https://portal.example.com`. Its own origin always may.
   */
  readonly frameAncestors?: readonly string[];
}
