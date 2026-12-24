import { randomUUID } from "node:crypto";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Collection } from "mongodb";

import type { EmitEvent } from "@/events";
import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { ConnectionError, PayloadValidationError, toError } from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import type { MonqueClock } from "../types.js";
import { JobDiscovery } from "./job-discovery.js";
import type { JobOwnership } from "./job-ownership.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";
import type { Slot, WorkerAdmission, WorkerRegistration } from "./worker-admission.js";

/** One claim with a slot for each job. */
interface Claim {
  readonly claimId: string;
  readonly name: string;
  /** How many claims in a row found a job before this one. */
  readonly streak: number;
  readonly slots: readonly Slot[];
}

interface Execution {
  readonly job: PersistedJob;
  readonly ended: PromiseWithResolvers<void>;
}

interface ProcessorDependencies {
  readonly collection: Collection;
  readonly clock: MonqueClock;
  readonly admission: WorkerAdmission;
  readonly ownership: JobOwnership;
  readonly observe: ObserveOperation;
  readonly emit: EmitEvent;
  readonly isRunning: () => boolean;
  readonly notifyPendingJob: NotifyPendingJob;
  readonly notifyObservedJob: NotifyPendingJob;
  readonly options: Pick<
    ResolvedMonqueOptions,
    "pollInterval" | "leaseDuration" | "heartbeatInterval" | "instanceConcurrency"
  >;
}

/** The claims and jobs of the moment when a `stop()` begins. Those of a later `start()` do not count. */
export interface ExecutionDrain {
  readonly ended: Promise<void>;
  readonly incompleteJobs: () => PersistedJob[];
}

const validatePayload = async (
  job: PersistedJob,
  schema: StandardSchemaV1,
): Promise<PersistedJob> => {
  const result = await schema["~standard"].validate(job.data);

  if (result.issues) {
    throw new PayloadValidationError(job.name, result.issues);
  }

  return { ...job, data: result.value };
};

const waitForAll = async (
  claims: readonly Promise<void>[],
  executions: readonly Execution[],
): Promise<void> => {
  await Promise.allSettled(claims);
  await Promise.all(
    executions.map(async ({ ended }) => {
      await ended.promise;
    }),
  );
};

const CLAIM_LIMITS = {
  /** The claims share the connections of the MongoDB client with the application. */
  open: 20,
  /** Up to about this number, claims for single jobs are the fastest. More slow each other down. */
  single: 10,
};

/**
 * Claims due jobs and runs their handlers. Handlers keep running when the scheduler stops.
 *
 * As long as a name can have due jobs, a claim is open for each free slot: one claim per job, or one
 * for all of them if many slots are free. Each claim that ends and each slot that becomes free starts
 * the next claims.
 */
