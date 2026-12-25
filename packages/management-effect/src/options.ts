/* This adapter exposes effect/http types so hosts can mount its routes. */
// @effect-diagnostics apiStabilityLeak:off unstableApiUsage:off
/* oxlint-disable sonarjs/no-redundant-optional -- With `exactOptionalPropertyTypes`, `?` alone rejects a value that is explicitly undefined. */
import type {
  ManagementAuthorizationInput,
  ManagementMonque,
  ManagementOptions,
  ManagementPayloadSerializationInput,
  ManagementTextSerializationInput,
} from "@monque/management";
import type * as Effect from "effect/Effect";
import type { HttpServerRequest } from "effect/http";

type EffectMethod<F> = F extends (...args: infer A) => infer B
  ? (...args: A) => Effect.Effect<Awaited<B>, unknown>
  : never;

/**
 * The scheduler of `@monque/effect`, or a facade with the methods that you want to expose. A missing
 * mutation method makes the matching endpoints return `403 Unsupported action`.
 */
export type ManagementEffects = {
  [K in keyof ManagementMonque]: K extends "isRunning"
    ? Effect.Effect<boolean, unknown>
    : | EffectMethod<ManagementMonque[K]>
      | (undefined extends ManagementMonque[K] ? undefined : never);
};

type PayloadSerializer<TContext, R> = (
  input: ManagementPayloadSerializationInput<TContext>,
) => Effect.Effect<unknown, unknown, R>;

/** The scheduler and the hooks as Effects. */
interface ManagementHostEffects<TContext, R> {
  /** Scheduler or facade behind the management endpoints. Its Effects need no services. */
  monque: ManagementEffects;
  /** Called before every read and mutation, except the health check. `false` responds with `403`. */
  authorize?:
    | ((input: ManagementAuthorizationInput<TContext>) => Effect.Effect<boolean, unknown, R>)
    | undefined;
  /** Default payload serializer for returned jobs. */
  serializePayload?: PayloadSerializer<TContext, R> | undefined;
  /** Payload serializers by job name. They take precedence over `serializePayload`. */
  serializePayloadByJobName?: Record<string, PayloadSerializer<TContext, R>> | undefined;
  /**
   * Serializer for `failureReason` and `uniqueKey`, also in summaries. These texts can repeat values
   * of the payload, and the payload serializers do not change them. `null` leaves the text out.
   */
  serializeText?:
    | ((
        input: ManagementTextSerializationInput<TContext>,
      ) => Effect.Effect<string | null, unknown, R>)
    | undefined;
}

/**
 * The hooks run with the services, the scope and the span of the request. `E` is the error of
 * `context`. The handler can fail with it.
 */
export interface ManagementEffectOptions<TContext = unknown, R = never, E = never>
  extends
    Omit<ManagementOptions<TContext>, keyof ManagementHostEffects<TContext, R>>,
    ManagementHostEffects<TContext, R> {
  /** Mount path. The adapter removes trailing slashes. Defaults to the root. */
  basePath?: `/${string}`;
  /** Creates the `context` that `authorize` and the payload serializers receive. */
  context?: (request: HttpServerRequest.HttpServerRequest) => Effect.Effect<TContext, E, R>;
  /**
   * Path of the OpenAPI document below `basePath`, and the server URL that it names. The defaults are
   * `/openapi.json` and `basePath`. `false` disables the route.
   */
  openApi?: false | { path?: `/${string}`; serverUrl?: string };
}

export const normalizeBasePath = (basePath: `/${string}` | undefined): `/${string}` | undefined => {
  let normalized = basePath;

  while (normalized?.endsWith("/") === true) {
    // SAFETY: Removing trailing slashes preserves a leading slash until the root becomes empty.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Input already requires a leading slash.
    normalized = normalized.slice(0, -1) as `/${string}`;
  }

  if (normalized === undefined || normalized.length === 0) {
    return undefined;
  }

  return normalized;
};
