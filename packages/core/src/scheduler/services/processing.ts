import type { Collection } from "mongodb";

import { ConnectionError, ShutdownTimeoutError } from "@/shared";

import type { MonqueClock } from "../types.js";
import { ChangeStreamHandler } from "./change-stream-handler.js";
import type { JobOwnership } from "./job-ownership.js";
import { JobProcessor } from "./job-processor.js";
import { SchedulerMaintenance } from "./lifecycle-manager.js";
import type { MaintenanceRun } from "./lifecycle-manager.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import { PendingNotificationRouter } from "./pending-notification-router.js";
import { waitAtMost } from "./timers.js";
import type { EmitEvent, ResolvedMonqueOptions } from "./types.js";
import type { WorkerAdmission } from "./worker-admission.js";

interface ProcessingDependencies {
  readonly collection: Collection;
  readonly clock: MonqueClock;
  readonly options: ResolvedMonqueOptions;
  readonly admission: WorkerAdmission;
  readonly ownership: JobOwnership;
  readonly observe: ObserveOperation;
  readonly emit: EmitEvent;
  readonly clearStatsCache: () => void;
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

    const notifyPendingJob = (name: string | undefined, nextRunAt: Date) => {
      this.notifyPendingJob(name, nextRunAt);
    };

    this.processor = new JobProcessor({
      ...ctx,
      isRunning,
      notifyPendingJob,
      notifyJobFinished: (name) => {
        this.notifyRunnableJob(name);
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
      throw new ConnectionError(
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

    const { clearStatsCache, clock, emit, options } = this.ctx;
    this.run = null;
    const drain = this.processor.captureDrain();
    this.notifications.close();
    clearStatsCache();
    run.maintenance?.beginDrain();
    await waitAtMost(clock, options.shutdownTimeout, () =>
      // A callback above can restart the scheduler. That already replaced the stream.
      this.run ? [drain.ended] : [this.streams.close(), drain.ended],
    );
    run.maintenance?.stop();
    const incompleteJobs = drain.incompleteJobs();

    if (incompleteJobs.length > 0) {
      emit("job:error", {
        error: new ShutdownTimeoutError(
          `Shutdown timed out after ${options.shutdownTimeout}ms with ${incompleteJobs.length} incomplete jobs`,
          incompleteJobs,
        ),
      });
    }
  }
  /** Abort the signal of every running handler. */
  abortRunning(): void {
    this.processor.abortRunning();
  }
  notifyRunnableJob(name?: string): void {
    this.notifications.notifyRunnableJob(name);
  }
  notifyPendingJob(name: string | undefined, nextRunAt: Date): void {
    this.notifications.notifyPendingJob(name, nextRunAt);
  }
  /** After `stop()`: wait for every handler and for every command that was sent. */
  async dispose(): Promise<void> {
    await Promise.allSettled([
      this.streams.dispose(),
      this.notifications.dispose(),
      this.maintenance.dispose(),
      this.processor.captureDrain().ended,
    ]);
  }
}