export class JobProcessor {
  private readonly ctx: ProcessorDependencies;
  private readonly claimLimits: typeof CLAIM_LIMITS;
  private readonly discovery: JobDiscovery;
  /** The names to claim next, each with the claims in a row that found a job. The oldest comes first. */
  private readonly due = new Map<string, number>();
  /** Of the latest poll. Aborted when the scheduler stops. */
  private signal = AbortSignal.abort();
  private reading = false;
  private readAgain = false;
  private readonly openClaims = new Set<Claim>();
  private readonly claims = new Set<Promise<void>>();
  private readonly executions = new Set<Execution>();
  private readonly runningHandlers = new Set<AbortController>();
  constructor(ctx: ProcessorDependencies, claimLimits = CLAIM_LIMITS) {
    this.ctx = ctx;
    this.claimLimits = claimLimits;
    this.discovery = new JobDiscovery(ctx);
  }
  /**
   * Claim due jobs with these names, or with any name. Resolves once it knows the due names, and
   * rejects only if a listener throws.
   */
  async poll(names: ReadonlySet<string> | undefined, signal: AbortSignal): Promise<void> {
    this.signal = signal;

    if (names && (await this.discovery.matchesNamesExactly(signal))) {
      this.claimDue(names);
    } else {
      await this.readDueNames();
    }
  }
  /** Abort the signal of every running handler. Their results are still recorded. */
  abortRunning(): void {
    for (const controller of this.runningHandlers) {
      controller.abort();
    }
  }
  captureDrain(): ExecutionDrain {
    const claims = [...this.claims];
    const executions = [...this.executions];

    return {
      ended: waitForAll(claims, executions),
      incompleteJobs: () =>
        executions.flatMap((execution) => (this.executions.has(execution) ? [execution.job] : [])),
    };
  }
  /** Only one read runs at a time. Polls that arrive meanwhile share the next one. */
  private async readDueNames(): Promise<void> {
    this.readAgain = true;

    if (this.reading) {
      return;
    }

    this.reading = true;

    try {
      while (this.readAgain) {
        this.readAgain = false;
        const { signal } = this;
        // oxlint-disable-next-line eslint/no-await-in-loop -- The next read answers every poll that arrived during this one.
        this.claimDue(await this.findDueNames(signal));
      }
    } finally {
      this.reading = false;
    }
  }
  private async findDueNames(signal: AbortSignal): Promise<ReadonlySet<string>> {
    const { admission } = this.ctx;

    if (admission.workers.size === 0) {
      return new Set();
    }

    const isExact = await this.discovery.matchesNamesExactly(signal);

    const unknown = [...admission.workers.keys()].filter(
      (name) => !this.due.has(name) && !this.isClaiming(name) && !admission.isPaused(name),
    );

    if (signal.aborted || unknown.length === 0 || !isExact) {
      return new Set(signal.aborted ? [] : unknown);
    }

    return await this.discovery.findDue(new Set(unknown), signal);
  }
  private claimDue(names: ReadonlySet<string>): void {
    const { workers } = this.ctx.admission;

    for (const name of names) {
      if (workers.has(name) && !this.due.has(name)) {
        this.due.set(name, 0);
      }
    }

    this.startClaims();
  }
  private startClaims(): void {
    for (const [name, streak] of this.due) {
      const openClaims = this.claimLimits.open - this.openClaims.size;

      if (openClaims <= 0) {
        return;
      }

      const freeSlots = this.canStart(name) ? this.freeSlots(name) : 0;

      if (streak >= 2 && freeSlots > this.claimLimits.single) {
        this.startClaim(name, streak, freeSlots);
      } else {
        // Often only one job is due, so the first claims come one after the other.
        const count = Math.min(freeSlots, openClaims, streak < 2 ? 1 : freeSlots);

        for (let index = 0; index < count; index += 1) {
          this.startClaim(name, streak, 1);
        }
      }
    }
  }
  /** The slots for the next claims of a name. A claim for many jobs already asks for all of them. */
  private freeSlots(name: string): number {
    const { admission, options } = this.ctx;
    const openClaims = [...this.openClaims];

    if (openClaims.some((claim) => claim.name === name && claim.slots.length > 1)) {
      return 0;
    }

    const freeSlots = admission.freeSlots(name);

    if (options.instanceConcurrency === undefined) {
      return freeSlots;
    }

    // The names share the slots of an instance with a limit.
    const names = new Set([...this.due.keys(), ...openClaims.map((claim) => claim.name)]);

    return Math.ceil(freeSlots / names.size);
  }
  private startClaim(name: string, streak: number, count: number): void {
    const claimId = randomUUID();
    const slots = this.ctx.admission.occupy(name, claimId, count);
    const claim: Claim = { claimId, name, streak, slots };
    // From now on, a new sign of a due job adds the name again.
    this.due.delete(name);
    this.openClaims.add(claim);
    const ended = this.claim(claim);
    this.claims.add(ended);
    void ended.finally(() => {
      this.claims.delete(ended);
    });
  }
  private isClaiming(name: string): boolean {
    return [...this.openClaims].some((claim) => claim.name === name);
  }
  private async claim(claim: Claim): Promise<void> {
    const { admission, clock, emit, notifyPendingJob, observe, options } = this.ctx;
    const { name, slots } = claim;
    let foundLast = false;

    try {
      foundLast = await observe("dispatch", async () => await this.claimAndStart(claim));
    } catch (error) {
      notifyPendingJob(name, new Date(clock.now() + options.pollInterval));
      emit("job:error", { error: toError(error) });
    } finally {
      for (const slot of slots) {
        if (!slot.running) {
          admission.release(slot);
        }
      }

      this.openClaims.delete(claim);
      this.startClaims();
    }

    if (foundLast && this.canStart(name) && !this.due.has(name) && !this.isClaiming(name)) {
      await this.discovery.notifyNextRun(name, this.signal);
    }
  }
  /** Returns whether no other job was due. */
  private async claimAndStart(claim: Claim): Promise<boolean> {
    const { claimId, name, slots, streak } = claim;
    const { jobs, foundLast } = await this.acquire(claim);
    const unstarted: PersistedJob[] = [];

    for (const [index, job] of jobs.entries()) {
      const slot = slots[index];
      const worker = this.ctx.admission.workers.get(name);

      // While a claim is open, and in a listener for `job:start`, the application can stop or pause
      // the scheduler and replace the worker.
      if (slot && worker && this.canStart(name)) {
        void this.execute(job, worker, slot);
      } else {
        unstarted.push(job);
      }
    }

    if (unstarted.length > 0) {
      await this.release(claimId, unstarted);
    }

    if (!foundLast) {
      this.due.set(name, jobs.length > 0 ? streak + 1 : 0);
    }

    return foundLast;
  }
  private async acquire(claim: Claim) {
    const { clock, options, ownership } = this.ctx;
    const { claimId, name, slots } = claim;

    try {
      const sentAt = clock.monotonicNow();
      // Heartbeats renew the claim from this moment on, because its slots are occupied.
      const claimed = await ownership.claim(name, claimId, slots.length);
      // A blocked event loop can delay the response. Another scheduler can have the jobs by now.
      const isLate = clock.monotonicNow() - sentAt >= options.heartbeatInterval;

      return isLate && claimed.jobs.length > 0 && this.canStart(name)
        ? { ...claimed, jobs: await this.confirm(claim, claimed.jobs) }
        : claimed;
    } catch (error) {
      // The database can hold the claim although its response did not arrive.
      await Promise.allSettled([ownership.releaseClaim(claimId)]);
      throw error;
    }
  }
  /** Renew a late claim. Returns the jobs that no other scheduler has recovered. */
  private async confirm({ claimId, name }: Claim, jobs: PersistedJob[]): Promise<PersistedJob[]> {
    const { clock, options, ownership } = this.ctx;
    const sentAt = clock.monotonicNow();
    const renewed = await ownership.renewClaims([claimId]);
    const duration = clock.monotonicNow() - sentAt;

    // If the next heartbeat takes as long as this renewal did, it must arrive within the lease.
    if (renewed > 0 && duration + options.heartbeatInterval >= options.leaseDuration) {
      throw new ConnectionError(
        `Did not start the claimed "${name}" jobs: the database answered too slowly to keep their lease, or a handler blocked the event loop`,
      );
    }

    return renewed === jobs.length ? jobs : await ownership.findClaimed(claimId, jobs);
  }
  private canStart(name: string): boolean {
    return !this.signal.aborted && !this.ctx.admission.isPaused(name);
  }
  private async release(claimId: string, jobs: readonly PersistedJob[]): Promise<void> {
    try {
      await this.ctx.ownership.releaseClaim(claimId, jobs);
    } catch (error) {
      if (this.ctx.isRunning()) {
        for (const job of jobs) {
          this.ctx.emit("job:error", { error: toError(error), job });
        }
      }
    }
  }
  /** Run a job in the background. Rejects only if a listener throws. */
  private async execute(job: PersistedJob, worker: WorkerRegistration, slot: Slot): Promise<void> {
    const { admission, emit, observe } = this.ctx;
    const execution: Execution = { job, ended: Promise.withResolvers() };
    slot.running = true;
    this.executions.add(execution);

    try {
      try {
        await observe("execution", async () => {
          await this.complete(job, worker);
        });
      } catch (error) {
        await this.fail(job, worker, toError(error));
      }
    } catch (error) {
      emit("job:error", { error: toError(error), job });
    } finally {
      this.executions.delete(execution);
      admission.release(slot);
      this.startClaims();
      execution.ended.resolve();
    }
  }
  /** Run the handler and store that the job is complete. */
  private async complete(job: PersistedJob, worker: WorkerRegistration): Promise<void> {
    const { clock, emit, ownership } = this.ctx;
    const startedAt = clock.monotonicNow();
    emit("job:start", job);
    await this.runHandler(job, worker);
    const duration = clock.monotonicNow() - startedAt;
    const completed = await ownership.completeOwned(job);

    if (completed) {
      this.notifyNextRun(completed);
      emit("job:complete", { job: completed, duration });
    }
  }
  private async runHandler(job: PersistedJob, worker: WorkerRegistration): Promise<void> {
    const { observe } = this.ctx;
    const { schema } = worker;
    const controller = new AbortController();
    this.runningHandlers.add(controller);

    try {
      const input = schema
        ? await observe("validation", async () => await validatePayload(job, schema))
        : job;

      await observe("worker", async () => {
        // The validation can outlast the shutdown timeout.
        controller.signal.throwIfAborted();

        try {
          await worker.handler(input, { signal: controller.signal });
        } finally {
          // A handler that finished must not abort, also if its result is not stored yet.
          this.runningHandlers.delete(controller);
        }
      });
    } finally {
      this.runningHandlers.delete(controller);
    }
  }
  private async fail(job: PersistedJob, worker: WorkerRegistration, error: Error): Promise<void> {
    const failed = await this.ctx.ownership.failOwned(job, error, worker.retryOptions);

    if (failed) {
      this.notifyNextRun(failed);
      this.ctx.emit("job:fail", {
        error,
        job: failed,
        willRetry: failed.status === JobStatus.PENDING,
      });
    }
  }
  /** A retry and a recurring job run again. */
  private notifyNextRun(job: PersistedJob): void {
    if (job.status === JobStatus.PENDING) {
      this.ctx.notifyPendingJob(job.name, job.nextRunAt);
    }
  }
}
