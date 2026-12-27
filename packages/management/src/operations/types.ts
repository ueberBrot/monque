/* oxlint-disable sonarjs/no-redundant-optional -- With `exactOptionalPropertyTypes`, `?` alone rejects a value that is explicitly undefined. */
import type {
  BulkOperationResult,
  CursorOptions,
  CursorPage,
  DeleteJobOptions,
  Job,
  JobCursorFilter,
  JobSelector,
  JobSummary,
  JobSummaryPage,
  ProcessingState,
  QueueStats,
  QueueViewSummary,
  RetryJobOptions,
} from "@monque/core";

import type { CapabilityActionsDto } from "../schemas/index.js";

/**
 * Names of the actions that `authorize` receives.
 *
 * `read` stands for every read endpoint except the health check. An action on one job and the same
 * action on many jobs have different names, for example `cancel` and `cancelBulk`.
 */
export type ManagementAction = keyof CapabilityActionsDto;

/** The jobs that a bulk action selects. */
export interface ManagementJobSelector extends JobSelector {
  name?: string;
}

/** Options of a request for a page of jobs. */
export interface ManagementCursorOptions extends CursorOptions {
  filter?: JobCursorFilter & { name?: string };
}

/**
 * The scheduler methods that the Management API uses.
 *
 * Pass a `Monque` instance, or a facade with the methods that you want to expose. If an action method
 * is missing, its endpoints return `403 Unsupported action`. A facade must pass all arguments on. For
 * example, `retryJob` and `deleteJob` get the status that the job must still have.
 */
/* oxlint-disable typescript/method-signature-style -- Public facade methods retain bivariance for existing custom adapters. */
export interface ManagementMonque {
  getProcessingState?: ((name?: string) => ProcessingState | Promise<ProcessingState>) | undefined;
  pause?: ((name?: string) => void | Promise<void>) | undefined;
  resume?: ((name?: string) => void | Promise<void>) | undefined;
  isRunning(): boolean | Promise<boolean>;
  getQueueViewSummaries(filter?: { name?: string }): Promise<readonly QueueViewSummary[]>;
  listJobs(options?: ManagementCursorOptions): Promise<CursorPage>;
  listJobSummaries(options?: ManagementCursorOptions): Promise<JobSummaryPage>;
  getJob(id: string): Promise<Job | null>;
  getQueueStats(filter?: { name?: string }): Promise<QueueStats>;
  cancelJob?: ((id: string) => Promise<Job | null>) | undefined;
  retryJob?: ((id: string, options?: RetryJobOptions) => Promise<Job | null>) | undefined;
  rescheduleJob?: ((id: string, runAt: Date) => Promise<Job | null>) | undefined;
  setJobPriority?: ((id: string, priority: number) => Promise<Job | null>) | undefined;
  deleteJob?: ((id: string, options?: DeleteJobOptions) => Promise<boolean>) | undefined;
  cancelJobs?: ((selector: ManagementJobSelector) => Promise<BulkOperationResult>) | undefined;
  retryJobs?: ((selector: ManagementJobSelector) => Promise<BulkOperationResult>) | undefined;
  deleteJobs?: ((selector: ManagementJobSelector) => Promise<BulkOperationResult>) | undefined;
}
/* oxlint-enable typescript/method-signature-style */

/**
 * Input of the `authorize` hook.
 *
 * An action on one job has `job`, if the job exists. A bulk action has `selector`, or `ids` for
 * selected jobs. A read has none of them.
 *
 * @template TContext - Type of the `context` that the hooks receive.
 */
export interface ManagementAuthorizationInput<TContext = unknown> {
  action: ManagementAction;
  context: TContext;
  job?: Job | undefined;
  selector?: ManagementJobSelector | undefined;
  ids?: readonly string[] | undefined;
  /** Worker that `pause` or `resume` targets. Without it, the action targets all workers. */
  name?: string | undefined;
  /** Scheduler that `pause` or `resume` targets. */
  instanceId?: string | undefined;
}

/**
 * Decides if a request can run an action.
 *
 * Return `false` to reject the request with `403`. Throw a `ManagementError` to choose another status,
 * for example `401`. If the hook throws any other error, the client gets `500`.
 */
export type ManagementAuthorize<TContext = unknown> = (
  input: ManagementAuthorizationInput<TContext>,
) => boolean | Promise<boolean>;

/**
 * Input of a payload serializer.
 *
 * @template TContext - Type of the `context` that the hooks receive.
 */
export interface ManagementPayloadSerializationInput<TContext = unknown> {
  job: Job;
  payload: unknown;
  context: TContext;
}

/**
 * Converts the payload of a job before the API returns it, for example to remove secrets.
 *
 * Return a value that JSON can represent, or a promise for it.
 */
/* oxlint-disable anti-slop/no-unknown-returns -- The public serializer intentionally accepts arbitrary application payload output. */
export type ManagementPayloadSerializer<TContext = unknown> = (
  input: ManagementPayloadSerializationInput<TContext>,
) => unknown;
/* oxlint-enable anti-slop/no-unknown-returns */

/**
 * Input of the text serializer.
 *
 * @template TContext - Type of the `context` that the hooks receive.
 */
export interface ManagementTextSerializationInput<TContext = unknown> {
  field: "failureReason" | "uniqueKey";
  text: string;
  /** A summary has no payload. */
  job: JobSummary;
  context: TContext;
}

/** Converts a text of a job before the API returns it. Return `null` to leave the text out. */
export type ManagementTextSerializer<TContext = unknown> = (
  input: ManagementTextSerializationInput<TContext>,
) => string | null | Promise<string | null>;

/** Receives an error that the client does not see. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A hook or a scheduler can throw any value.
export type ManagementErrorHandler = (error: unknown) => void | Promise<void>;

/** Where the API serves its OpenAPI document, and which server URL the document names. */
export interface ManagementOpenApiOptions {
  /** Path below the base path. Defaults to `/openapi.json`. */
  path?: `/${string}`;
  /** URL at which clients reach the API. It does not change the routes. Defaults to the base path. */
  serverUrl?: string;
}

/**
 * Options of the Management API that every adapter has.
 *
 * @template TContext - Type of the `context` that the hooks receive.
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
  /**
   * Host names at which clients reach the API, without a port, for example `ops.example.com`. A
   * request to another host gets `403`. Without it, every host is allowed.
   *
   * Set it if the API runs without authentication on a local or internal address. Otherwise, a
   * website can send requests from the browser of a visitor to the API (DNS rebinding).
   */
  allowedHosts?: readonly string[];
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
  /**
   * Serializer for `failureReason` and `uniqueKey`, also in summaries. These texts can repeat values
   * of the payload, and the payload serializers do not change them.
   */
  serializeText?: ManagementTextSerializer<TContext> | undefined;
  /**
   * Called with every error that the client receives as `500`, for example an error of `authorize` or
   * of the database. Without it, the API writes the error with `console.error`.
   */
  onError?: ManagementErrorHandler | undefined;
  /** Path and server URL of the OpenAPI document. `false` turns the document off. */
  openApi?: false | ManagementOpenApiOptions;
}
