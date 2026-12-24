import type { JobHandler, PersistedJob } from "@/jobs";
import { DEFAULT_MAX_BACKOFF_DELAY, validateJobName, WorkerRegistrationError } from "@/shared";
import { definedProperty } from "@/shared/utils/defined-property.js";
import type { WorkerOptions, WorkerRegistration } from "@/workers";

import type { ProcessingState } from "../types.js";
import { validateIntegerOption, validateRetryOptions } from "../validate-options.js";
import type { ResolvedMonqueOptions } from "./types.js";

type AdmissionOptions = Pick<
  ResolvedMonqueOptions,
  | "workerConcurrency"
  | "instanceConcurrency"
  | "maxRetries"
  | "baseRetryInterval"
  | "maxBackoffDelay"
  | "schedulerInstanceId"
>;

export interface WorkerObservation {
  readonly name: string;
  readonly concurrency: number;
  readonly activeCount: number;
  readonly paused: boolean;
  readonly hasSchema: boolean;
  readonly maxRetries: number;
  readonly baseRetryInterval: number;
  readonly maxBackoffDelay: number;
}

interface ProcessingScope {
  instanceId: ProcessingState["instanceId"];
  name?: string;
}

/** The workers of this instance, what they run, and whether they can take another job. */
export class WorkerAdmission {
  private readonly options: AdmissionOptions;
  private readonly registrations = new Map<string, WorkerRegistration>();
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

    const retryOptions = {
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

    // SAFETY: Each heterogeneous registration retains its handler and schema together.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserve the public generic handler API while storing registrations together.
    const registration = {
      handler,
      concurrency,
      retryOptions,
      ...definedProperty(options, "schema"),
      activeJobs: previous?.activeJobs ?? new Map(),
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
    const scope: ProcessingScope = {
      instanceId: this.options.schedulerInstanceId,
    };

    if (name !== undefined) {
      scope.name = name;
    }

    return {
      ...scope,
      paused: this.isPaused(name),
      globallyPaused: this.paused,
    };
  }
  workerObservations(name?: string): readonly WorkerObservation[] {
    let selected: Iterable<readonly [string, WorkerRegistration]> = this.registrations;

    if (name !== undefined) {
      const registration = this.registrations.get(name);
      selected = registration ? [[name, registration]] : [];
    }

    return [...selected].map(([workerName, worker]) => ({
      name: workerName,
      concurrency: worker.concurrency,
      activeCount: worker.activeJobs.size,
      paused: this.paused || this.pausedNames.has(workerName),
      hasSchema: worker.schema !== undefined,
      maxRetries: worker.retryOptions?.maxRetries ?? this.options.maxRetries,
      baseRetryInterval: worker.retryOptions?.baseRetryInterval ?? this.options.baseRetryInterval,
      maxBackoffDelay:
        worker.retryOptions?.maxBackoffDelay ??
        this.options.maxBackoffDelay ??
        DEFAULT_MAX_BACKOFF_DELAY,
    }));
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
      : instanceConcurrency - this.activeJobs().length;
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

    // A worker that replaces this one shares the map, so it also sees this job.
    const { activeJobs } = worker;
    const key = job.claimId ?? job._id.toString();
    activeJobs.set(key, job);

    return () => {
      activeJobs.delete(key);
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
    const running = this.activeJobs().flatMap(({ claimId }) => claimId ?? []);

    return [...this.heldClaims.union(new Set(running))];
  }
  activeJobs(): PersistedJob[] {
    return [...this.registrations.values()].flatMap(({ activeJobs }) => [...activeJobs.values()]);
  }
}
