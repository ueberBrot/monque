import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Collection } from "mongodb";

import { reportError } from "@/events";
import type { EmitEvent } from "@/events";
import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { ConnectionError, isOutage, PayloadValidationError, toError } from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import { waitUnlessAborted } from "../timers.js";
import type { MonqueClock } from "../types.js";
import { JobDiscovery } from "./job-discovery.js";
import type { JobOwnership } from "./job-ownership.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";
import { UnstartedJobError } from "./unstarted-job-error.js";
import type { Slot, WorkerAdmission, WorkerRegistration } from "./worker-admission.js";

/** One claim with a slot for each job. */
interface Claim {
  readonly name: string;
  /** How many claims in a row found a job before this one. */
  readonly streak: number;
  readonly slots: readonly Slot[];
  readonly ended: PromiseWithResolvers<void>;
}

interface ClaimedJob {
  readonly job: PersistedJob;
  readonly slot: Slot;
  /** From when on the lease is known to run, on the monotonic clock. */
  readonly ownedAt: number;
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

/** How long the scheduler waits before it tries again to store a result, in milliseconds. */
const OUTAGE_RETRY_INTERVAL = 1000;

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

const disposedBefore = ({ name }: PersistedJob): UnstartedJobError =>
  new UnstartedJobError(`The scheduler was disposed before a "${name}" job ran`);

const claimIdsOf = (slots: readonly Slot[]): string[] => slots.map(({ claimId }) => claimId);

const waitForAll = async (operations: readonly (Claim | Execution)[]): Promise<void> => {
  await Promise.all(
    operations.map(async ({ ended }) => {
      await ended.promise;
    }),
  );
};

const CLAIM_LIMITS = {
  /** The claims share the connections of the MongoDB client with the application. */
  open: 20,
  /** Up to about this number, claims for single jobs are the fastest. More slow each other down. */
  single: 10,
  /** Jobs of one claim. */
  many: 100,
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
  /** The claims whose slots can still get a job. */
  private readonly openClaims = new Set<Claim>();
  /** The claims that can still send a command. */
  private readonly claims = new Set<Claim>();
  private readonly executions = new Set<Execution>();
  private readonly runningHandlers = new Set<AbortController>();
  constructor(ctx: ProcessorDependencies, claimLimits = CLAIM_LIMITS) {
    this.ctx = ctx;
    this.claimLimits = claimLimits;
    this.discovery = new JobDiscovery(ctx);
  }
  /**
   * Claim due jobs with these names, or with any name. Resolves once it knows the due names, and
   * never rejects.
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
      try {
        controller.abort();
      } catch {
        // A handler can freeze its signal. The scheduler waits for it, but must still abort the others.
      }
    }
  }
  captureDrain(): ExecutionDrain {
    const executions = [...this.executions];

    return {
      ended: waitForAll([...this.claims, ...executions]),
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

    const unknown = [...admission.workers.keys()].filter(
      (name) => !this.due.has(name) && !this.isClaiming(name) && !admission.isPaused(name),
    );

    return unknown.length > 0 ? await this.discovery.findDue(new Set(unknown), signal) : new Set();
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

      if (openClaims <= 0 || this.ctx.admission.freeInstanceSlots() <= 0) {
        return;
      }

      const freeSlots = this.canStart(name) ? this.freeSlots(name) : 0;

      if (streak >= 2 && freeSlots > this.claimLimits.single) {
        this.startClaim(name, streak, Math.min(freeSlots, this.claimLimits.many));
      } else {
        // Often only one job is due, so the first claims come one after the other.
        const count = Math.min(freeSlots, openClaims, streak < 2 ? 1 : freeSlots);

        // Instrumentation of a claim can stop or pause the scheduler, or replace the worker.
        for (let index = 0; index < count && this.canTakeJob(name); index += 1) {
          this.startClaim(name, streak, 1);
        }
      }
    }
  }
  /** The slots for the next claims of a name. A claim for many jobs already asks for all of them. */
  private freeSlots(name: string): number {
    const openClaims = [...this.openClaims];

    if (openClaims.some((claim) => claim.name === name && claim.slots.length > 1)) {
      return 0;
    }

    const { admission } = this.ctx;
    const freeSlots = admission.freeSlots(name);

    if (this.ctx.options.instanceConcurrency === undefined || freeSlots === 0) {
      return freeSlots;
    }

    const shared = admission.freeInstanceSlots();

    return Math.min(freeSlots, Math.ceil(shared / this.countReadyNames(name, shared)));
  }
  /**
   * How many names can take a job and share the slots of an instance with a limit. Thousands of names
   * can be due, so this stops at `limit`.
   */
  private countReadyNames(name: string, limit: number): number {
    const ready = new Set([name]);

    for (const claim of this.openClaims) {
      if (this.canTakeJob(claim.name)) {
        ready.add(claim.name);
      }
    }

    for (const due of this.due.keys()) {
      if (ready.size >= limit) {
        break;
      }

      if (this.canTakeJob(due)) {
        ready.add(due);
      }
    }

    return ready.size;
  }
  private startClaim(name: string, streak: number, count: number): void {
    const slots = this.ctx.admission.occupy(name, count);
    const claim: Claim = { name, streak, slots, ended: Promise.withResolvers() };
    // From now on, a new sign of a due job adds the name again.
    this.due.delete(name);
    this.openClaims.add(claim);
    this.claims.add(claim);
    void this.claim(claim).finally(() => {
      this.claims.delete(claim);
      claim.ended.resolve();
    });
  }
  private isClaiming(name: string): boolean {
    return [...this.openClaims].some((claim) => claim.name === name);
  }
  private async claim(claim: Claim): Promise<void> {
    const { admission, observe } = this.ctx;
    const { name, slots } = claim;
    let foundLast = false;

    try {
      foundLast = await observe("dispatch", async () => await this.claimAndStart(claim));
    } catch (error) {
      this.tryAgainLater(name);
      reportError(this.ctx.emit, error);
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
  private async claimAndStart({ name, slots, streak }: Claim): Promise<boolean> {
    const { clock, ownership } = this.ctx;

    try {
      const sentAt = clock.monotonicNow();
      // Heartbeats renew the claims from this moment on, because their slots are occupied.
      const { jobs, foundLast } = await ownership.claim(name, claimIdsOf(slots), this.signal);

      const claimed = jobs.flatMap((job) => {
        const slot = slots.find(({ claimId }) => claimId === job.claimId);

        return slot ? [{ job, slot, ownedAt: sentAt }] : [];
      });

      const unstarted = await this.startJobs(name, claimed);

      if (unstarted.length > 0) {
        await this.release(unstarted);
      }

      if (!foundLast || unstarted.length > 0) {
        this.due.set(name, jobs.length > unstarted.length ? streak + 1 : 0);
      }

      return foundLast;
    } catch (error) {
      const unused = slots.filter(({ running }) => !running);
      // The database can hold a claim although its response did not arrive.
      await Promise.allSettled([ownership.releaseClaims(claimIdsOf(unused))]);
      throw error;
    }
  }
  /**
   * Start the jobs, and return those that cannot start. While a claim is open, and in a listener
   * for `job:start`, the application can stop or pause the scheduler and replace the worker.
   */
  private async startJobs(name: string, claimed: ClaimedJob[]): Promise<ClaimedJob[]> {
    const { admission } = this.ctx;
    let waiting = claimed;

    while (this.canStart(name) && admission.canRunAnother(name)) {
      const [next, ...others] = waiting;
      const worker = admission.workers.get(name);

      if (!next || !worker) {
        break;
      }

      if (this.isLate(next)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The jobs start in their order.
        waiting = await this.confirm(name, waiting);
      } else {
        void this.execute(next, worker);
        waiting = others;
      }
    }

    return waiting;
  }
  /**
   * Whether the lease of the job can be over, because its claim took long or a handler blocked the
   * event loop. Another scheduler can have the job then.
   */
  private isLate({ ownedAt }: ClaimedJob): boolean {
    const { clock, options } = this.ctx;

    return clock.monotonicNow() - ownedAt >= options.heartbeatInterval;
  }
  /** Renew late claims. Returns the jobs that no other scheduler has recovered. */
  private async confirm(name: string, claimed: readonly ClaimedJob[]): Promise<ClaimedJob[]> {
    const { clock, options, ownership } = this.ctx;
    const claimIds = claimIdsOf(claimed.map(({ slot }) => slot));
    const sentAt = clock.monotonicNow();
    const renewed = await ownership.renewClaims(claimIds);
    const ownedAt = clock.monotonicNow();

    // If the next heartbeat takes as long as this renewal did, it must arrive within the lease.
    if (renewed > 0 && ownedAt - sentAt + options.heartbeatInterval >= options.leaseDuration) {
      throw new ConnectionError(
        `Did not start the claimed "${name}" jobs: the database answered too slowly to keep their lease, or a handler blocked the event loop`,
      );
    }

    const owned = renewed < claimIds.length ? await ownership.findOwned(claimIds) : claimIds;

    return claimed.flatMap(({ job, slot }) =>
      owned.includes(slot.claimId) ? [{ job, slot, ownedAt }] : [],
    );
  }
  private canStart(name: string): boolean {
    return !this.signal.aborted && !this.ctx.admission.isPaused(name);
  }
  private canTakeJob(name: string): boolean {
    return this.canStart(name) && this.ctx.admission.freeSlots(name) > 0;
  }
  private tryAgainLater(name: string): void {
    const { clock, notifyPendingJob, options } = this.ctx;
    notifyPendingJob(name, new Date(clock.now() + options.pollInterval));
  }
  private async release(claimed: readonly ClaimedJob[]): Promise<void> {
    try {
      await this.ctx.ownership.releaseClaims(claimIdsOf(claimed.map(({ slot }) => slot)));
    } catch (error) {
      if (this.ctx.isRunning()) {
        for (const { job } of claimed) {
          reportError(this.ctx.emit, error, job);
        }
      }
    }
  }
  /** Run a job in the background. Never rejects. */
  private async execute(claimed: ClaimedJob, worker: WorkerRegistration): Promise<void> {
    const { admission, emit, observe } = this.ctx;
    const { job, slot } = claimed;
    const execution: Execution = { job, ended: Promise.withResolvers() };
    slot.running = true;
    this.executions.add(execution);

    try {
      try {
        await observe("execution", async () => {
          await this.complete(claimed, worker);
        });
      } catch (error) {
        await (error instanceof UnstartedJobError
          ? this.giveBack(claimed, error)
          : this.fail(job, worker, toError(error)));
      }
    } catch (error) {
      reportError(emit, error, job);
    } finally {
      this.executions.delete(execution);
      admission.release(slot);
      this.startClaims();
      execution.ended.resolve();
    }
  }
  /** Run the handler and store that the job is complete. */
  private async complete(claimed: ClaimedJob, worker: WorkerRegistration): Promise<void> {
    const { clock, emit } = this.ctx;
    const { job } = claimed;
    const startedAt = clock.monotonicNow();
    emit("job:start", job);
    await this.runHandler(claimed, worker);
    const duration = clock.monotonicNow() - startedAt;
    const completed = await this.storeCompletion(job);

    if (completed) {
      this.notifyNextRun(completed);
      emit("job:complete", { job: completed, duration });
    }
  }
  /**
   * Store that the handler succeeded. During an outage, this tries again for the duration of a
   * lease, unless the scheduler stops. An outage never makes this a failed attempt. If the result
   * cannot be stored, the job runs again after its lease.
   */
  private async storeCompletion(job: PersistedJob): Promise<PersistedJob | null> {
    const { clock, emit, options, ownership } = this.ctx;
    const finishedAt = new Date(clock.now());
    const giveUpAt = clock.monotonicNow() + options.leaseDuration;

    for (let repeated = false; ; repeated = true) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt follows a failed one.
        return await ownership.completeOwned(job, finishedAt, repeated);
      } catch (error) {
        if (!isOutage(error)) {
          throw error;
        }

        if (this.signal.aborted || clock.monotonicNow() >= giveUpAt) {
          reportError(emit, error, job);

          return null;
        }
      }

      // oxlint-disable-next-line eslint/no-await-in-loop -- MongoDB needs time to come back.
      await waitUnlessAborted(clock, OUTAGE_RETRY_INTERVAL, this.signal);
    }
  }
  private async runHandler(claimed: ClaimedJob, worker: WorkerRegistration): Promise<void> {
    const { observe } = this.ctx;
    const { job } = claimed;
    const { schema } = worker;
    let owned = claimed;
    const controller = new AbortController();
    this.runningHandlers.add(controller);

    try {
      // Without a schema, the handler starts at once, so it can pause the scheduler before the next job.
      const input = schema ? await this.validate(job, schema, controller.signal) : job;

      await observe("worker", async () => {
        // Other handlers and instrumentation can block the event loop before this one, also after a renewal.
        while (this.isLate(owned)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Each renewal must end before the next check.
          owned = await this.keepClaim(owned);
        }

        // The validation and a renewal can outlast the shutdown timeout.
        if (controller.signal.aborted) {
          throw disposedBefore(job);
        }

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
  /** Validate the payload. After a shutdown, a validator can fail because its services are gone. */
  private async validate(
    job: PersistedJob,
    schema: StandardSchemaV1,
    signal: AbortSignal,
  ): Promise<PersistedJob> {
    try {
      return await this.ctx.observe("validation", async () => await validatePayload(job, schema));
    } catch (error) {
      throw signal.aborted ? disposedBefore(job) : error;
    }
  }
  /** Renew the late claim of a job, or throw an `UnstartedJobError`. */
  private async keepClaim(claimed: ClaimedJob): Promise<ClaimedJob> {
    const { name } = claimed.job;
    let owned: ClaimedJob | undefined;

    try {
      [owned] = await this.confirm(name, [claimed]);
    } catch (error) {
      throw new UnstartedJobError(`Could not renew the claim of a "${name}" job`, { cause: error });
    }

    if (!owned) {
      throw new UnstartedJobError(`Another scheduler recovered a "${name}" job`);
    }

    return owned;
  }
  /** Give back a job whose handler did not run. */
  private async giveBack(claimed: ClaimedJob, { cause }: UnstartedJobError): Promise<void> {
    const { job } = claimed;
    // If another scheduler has the job, this changes nothing.
    await this.release([claimed]);

    if (cause !== undefined) {
      this.tryAgainLater(job.name);
      reportError(this.ctx.emit, cause, job);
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
