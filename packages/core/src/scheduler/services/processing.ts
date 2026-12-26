import type { Collection } from "mongodb";

import type { EmitEvent } from "@/events";
import { SchedulerStateError, ShutdownTimeoutError } from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import { waitAtMost } from "../timers.js";
import type { MonqueClock } from "../types.js";
import { ChangeStreamHandler } from "./change-stream-handler.js";
import type { JobOwnership } from "./job-ownership.js";
import { JobProcessor } from "./job-processor.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import { PendingNotificationRouter } from "./pending-notification-router.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";
import { SchedulerMaintenance } from "./scheduler-maintenance.js";
import type { MaintenanceRun } from "./scheduler-maintenance.js";
import type { WorkerAdmission } from "./worker-admission.js";

interface ProcessingDependencies {
  readonly collection: Collection;
  readonly clock: MonqueClock;
  readonly options: ResolvedMonqueOptions;
  readonly admission: WorkerAdmission;
  readonly ownership: JobOwnership;
  readonly observe: ObserveOperation;
  readonly emit: EmitEvent;
}

/** From one `start()` to the next `stop()`. */
interface ProcessingRun {
  /** A `stop()` during the start also finds this, because it reads it again after it waited. */
  maintenance?: MaintenanceRun;
}

/**
 * Starts and stops everything that runs in the background. A listener, or application code that
 * the MongoDB driver calls, can stop or restart this between two steps.
 */
export class Processing {
  private readonly ctx: ProcessingDependencies;
  private readonly processor: JobProcessor;
  private readonly notifications: PendingNotificationRouter;
  private readonly streams: ChangeStreamHandler;
  private readonly maintenance: SchedulerMaintenance;
  private run: ProcessingRun | null = null;
  constructor(ctx: ProcessingDependencies) {
    this.ctx = ctx;
    const isRunning = () => this.running;

    const notifyPendingJob: NotifyPendingJob = (name, nextRunAt) => {
      this.notifyPendingJob(name, nextRunAt);
    };

    this.processor = new JobProcessor({
      ...ctx,
      isRunning,
      notifyPendingJob,
      notifyObservedJob: (name, nextRunAt) => {
        this.notifications.notifyObservedJob(name, nextRunAt);
      },
    });
    this.notifications = new PendingNotificationRouter({
      ...ctx,
      isRunning,
      dispatch: async (names, signal) => {
        await this.processor.poll(names, signal);
      },
    });
    this.streams = new ChangeStreamHandler({ ...ctx, isRunning }, this.notifications);
    this.maintenance = new SchedulerMaintenance({
      ...ctx,
      notifyPendingJob,
      activeClaimIds: () => ctx.admission.activeClaimIds(),
    });
  }
  get running(): boolean {
    return this.run !== null;
  }
  /** Recover expired claims, and make sure that no other scheduler uses the ID of this one. */
  async prepare(): Promise<void> {
    const { emit, options, ownership } = this.ctx;
    const count = await ownership.recoverStaleJobs([]);

    if (count > 0) {
      emit("stale:recovered", { count });
    }

    const activeName = await ownership.findActiveInstanceJob();

    if (activeName !== null) {
      throw new SchedulerStateError(
        `Another active Monque instance is using schedulerInstanceId "${options.schedulerInstanceId}". ` +
          `Found processing job "${activeName}" with recent heartbeat. ` +
          `Use a unique schedulerInstanceId or wait for the other instance to stop.`,
      );
    }
  }
  start(): void {
    if (this.run) {
      return;
    }

    const run: ProcessingRun = {};
    this.run = run;
    this.streams.setup();

    if (run === this.run) {
      this.notifications.start();
    }

    if (run === this.run) {
      run.maintenance = this.maintenance.start();
    }
  }
  /** Wait at most `shutdownTimeout` for the stream to close and for the running jobs to end. */
  async stop(): Promise<void> {
    const { run } = this;

    if (!run) {
      return;
    }

    const { clock, emit, options } = this.ctx;
    const drain = this.processor.captureDrain();
    this.endRun();

    // A job that outlasts the timeout still runs, so it must keep its claim.
    const endMaintenance = async () => {
      await drain.ended;
      run.maintenance?.stop();
    };

    void endMaintenance();
    await waitAtMost(clock, options.shutdownTimeout, () =>
      // A callback above can restart the scheduler. That already replaced the stream.
      this.run ? [drain.ended] : [this.streams.close(), drain.ended],
    );
    const incompleteJobs = drain.incompleteJobs();

    if (incompleteJobs.length > 0) {
      emit("scheduler:error", {
        error: new ShutdownTimeoutError(
          `Shutdown timed out after ${options.shutdownTimeout}ms with ${incompleteJobs.length} incomplete jobs`,
          incompleteJobs,
        ),
      });
    }
  }
  /** Start no more jobs, and abort the signal of every running handler. */
  abort(): void {
    // A subclass can override `stop()` and fail before it stops the processing.
    this.endRun();
    this.processor.abortRunning();
  }
  notifyPendingJob(name?: string, nextRunAt?: Date): void {
    this.notifications.notifyPendingJob(name, nextRunAt);
  }
  /** After `abort()`: wait for every handler and for every command that was sent. */
  async dispose(): Promise<void> {
    const endMaintenance = async () => {
      await this.processor.captureDrain().ended;
      await this.maintenance.dispose();
    };

    await Promise.allSettled([
      this.streams.dispose(),
      this.notifications.dispose(),
      endMaintenance(),
    ]);
  }
  /** Claim no more jobs. The leases of the running jobs are still renewed. */
  private endRun(): void {
    const { run } = this;
    this.run = null;
    this.notifications.close();
    run?.maintenance?.beginDrain();
  }
}
