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
 * Authorization action names used by the management surface.
 *
 * `read` covers all read endpoints. Single-job and bulk-job mutations use distinct
 * action names so scheduler support and authorization can be reported independently.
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
 * Scheduler API required by `@monque/management`.
 *
 * Pass a `Monque` instance directly for full support, or provide a facade that implements
 * only the methods you want exposed. Missing mutation methods make the matching endpoints
 * return `403 Unsupported action`.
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
 * Input passed to the optional authorization callback.
 *
 * Single-job mutations include `job`; bulk mutations include `selector` or selected `ids`. Read checks omit
 * both and should decide from `action` and `context`.
 *
 * @template TContext - Application context supplied through the OpenAPI handler call.
 */
export interface ManagementAuthorizationInput<TContext = unknown> {
  action: ManagementAction;
  context: TContext;
  job?: PersistedJob | undefined;
  selector?: JobSelector | undefined;
  ids?: readonly string[] | undefined;
  /** Processing controls use name for a local worker, or omit it for all local workers. */
  name?: string | undefined;
  /** Scheduler targeted by a processing control request. */
  instanceId?: string | undefined;
}

/**
 * Authorizes one management read or mutation operation.
 *
 * Return `false` to reject the request with `403`. Throwing is left to the caller and will
 * be handled as a normal oRPC error.
 */
export type ManagementAuthorize<TContext = unknown> = (
  input: ManagementAuthorizationInput<TContext>,
) => boolean | Promise<boolean>;

/**
 * Input passed to a payload serializer before a job is returned from the API.
 *
 * Use this hook to redact secrets, normalize binary-like values, or project large payloads
 * into a management-safe shape.
 *
 * @template TContext - Application context supplied through the OpenAPI handler call.
 */
export interface ManagementPayloadSerializationInput<TContext = unknown> {
  job: PersistedJob;
  payload: unknown;
  context: TContext;
}

/**
 * Converts a persisted job payload into an API-safe value.
 *
 * The returned value must be serializable by the HTTP framework that sends the response.
 */
/* oxlint-disable anti-slop/no-unknown-returns -- The public serializer intentionally accepts arbitrary application payload output. */
export type ManagementPayloadSerializer<TContext = unknown> = (
  input: ManagementPayloadSerializationInput<TContext>,
) => Promise<unknown>;
/* oxlint-enable anti-slop/no-unknown-returns */

/**
 * Options used to create a management router or OpenAPI handler.
 *
 * @template TContext - Application context supplied through the OpenAPI handler call.
 */
export interface ManagementOptions<TContext = unknown> {
  /** Scheduler instance or facade backing the management endpoints. */
  monque: ManagementMonque;
  /** Maximum request body size in bytes. Defaults to 65,536 bytes. */
  maxBodySize?: number;
  trustedOrigins?: readonly string[];
  /** When true, all mutation endpoints return `403` even if the scheduler supports them. */
  readOnly?: boolean;
  /** Optional authorization hook invoked before reads and mutations. */
  authorize?: ManagementAuthorize<TContext> | undefined;
  /** Opt in only when authorization checks can run independently. Defaults to sequential. */
  parallelCapabilityChecks?: boolean;
  /** Default payload serializer for returned jobs. */
  serializePayload?: ManagementPayloadSerializer<TContext> | undefined;
  /** Payload serializers keyed by job name, taking precedence over `serializePayload`. */
  serializePayloadByJobName?: Record<string, ManagementPayloadSerializer<TContext>> | undefined;
}

/**
 * oRPC/OpenAPI request context accepted by the management handler.
 *
 * Framework adapters can attach their own request state in `managementContext`; that value
 * is passed to authorization and payload serialization hooks.
 */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- The public oRPC context permits arbitrary framework-owned properties.
export type ManagementOpenApiContext<TContext = unknown> = Record<string, unknown> & {
  managementContext?: TContext;
};

/**
 * Framework-neutral management surface.
 *
 * Call `openApiHandler.handle(request, options)` for public HTTP or
 * `rpcHandler.handle(request, { prefix, ...options })` for RPC.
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
    // oxlint-disable-next-line typescript/method-signature-style -- Preserve the public handler method bivariance for existing custom adapters.
    handle(
      request: Request,
      options?: Partial<
        Parameters<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>[1]
      >,
    ): ReturnType<OpenAPIHandler<ManagementOpenApiContext<TContext>>["handle"]>;
  };
}
