import type {
  JobDefinition,
  JobHandler,
  JobReference,
  ScheduleOptions,
  WorkerOptions,
} from "@monque/core";

/** A method with `@Job`. */
export interface JobMetadata {
  /** Job name without the namespace of the controller. */
  name: string;

  /** The definition of the job, if it has one. The namespace of the controller does not apply then. */
  definition?: JobDefinition;

  /** Name of the method. */
  method: string | symbol;

  opts: WorkerOptions;
}

/** Options of `@Cron`: when the job runs, and how its worker runs it. */
export interface CronDecoratorOptions<Name extends JobReference<null> = JobReference<null>>
  extends Pick<ScheduleOptions, "timezone" | "priority">, WorkerOptions {
  /**
   * Job name without the namespace of the controller, or a definition, which has the full name.
   * @default the name of the method
   */
  name?: Name;

  /**
   * Identifies the recurring job. Each start of the application changes the job with this key.
   * @default `cron:` and the full job name
   */
  uniqueKey?: string;
}

/** A method with `@Cron`. */
export interface CronMetadata {
  /** Cron expression. */
  pattern: string;

  /** Job name without the namespace of the controller. */
  name: string;

  /** The definition of the job, if it has one. The namespace of the controller does not apply then. */
  definition?: JobDefinition<null, unknown>;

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

/** Decorates every method for a name, and only a handler of the payload for a definition. */
export type MethodOf<Reference> =
  Reference extends JobDefinition<unknown, infer Output>
    ? <Method extends JobHandler<Output>>(
        target: JobDecoratorTarget,
        propertyKey: string | symbol,
        descriptor: TypedPropertyDescriptor<Method>,
      ) => void
    : MethodDecorator;
