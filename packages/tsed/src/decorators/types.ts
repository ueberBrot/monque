import type {
  DefinedWorkerOptions,
  JobDefinition,
  ScheduleOptions,
  WorkerOptions,
} from "@monque/core";

/** Options of `@Job`. */
export type JobDecoratorOptions = WorkerOptions;

interface NamedJobMetadata {
  /** Job name without the namespace of the controller. */
  name: string;

  definition?: never;

  /** Name of the method. */
  method: string | symbol;

  opts: JobDecoratorOptions;
}

interface DefinedJobMetadata {
  /** Full name of the job. The namespace of the controller does not apply to a definition. */
  name: string;

  definition: JobDefinition;

  /** Name of the method. */
  method: string | symbol;

  opts: DefinedWorkerOptions;
}

/** A method with `@Job`. */
export type JobMetadata = NamedJobMetadata | DefinedJobMetadata;

/** Options of `@Cron`: when the job runs, and how its worker runs it. */
export interface CronDecoratorOptions extends ScheduleOptions, WorkerOptions {
  /**
   * Job name without the namespace of the controller.
   * @default the name of the method
   */
  name?: string;
}

/** A method with `@Cron`. */
export interface CronMetadata {
  /** Cron expression. */
  pattern: string;

  /** Job name without the namespace of the controller. */
  name: string;

  /** Name of the method. */
  method: string | symbol;

  opts: CronDecoratorOptions;
}

/**
 * What the decorators store on a controller class.
 *
 * @example
 * ```typescript
 * const { namespace, jobs } = Store.from(EmailJobs).get<JobStore>(MONQUE);
 * ```
 */
export interface JobStore {
  /** Argument of `@JobController`. It becomes the first part of each job name. */
  namespace?: string;

  jobs: JobMetadata[];

  cronJobs: CronMetadata[];
}

export interface JobDecoratorTarget {
  readonly constructor: object;
}
