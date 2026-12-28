import { randomUUID } from "node:crypto";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobHandler, QueueViewWorkerSummary } from "@/jobs";
import { DEFAULT_MAX_BACKOFF_DELAY, validateJobName, WorkerRegistrationError } from "@/shared";

import { validateIntegerOption, validateRetryOptions } from "../options.js";
import type { ResolvedMonqueOptions } from "../options.js";
import type { ProcessingState, RetryOptions, WorkerOptions } from "../types.js";

/** A place for one job of a worker, from the moment its claim is sent until its handler ends. */
export interface Slot {
  /** The name of the worker. */
  readonly name: string;
  /** Of the job that takes this place. */
  readonly claimId: string;
  /** False while the claim is on its way. */
  running: boolean;
}

/** A registered worker and its occupied slots. */
export interface WorkerRegistration<T = unknown> {
  readonly handler: JobHandler<T>;
  readonly concurrency: number;
  /** Worker options, or else the scheduler options from the time of the registration. */
  readonly retryOptions: RetryOptions &
    Required<Pick<RetryOptions, "maxAttempts" | "baseRetryInterval">>;
  readonly schema?: StandardSchemaV1<unknown, T>;
  /** A replacement worker takes over the same set. */
  readonly slots: Set<Slot>;
}

type AdmissionOptions = Pick<
  ResolvedMonqueOptions,
  | "defaultWorkerConcurrency"
  | "instanceConcurrency"
  | "maxAttempts"
  | "baseRetryInterval"
  | "maxBackoffDelay"
  | "schedulerInstanceId"
>;

const countRunning = ({ slots }: WorkerRegistration): number =>
  [...slots].filter(({ running }) => running).length;

/** The workers of this instance, what they run, and whether they can take another job. */
export class WorkerAdmission {
  private readonly options: AdmissionOptions;
  private readonly registrations = new Map<string, WorkerRegistration>();
  private readonly slots = new Set<Slot>();
  private readonly pausedNames = new Set<string>();
  private paused = false;
  constructor(options: AdmissionOptions) {
    this.options = options;
  }
  get workers(): ReadonlyMap<string, WorkerRegistration> {
    return this.registrations;
  }
  register<T>(
    name: string,
    handler: JobHandler<T>,
    options: WorkerOptions = {},
    schema?: StandardSchemaV1<unknown, T>,
  ): void {
    validateJobName(name);

    // TypeScript accepts these options of 1.x in a variable. Ignored, they would change how a job runs.
    if ("schema" in options) {
      throw new WorkerRegistrationError(
        `register() has no schema option. Use defineJob("${name}", { schema }) instead.`,
        name,
      );
    }

    if ("maxRetries" in options) {
      throw new WorkerRegistrationError(
        `The worker of "${name}" has the option maxRetries of 1.x. Use maxAttempts instead, with 1 in place of 0.`,
        name,
      );
    }

    const concurrency = options.concurrency ?? this.options.defaultWorkerConcurrency;
    validateIntegerOption("concurrency", concurrency);

    const retryOptions: WorkerRegistration["retryOptions"] = {
      maxAttempts: options.maxAttempts ?? this.options.maxAttempts,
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
      ...(schema && { schema }),
      slots: previous?.slots ?? new Set(),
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
      selected.map(([workerName, worker]) => [
        workerName,
        {
          concurrency: worker.concurrency,
          activeCount: countRunning(worker),
          paused: this.isPaused(workerName),
          hasSchema: worker.schema !== undefined,
          maxAttempts: worker.retryOptions.maxAttempts,
          baseRetryInterval: worker.retryOptions.baseRetryInterval,
          maxBackoffDelay: worker.retryOptions.maxBackoffDelay ?? DEFAULT_MAX_BACKOFF_DELAY,
        },
      ]),
    );
  }
  /** How many jobs all workers together can take now. */
  freeInstanceSlots(): number {
    const { instanceConcurrency = Infinity } = this.options;

    return instanceConcurrency - this.slots.size;
  }
  /** How many jobs this worker can take now. */
  freeSlots(name: string): number {
    const worker = this.registrations.get(name);

    return worker
      ? Math.max(Math.min(worker.concurrency - worker.slots.size, this.freeInstanceSlots()), 0)
      : 0;
  }
  /** Whether one more job can run. A replacement can allow fewer jobs than were claimed. */
  canRunAnother(name: string): boolean {
    const worker = this.registrations.get(name);

    return (
      worker !== undefined &&
      (worker.slots.size <= worker.concurrency || countRunning(worker) < worker.concurrency)
    );
  }
  /** Occupy slots before the claim is sent, because the jobs that it finds need them. */
  occupy(name: string, count: number): Slot[] {
    const occupied = Array.from({ length: count }, (): Slot => ({
      name,
      claimId: randomUUID(),
      running: false,
    }));

    for (const slot of occupied) {
      this.registrations.get(name)?.slots.add(slot);
      this.slots.add(slot);
    }

    return occupied;
  }
  release(slot: Slot): void {
    this.registrations.get(slot.name)?.slots.delete(slot);
    this.slots.delete(slot);
  }
  /** Heartbeats renew these claims. The database can hold one before its response arrives. */
  activeClaimIds(): string[] {
    return [...this.slots].map(({ claimId }) => claimId);
  }
}
