import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobHandler, PersistedJob, QueueViewWorkerSummary } from "@/jobs";
import { DEFAULT_MAX_BACKOFF_DELAY, validateJobName, WorkerRegistrationError } from "@/shared";

import { validateIntegerOption, validateRetryOptions } from "../options.js";
import type { ResolvedMonqueOptions } from "../options.js";
import type { ProcessingState, RetryOptions, WorkerOptions } from "../types.js";

/** A registered worker and the jobs that it runs. */
export interface WorkerRegistration<T = unknown> {
  readonly handler: JobHandler<T>;
  readonly concurrency: number;
  /** Worker options, or else the scheduler options from the time of the registration. */
  readonly retryOptions: RetryOptions &
    Required<Pick<RetryOptions, "maxRetries" | "baseRetryInterval">>;
  readonly schema?: StandardSchemaV1<unknown, T>;
  /** The jobs that run now. A replacement worker takes over the same set. */
  readonly activeJobs: Set<PersistedJob<T>>;
}

type AdmissionOptions = Pick<
  ResolvedMonqueOptions,
  | "workerConcurrency"
  | "instanceConcurrency"
  | "maxRetries"
  | "baseRetryInterval"
  | "maxBackoffDelay"
  | "schedulerInstanceId"
>;

/** The workers of this instance, what they run, and whether they can take another job. */
export class WorkerAdmission {
  private readonly options: AdmissionOptions;
  private readonly registrations = new Map<string, WorkerRegistration>();
  private readonly runningJobs = new Set<PersistedJob>();
  private readonly heldClaims = new Set<string>();
  private readonly pausedNames = new Set<string>();
  private paused = false;
  private lastServedName: string | undefined;
  constructor(options: AdmissionOptions) {
    this.options = options;
  }
  get workers(): ReadonlyMap<string, WorkerRegistration> {
    return this.registrations;
  }
  register<T>(name: string, handler: JobHandler<T>, options: WorkerOptions<T> = {}): void {
    validateJobName(name);
    const concurrency = options.concurrency ?? this.options.workerConcurrency;
    validateIntegerOption("concurrency", concurrency);

    const retryOptions: WorkerRegistration["retryOptions"] = {
      maxRetries: options.maxRetries ?? this.options.maxRetries,
      baseRetryInterval: options.baseRetryInterval ?? this.options.baseRetryInterval,
      maxBackoffDelay: options.maxBackoffDelay ?? this.options.maxBackoffDelay,
    };

    validateRetryOptions(retryOptions);

    const previous = this.registrations.get(name);

    if (previous && options.replace !== true) {
      throw new WorkerRegistrationError(
        `Worker already registered for job name "${name}". Use { replace: true } to replace.`,
        name,
      );
    }

    // SAFETY: The schema or the caller vouches for the payload type of this handler.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The map holds workers for any payload type.
    const registration = {
      handler,
      concurrency,
      retryOptions,
      ...(options.schema && { schema: options.schema }),
      activeJobs: previous?.activeJobs ?? new Set(),
    } as WorkerRegistration;

    this.registrations.set(name, registration);
  }
  pause(name?: string): void {
    if (name === undefined) {
      this.paused = true;
    } else {
      validateJobName(name);
      this.pausedNames.add(name);
    }
  }
  resume(name?: string): void {
    if (name === undefined) {
      this.paused = false;
    } else {
      validateJobName(name);
      this.pausedNames.delete(name);
    }
  }
  isPaused(name?: string): boolean {
    if (name !== undefined) {
      validateJobName(name);
    }

    return this.paused || (name !== undefined && this.pausedNames.has(name));
  }
  processingState(name?: string): ProcessingState {
    return {
      instanceId: this.options.schedulerInstanceId,
      ...(name !== undefined && { name }),
      paused: this.isPaused(name),
      globallyPaused: this.paused,
    };
  }
  /** The workers by job name, or only the one with this name. */
  workerSummaries(name?: string): ReadonlyMap<string, QueueViewWorkerSummary> {
    const selected = [...this.registrations].filter(
      ([workerName]) => name === undefined || workerName === name,
    );

    return new Map(
      selected.map(([workerName, { activeJobs, concurrency, retryOptions, schema }]) => [
        workerName,
        {
          concurrency,
          activeCount: activeJobs.size,
          paused: this.paused || this.pausedNames.has(workerName),
          hasSchema: schema !== undefined,
          maxRetries: retryOptions.maxRetries,
          baseRetryInterval: retryOptions.baseRetryInterval,
          maxBackoffDelay: retryOptions.maxBackoffDelay ?? DEFAULT_MAX_BACKOFF_DELAY,
        },
      ]),
    );
  }
  /** Registration order. With a limit for the instance, the name after the last served one leads. */
  orderedNames(): string[] {
    const names = [...this.registrations.keys()];

    if (this.options.instanceConcurrency === undefined || this.lastServedName === undefined) {
      return names;
    }

    const next = names.indexOf(this.lastServedName) + 1;

    return [...names.slice(next), ...names.slice(0, next)];
  }
  availableSlots(name: string): number {
    const worker = this.registrations.get(name);

    return worker ? Math.min(worker.concurrency - worker.activeJobs.size, this.instanceSlots()) : 0;
  }
  private instanceSlots(): number {
    const { instanceConcurrency } = this.options;

    return instanceConcurrency === undefined
      ? Infinity
      : instanceConcurrency - this.runningJobs.size;
  }
  /** The next name in the rotation takes its turn, also if this claim is released. */
  noteClaim(name: string): void {
    this.lastServedName = name;
  }
  /** Occupy a slot. Returns the release. */
  beginExecution(name: string, job: PersistedJob): () => void {
    const worker = this.registrations.get(name);

    if (!worker) {
      throw new Error("Cannot admit an execution without a registered Worker");
    }

    // A worker that replaces this one shares the set, so it also sees this job.
    const { activeJobs } = worker;
    activeJobs.add(job);
    this.runningJobs.add(job);

    return () => {
      activeJobs.delete(job);
      this.runningJobs.delete(job);
    };
  }
  /** Keep a claim among the active ones until its handler starts. Returns the release. */
  holdClaim(claimId: string): () => void {
    this.heldClaims.add(claimId);

    return () => {
      this.heldClaims.delete(claimId);
    };
  }
  activeClaimIds(): string[] {
    const running = [...this.runningJobs].flatMap(({ claimId }) => claimId ?? []);

    return [...this.heldClaims.union(new Set(running))];
  }
}
