/* oxlint-disable sonarjs/no-redundant-optional -- With `exactOptionalPropertyTypes`, `?` alone rejects a value that is explicitly undefined. */
import type {
  CursorOptions,
  CursorPage,
  JobSelector,
  Monque,
  PersistedJob,
  ProcessingState,
  QueueStats,
} from "@monque/core";
import type { OpenAPIHandler } from "@orpc/openapi/fetch";
import type { RPCHandler } from "@orpc/server/fetch";

export type { CapabilitiesDto, CapabilityActionsDto } from "../schemas/index.js";

/**
 * Names of the actions that `authorize` receives.
 *
 * `read` stands for every read endpoint except the health check. An action on one job and the same
 * action on many jobs have different names, for example `cancel` and `cancelBulk`.
 */
export type ManagementAction =
  | "read"
  | "pause"
  | "resume"
  | "cancel"
  | "cancelBulk"
  | "retry"
  | "retryBulk"
  | "reschedule"
  | "setJobPriority"
  | "delete"
  | "deleteBulk";

/**
 * The scheduler methods that the Management API uses.
 *
 * Pass a `Monque` instance, or a facade with the methods that you want to expose. If an action method
 * is missing, its endpoints return `403 Unsupported action`.
 */
/* oxlint-disable typescript/method-signature-style -- Public facade methods retain bivariance for existing custom adapters. */
export interface ManagementMonque {
  getProcessingState?:
    | Monque["getProcessingState"]
    | ((name?: string) => Promise<ProcessingState>)
    | undefined;
  pause?: Monque["pause"] | ((name?: string) => Promise<void>) | undefined;
  resume?: Monque["resume"] | ((name?: string) => Promise<void>) | undefined;
  isHealthy(): boolean | Promise<boolean>;
  getQueueViewSummaries: Pick<Monque, "getQueueViewSummaries">["getQueueViewSummaries"];
  getJobsWithCursor(options?: CursorOptions): Promise<CursorPage>;
  getJobSummariesWithCursor(
    options?: CursorOptions,
  ): Promise<Omit<CursorPage, "jobs"> & { jobs: Omit<PersistedJob, "data">[] }>;
  getJob(id: string): Promise<PersistedJob | null>;
  getQueueStats(filter?: { name?: string }): Promise<QueueStats>;
  cancelJob?: Monque["cancelJob"] | undefined;
  retryJob?: Monque["retryJob"] | undefined;
  rescheduleJob?: Monque["rescheduleJob"] | undefined;
  setJobPriority?: Monque["setJobPriority"] | undefined;
  deleteJob?: Monque["deleteJob"] | undefined;
  cancelJobs?: Monque["cancelJobs"] | undefined;
  retryJobs?: Monque["retryJobs"] | undefined;
  deleteJobs?: Monque["deleteJobs"] | undefined;
}
/* oxlint-enable typescript/method-signature-style */

/**
 * Input of the `authorize` hook.
 *
 * An action on one job has `job`. A bulk action has `selector`, or `ids` for selected jobs. A read has
 * none of them.
 *
 * @template TContext - Type of `managementContext`.
 */
export interface ManagementAuthorizationInput<TContext = unknown> {
  action: ManagementAction;
  context: TContext;
  job?: PersistedJob | undefined;
  selector?: JobSelector | undefined;
  ids?: readonly string[] | undefined;
  /** Worker that `pause` or `resume` targets. Without it, the action targets all workers. */
  name?: string | undefined;
  /** Scheduler that `pause` or `resume` targets. */
  instanceId?: string | undefined;
}

/**
 * Decides if a request can run an action.
 *
 * Return `false` to reject the request with `403`. If the hook throws an error, the client gets `500`.
 * The code of an `ORPCError` sets another status, for example `UNAUTHORIZED` for `401`.
 */
export type ManagementAuthorize<TContext = unknown> = (
  input: ManagementAuthorizationInput<TContext>,
) => boolean | Promise<boolean>;

/**
 * Input of a payload serializer.
 *
 * @template TContext - Type of `managementContext`.
 */
export interface ManagementPayloadSerializationInput<TContext = unknown> {
  job: PersistedJob;
  payload: unknown;
  context: TContext;
}

/**
 * Converts the payload of a job before the API returns it, for example to remove secrets.
 *
 * Return a value that JSON can represent.
 */
/* oxlint-disable anti-slop/no-unknown-returns -- The public serializer intentionally accepts arbitrary application payload output. */
export type ManagementPayloadSerializer<TContext = unknown> = (
  input: ManagementPayloadSerializationInput<TContext>,
) => Promise<unknown>;
/* oxlint-enable anti-slop/no-unknown-returns */

/**
 * Options of `createManagementSurface()`.
 *
 * @template TContext - Type of `managementContext`.
 */
export interface ManagementOptions<TContext = unknown> {
  /** Scheduler or facade behind the endpoints. */
  monque: ManagementMonque;
  /** Largest request body in bytes. A larger body gets `413`. Defaults to 65,536. */
  maxBodySize?: number;
  /**
   * Other origins from which a browser can send actions and RPC requests, for example
   * `https://dashboard.example.com`.
   * Requests from the origin of the API itself are always accepted.
   */
  trustedOrigins?: readonly string[];
  /** If `true`, every action returns `403`. Reads still work. */
  readOnly?: boolean;
  /** Called before every read and action, except the health check. Without it, all are allowed. */
  authorize?: ManagementAuthorize<TContext> | undefined;
  /** If `true`, the capabilities endpoint calls `authorize` for all actions at once. */
  parallelCapabilityChecks?: boolean;
  /** Payload serializer for all jobs. Without it, the API returns the stored payload. */
  serializePayload?: ManagementPayloadSerializer<TContext> | undefined;
  /** Payload serializers by job name. They take precedence over `serializePayload`. */
  serializePayloadByJobName?: Record<string, ManagementPayloadSerializer<TContext>> | undefined;
}

/** Context of a handler call. The hooks receive `managementContext` as `context`. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- The public oRPC context permits arbitrary framework-owned properties.
export type ManagementOpenApiContext<TContext = unknown> = Record<string, unknown> & {
  managementContext?: TContext;
};

/**
 * The handlers of the Management API.
 *
 * Use `openApiHandler` for HTTP, and `rpcHandler` with a `prefix` for RPC.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export interface ManagementSurface<TContext = unknown> {
  readonly rpcHandler: Omit<RPCHandler<ManagementOpenApiContext<TContext>>, "handle"> & {
    // oxlint-disable-next-line typescript/method-signature-style -- Preserve public handler method bivariance.
    handle(
      request: Request,
      options?: Partial<Parameters<RPCHandler<ManagementOpenApiContext<TContext>>["handle"]>[1]>,
    ): ReturnType<RPCHandler<ManagementOpenApiContext<TContext>>["handle"]>;
  };
  readonly openApiHandler: Omit<OpenAPIHandler<ManagementOpenApiContext<TContext>>, "handle"> & {
    // oxlint-disable-next-line typescript/method-signature-style -- Preserve public handler method bivariance.
    handle(
      request: Request,
      options?: Partial<
        Parameters<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>[1]
      >,
    ): ReturnType<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>;
  };
}
