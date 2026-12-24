import type { Collection } from "mongodb";

import { JobStatus } from "@/jobs";
import { toError } from "@/shared";

import type { MonqueClock } from "../types.js";
import type { JobOwnership } from "./job-ownership.js";
import { setRepeatingTimer } from "./timers.js";
import type { EmitEvent, ResolvedMonqueOptions } from "./types.js";

const DEFAULT_RETENTION_INTERVAL = 3_600_000;

/**
 * A heartbeat does not wait for the previous one, because a slow response must not leave newer
 * claims without a renewal. The limit keeps an unresponsive database from piling up writes. Ten
 * intervals are a full lease, or 5 minutes for longer leases.
 */
const MAX_CONCURRENT_HEARTBEATS = 10;

/** Statuses covered by the completed/failed retention index. */
export const CLEANUP_STATUSES = [JobStatus.COMPLETED, JobStatus.FAILED] as const;

/** When the scheduler stops, this run ends after its jobs, even if another run has started. */
export interface MaintenanceRun {
  /** Stops recovery and cleanup. Heartbeats continue, so draining jobs keep their leases. */
  readonly beginDrain: () => void;
  readonly stop: () => void;
}

interface MaintenanceDependencies {
  readonly options: Pick<ResolvedMonqueOptions, "heartbeatInterval" | "jobRetention">;
  readonly collection: Collection;
  readonly ownership: Pick<JobOwnership, "renewClaims" | "recoverStaleJobs">;
  readonly clock: MonqueClock;
  readonly activeClaimIds: () => readonly string[];
  readonly emit: EmitEvent;
  readonly notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
}

/** Renews claims, recovers expired ones and deletes old jobs while the scheduler runs. */
export class SchedulerMaintenance {
  private readonly ctx: MaintenanceDependencies;
  private readonly operations = new Set<Promise<void>>();
  private current: MaintenanceRun | undefined;
  /** Survives restarts, so that a restart does not postpone the next heartbeat. */
  private lastHeartbeatAt: number | undefined;
  private heartbeats = 0;
  private recovering = false;
  private cleaning = false;
  constructor(ctx: MaintenanceDependencies) {
    this.ctx = ctx;
  }
  start(): MaintenanceRun {
    this.current?.stop();

    const { clock, options } = this.ctx;
    let draining = false;
    let stopCleanup: (() => void) | undefined;

    const now = clock.monotonicNow();
    this.lastHeartbeatAt ??= now;

    const stopHeartbeats = setRepeatingTimer(
      clock,
      () => {
        this.dispatch(async () => {
          const renewed = await this.heartbeat();

          if (renewed && !draining) {
            await this.recover();
          }
        });
      },
      this.lastHeartbeatAt + options.heartbeatInterval - now,
      options.heartbeatInterval,
    );

    const beginDrain = () => {
      draining = true;
      stopCleanup?.();
    };

    const run: MaintenanceRun = {
      beginDrain,
      stop: () => {
        beginDrain();
        stopHeartbeats();
      },
    };

    this.current = run;

    if (options.jobRetention) {
      const cleanup = () => {
        this.dispatch(async () => {
          await this.cleanupJobs();
        });
      };

      const interval = options.jobRetention.interval ?? DEFAULT_RETENTION_INTERVAL;
      stopCleanup = setRepeatingTimer(clock, cleanup, interval, interval);
      cleanup();
    }

    return run;
  }
  /** Delete the jobs whose retention is over. Does nothing while an earlier cleanup still runs. */
  async cleanupJobs(): Promise<void> {
    const { clock, collection, options } = this.ctx;

    if (!options.jobRetention || this.cleaning) {
      return;
    }

    const now = clock.now();

    const deletions = [...CLEANUP_STATUSES, JobStatus.CANCELLED].map(async (status) => {
      const age = options.jobRetention?.[status];

      if (age !== null && age !== undefined) {
        await collection.deleteMany({ status, updatedAt: { $lt: new Date(now - age) } });
      }
    });

    this.cleaning = true;
    this.dispatch(async () => {
      await Promise.allSettled(deletions);
      this.cleaning = false;
    });
    await Promise.all(deletions);
  }
  /** Stop, and wait for the writes that already started. */
  async dispose(): Promise<void> {
    this.current?.stop();
    await Promise.allSettled(this.operations);
  }
  /** Returns false if too many heartbeats still wait for a response. */
  private async heartbeat(): Promise<boolean> {
    if (this.heartbeats === MAX_CONCURRENT_HEARTBEATS) {
      return false;
    }

    this.heartbeats += 1;

    try {
      this.lastHeartbeatAt = this.ctx.clock.monotonicNow();
      await this.ctx.ownership.renewClaims(this.ctx.activeClaimIds());

      return true;
    } finally {
      this.heartbeats -= 1;
    }
  }
  private async recover(): Promise<void> {
    if (this.recovering) {
      return;
    }

    this.recovering = true;

    try {
      const count = await this.ctx.ownership.recoverStaleJobs(this.ctx.activeClaimIds());

      if (count > 0) {
        this.ctx.emit("stale:recovered", { count });
        this.ctx.notifyPendingJob(undefined, new Date(this.ctx.clock.now()));
      }
    } finally {
      this.recovering = false;
    }
  }
  /** Run in the background, and report an error as an event. */
  private dispatch(operation: () => Promise<void>): void {
    const running = this.report(operation);
    this.operations.add(running);
    void running.finally(() => {
      this.operations.delete(running);
    });
  }
  private async report(operation: () => Promise<void>): Promise<void> {
    try {
      await operation();
    } catch (error) {
      this.ctx.emit("job:error", { error: toError(error) });
    }
  }
}
