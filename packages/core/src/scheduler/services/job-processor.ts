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
import type { WorkerAdmission, WorkerRegistration } from "./worker-admission.js";

/** A waiting poll for more names than this looks at all names. */
const MAX_WAITING_NAMES = 1024;

interface PollRequest {
  /** Undefined for all names. */
  readonly names: ReadonlySet<string> | undefined;
  readonly signal: AbortSignal;
}

/** Claims for one name in one poll. Its jobs keep this worker, also if another one replaces it. */
interface ClaimRound {
  readonly name: string;
  readonly worker: WorkerRegistration;
  readonly signal: AbortSignal;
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
  readonly options: Pick<
    ResolvedMonqueOptions,
    "instanceConcurrency" | "leaseDuration" | "heartbeatInterval"
  >;
}

/** The jobs that run when a `stop()` begins. Jobs of a later `start()` do not count. */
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

const waitForAll = async (executions: readonly Execution[]): Promise<void> => {
  await Promise.all(
    executions.map(async ({ ended }) => {
      await ended.promise;
    }),
  );
};

/** Claims due jobs and runs their handlers. Handlers keep running when the scheduler stops. */
export class JobProcessor {
  private readonly ctx: ProcessorDependencies;
  private readonly discovery: JobDiscovery;
  private polling = false;
  private waiting: PollRequest | null = null;
  private readonly executions = new Set<Execution>();
  private readonly runningHandlers = new Set<AbortController>();
  constructor(ctx: ProcessorDependencies) {
    this.ctx = ctx;
    this.discovery = new JobDiscovery(ctx);
  }
  /**
   * Claim due jobs with these names, or with any name. Only one poll runs at a time. The running
   * poll also does the work of the calls that arrive meanwhile. Rejects only if a listener throws.
   */
  async poll(names: ReadonlySet<string> | undefined, signal: AbortSignal): Promise<void> {
    this.addRequest(names, signal);

    if (this.polling) {
      return;
    }

    this.polling = true;

    try {
      while (this.waiting) {
        const request = this.waiting;
        this.waiting = null;
        // oxlint-disable-next-line eslint/no-await-in-loop -- Two polls at once would claim more jobs than there are free slots.
        await this.claimDueJobs(request);
      }
    } finally {
      this.polling = false;
    }
  }
  /** Abort the signal of every running handler. Their results are still recorded. */
  abortRunning(): void {
    for (const controller of this.runningHandlers) {
      controller.abort();
    }
  }
  captureDrain(): ExecutionDrain {
    const executions = [...this.executions];

    return {
      ended: waitForAll(executions),
      incompleteJobs: () =>
        executions.flatMap((execution) => (this.executions.has(execution) ? [execution.job] : [])),
    };
  }
  private addRequest(names: ReadonlySet<string> | undefined, signal: AbortSignal): void {
    const waiting = this.waiting ?? { names: new Set<string>() };
    const all = names && waiting.names?.union(names);
    this.waiting = { signal, names: all && all.size <= MAX_WAITING_NAMES ? all : undefined };
  }
  private async claimDueJobs({ names, signal }: PollRequest): Promise<void> {
    for (const name of await this.findDueNames(names, signal)) {
      const { admission } = this.ctx;
      const worker = admission.workers.get(name);

      if (worker) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The jobs of one name can use the slots of the next.
        await this.claimJobs({ name, worker, signal }, admission.availableSlots(name));
      }
    }
  }
  /** The names that can have due jobs and have a free slot, in claim order. */
  private async findDueNames(
    targetNames: ReadonlySet<string> | undefined,
    signal: AbortSignal,
  ): Promise<string[]> {
    const { admission, options } = this.ctx;
    const names = admission.orderedNames().filter((name) => this.canStart({ name, signal }));
    const available = new Set(names.filter((name) => admission.availableSlots(name) > 0));

    if (available.size === 0) {
      return [];
    }

    const due = await this.discovery.discoverDue(
      available,
      // With a limit for the whole instance, the next name in the rotation goes first.
      options.instanceConcurrency === undefined ? targetNames : undefined,
      signal,
    );

    return names.filter((name) => due.has(name));
  }
  /** Claim up to `slots` jobs. The batches grow, because most polls find only a few jobs. */
  private async claimJobs(round: ClaimRound, slots: number, batchSize = 1): Promise<void> {
    const size = Math.min(batchSize, slots);

    if (size <= 0 || !this.canStart(round)) {
      return;
    }

    const claims = Array.from({ length: size }, async () => await this.claim(round));
    // Wait for every claim, also if a listener throws.
    await Promise.allSettled(claims);
    const results = await Promise.all(claims);

    if (results.every((result) => result === "claimed")) {
      await this.claimJobs(round, slots - size, batchSize * 2);
    } else if (!results.includes("failed") && this.canStart(round)) {
      await this.discovery.notifyNextRun(round.name, round.signal);
    }
  }
  private async claim(round: ClaimRound): Promise<"claimed" | "empty" | "failed"> {
    const { admission, clock, emit, observe, options, ownership } = this.ctx;
    const claimId = randomUUID();
    // Heartbeats renew the claim from the moment it is sent until its handler starts.
    const release = admission.holdClaim(claimId);

    try {
      return await observe("dispatch", async () => {
        const sentAt = clock.monotonicNow();
        const job = await ownership.claimNext(round.name, claimId);

        if (!job) {
          return "empty";
        }

        admission.noteClaim(round.name);

        // A blocked event loop can delay the response. Another scheduler can have the job by now.
        const isLate = clock.monotonicNow() - sentAt >= options.heartbeatInterval;

        if (!isLate || !this.canStart(round) || (await this.confirmClaim(job, claimId))) {
          await this.startOrRelease(job, round);
        }

        return "claimed";
      });
    } catch (error) {
      emit("job:error", { error: toError(error) });

      return "failed";
    } finally {
      release();
    }
  }
  /** Renew a late claim. Returns false if another scheduler has recovered it. */
  private async confirmClaim(job: PersistedJob, claimId: string): Promise<boolean> {
    const { clock, options, ownership } = this.ctx;

    try {
      const sentAt = clock.monotonicNow();
      const renewed = await ownership.renewClaims([claimId]);
      const duration = clock.monotonicNow() - sentAt;

      // If the next heartbeat takes as long as this renewal did, it must arrive within the lease.
      if (renewed > 0 && duration + options.heartbeatInterval >= options.leaseDuration) {
        throw new ConnectionError(
          `Did not start job "${job.name}": the database answered too slowly to keep its lease, or a handler blocked the event loop`,
        );
      }

      return renewed > 0;
    } catch (error) {
      await Promise.allSettled([ownership.releaseOwnedClaim(job)]);
      throw error;
    }
  }
  private canStart({ name, signal }: Pick<ClaimRound, "name" | "signal">): boolean {
    return !signal.aborted && !this.ctx.admission.isPaused(name);
  }
  /** The scheduler can stop or pause while a claim is on its way. */
  private async startOrRelease(job: PersistedJob, round: ClaimRound): Promise<void> {
    if (this.canStart(round)) {
      void this.execute(job, round);

      return;
    }

    try {
      await this.ctx.ownership.releaseOwnedClaim(job);
    } catch (error) {
      // After a restart this also reports a claim of the previous run.
      if (this.ctx.isRunning()) {
        this.ctx.emit("job:error", { error: toError(error), job });
      }
    }
  }
  /** Run a job in the background. Rejects only if a listener throws. */
  private async execute(job: PersistedJob, { name, worker }: ClaimRound): Promise<void> {
    const { admission, emit, notifyPendingJob, observe } = this.ctx;
    const finish = admission.beginExecution(name, job);
    const execution: Execution = { job, ended: Promise.withResolvers() };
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
      finish();
      // A waiting job can use the slot.
      notifyPendingJob(job.name);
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
