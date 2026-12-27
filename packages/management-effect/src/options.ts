/* oxlint-disable sonarjs/no-redundant-optional -- With `exactOptionalPropertyTypes`, `?` alone rejects a value that is explicitly undefined. */
import type {
  ManagementAuthorizationInput,
  ManagementHandlerOptions,
  ManagementMonque,
  ManagementPayloadSerializationInput,
  ManagementTextSerializationInput,
} from "@monque/management";
import type * as Effect from "effect/Effect";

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

type PayloadSerializer<R> = (
  input: Omit<ManagementPayloadSerializationInput, "context">,
) => Effect.Effect<unknown, unknown, R>;

/** The scheduler and the hooks as Effects. */
interface ManagementHostEffects<R> {
  /** Scheduler or facade behind the endpoints. Its Effects need no services. */
  monque: ManagementEffects;
  /**
   * Called before every read and action, except the health check. `false` responds with `403`. Fail with
   * a `ManagementError` to choose another status.
   */
  authorize?:
    | ((input: Omit<ManagementAuthorizationInput, "context">) => Effect.Effect<boolean, unknown, R>)
    | undefined;
  /** Payload serializer for all jobs. Without it, the API returns the stored payload. */
  serializePayload?: PayloadSerializer<R> | undefined;
  /** Payload serializers by job name. They take precedence over `serializePayload`. */
  serializePayloadByJobName?: Record<string, PayloadSerializer<R>> | undefined;
  /**
   * Serializer for `failureReason` and `uniqueKey`, also in summaries. These texts can repeat values
   * of the payload, and the payload serializers do not change them. `null` leaves the text out.
   */
  serializeText?:
    | ((
        input: Omit<ManagementTextSerializationInput, "context">,
      ) => Effect.Effect<string | null, unknown, R>)
    | undefined;
}

/**
 * Options of the handler and the Layer.
 *
 * The hooks run with the services, the scope and the span of the request. The API logs an error that
 * the client receives as `500` with `Effect.logError`.
 *
 * @template R - Services that the hooks use, for example the signed-in user.
 */
export interface ManagementEffectOptions<R = never>
  extends
    Omit<ManagementHandlerOptions, keyof ManagementHostEffects<R> | "onError">,
    ManagementHostEffects<R> {}

export const normalizeBasePath = (basePath = ""): `/${string}` | "" => {
  const path = basePath.split("/").filter(Boolean).join("/");

  return path === "" ? "" : `/${path}`;
};
