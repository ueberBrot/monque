import type { Collection, Document, Filter } from "mongodb";

import { documentToPersistedJob, isPersistedJob, JobStatus } from "@/jobs";
import type { Job, PersistedJob } from "@/jobs";
import { calculateBackoffDelay, getNextCronDate, NonRetryableError } from "@/shared";
import type { RetryOptions } from "@/workers";

import type { MonqueClock } from "../types.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { ResolvedMonqueOptions } from "./types.js";

/** How long a claim from a 1.x scheduler without `leaseDuration` can stay in processing. */
const UNLEASED_CLAIM_TIMEOUT = 1_800_000;

const LEASE_EXPIRY = "$leaseExpiresAt";

export const CLAIM_CLEANUP_FIELDS = {
  lockedAt: "",
  claimedBy: "",
  claimId: "",
  leaseExpiresAt: "",
  lastHeartbeat: "",
} as const;

export interface JobOwnershipDependencies {
  readonly collection: Collection;
  readonly options: Pick<
    ResolvedMonqueOptions,
    | "schedulerInstanceId"
    | "leaseDuration"
    | "heartbeatInterval"
    | "maxRetries"
    | "baseRetryInterval"
    | "maxBackoffDelay"
  >;
  readonly clock: Pick<MonqueClock, "now">;
  readonly random: () => number;
  readonly observe: ObserveOperation;
}

/**
 * Claims jobs for this scheduler instance and stores their results. It never repeats a write, and
 * it leaves events and wakeups to its callers.
 */
export class JobOwnership {
  private readonly ctx: JobOwnershipDependencies;
  constructor(ctx: JobOwnershipDependencies) {
    this.ctx = ctx;
  }
  /** Claim the due pending job with the highest priority. */
  async claimNext(name: string, claimId: string): Promise<PersistedJob | null> {
    return await this.ctx.observe("claim.acquire", async () => {
      const { schedulerInstanceId, heartbeatInterval, leaseDuration } = this.ctx.options;

      const result = await this.ctx.collection.findOneAndUpdate(
        { name, status: JobStatus.PENDING, nextRunAt: { $lte: this.now() } },
        [
          {
            $set: {
              heartbeatInterval,
              status: JobStatus.PROCESSING,
              claimedBy: { $literal: schedulerInstanceId },
              claimId: { $literal: claimId },
              lockedAt: "$$NOW",
              lastHeartbeat: "$$NOW",
              updatedAt: "$$NOW",
              leaseExpiresAt: { $add: ["$$NOW", leaseDuration] },
            },
          },
        ],
        { sort: { priority: -1, nextRunAt: 1, _id: 1 }, returnDocument: "after" },
      );

      return result ? documentToPersistedJob(result) : null;
    });
  }
  /** Give back a claimed job that cannot start. */
  async releaseOwnedClaim(job: PersistedJob): Promise<void> {
    await this.ctx.observe("claim.release", async () => {
      await this.ctx.collection.updateOne(this.ownedJobFilter(job), {
        $set: { status: JobStatus.PENDING, updatedAt: this.now() },
        $unset: CLAIM_CLEANUP_FIELDS,
      });
    });
  }
  /** Complete an owned job, or schedule the next run of a recurring one. */
  async completeOwned(job: Job): Promise<PersistedJob | null> {
    return await this.ctx.observe("result.complete", async () => {
      if (!isPersistedJob(job)) {
        return null;
      }

      const now = this.now();
      // A stored job can also hold null here.
      const repeatInterval = job.repeatInterval ?? "";

      const completion =
        repeatInterval === ""
          ? { status: JobStatus.COMPLETED }
          : {
              status: JobStatus.PENDING,
              nextRunAt: getNextCronDate(repeatInterval, now, job.timezone),
              failCount: 0,
            };

      const result = await this.ctx.collection.findOneAndUpdate(
        this.ownedJobFilter(job),
        {
          $set: { ...completion, updatedAt: now },
          $unset: { ...CLAIM_CLEANUP_FIELDS, failReason: "" },
        },
        { returnDocument: "after" },
      );

      return result ? documentToPersistedJob(result) : null;
    });
  }
  /** Fail an owned job, either with a later retry or for good. */
  async failOwned(
    job: Job,
    error: Error,
    options: RetryOptions = {},
  ): Promise<PersistedJob | null> {
    return await this.ctx.observe("result.fail", async () => {
      if (!isPersistedJob(job)) {
        return null;
      }

      const now = this.now();
      const defaults = this.ctx.options;
      const failCount = job.failCount + 1;

      const terminal =
        error instanceof NonRetryableError ||
        failCount >= (options.maxRetries ?? defaults.maxRetries);

      const next = terminal
        ? { status: JobStatus.FAILED }
        : {
            status: JobStatus.PENDING,
            nextRunAt: new Date(
              now.getTime() +
                calculateBackoffDelay(
                  this.ctx.random,
                  failCount,
                  options.baseRetryInterval ?? defaults.baseRetryInterval,
                  options.maxBackoffDelay ?? defaults.maxBackoffDelay,
                ),
            ),
          };

      const result = await this.ctx.collection.findOneAndUpdate(
        this.ownedJobFilter(job),
        {
          $set: { ...next, failCount, failReason: error.message, updatedAt: now },
          $unset: CLAIM_CLEANUP_FIELDS,
        },
        { returnDocument: "after" },
      );

      return result ? documentToPersistedJob(result) : null;
    });
  }
  /** Renew the leases of the claims that this scheduler instance still owns, and count them. */
  async renewClaims(claimIds: readonly string[]): Promise<number> {
    if (claimIds.length === 0) {
      return 0;
    }

    const { schedulerInstanceId, leaseDuration } = this.ctx.options;

    const result = await this.ctx.collection.updateMany(
      {
        claimedBy: schedulerInstanceId,
        claimId: { $in: claimIds },
        status: JobStatus.PROCESSING,
      },
      [
        {
          // Renewals can overlap, and `$$NOW` is the start of the command, so an earlier one
          // that finishes last must not shorten the lease.
          $set: {
            lastHeartbeat: { $max: ["$lastHeartbeat", "$$NOW"] },
            updatedAt: { $max: ["$updatedAt", "$$NOW"] },
            leaseExpiresAt: { $max: [LEASE_EXPIRY, { $add: ["$$NOW", leaseDuration] }] },
          },
        },
      ],
    );

    return result.matchedCount;
  }
  /**
   * Recover processing jobs whose claim has expired. A blocked event loop can delay this
   * instance's own renewals, so it does not recover the claims of its running handlers.
   */
  async recoverStaleJobs(activeClaimIds: readonly string[]): Promise<number> {
    return await this.ctx.observe("recovery", async () => {
      const now = this.now();
      const staleThreshold = new Date(now.getTime() - UNLEASED_CLAIM_TIMEOUT);

      const result = await this.ctx.collection.updateMany(
        {
          status: JobStatus.PROCESSING,
          claimId: { $nin: activeClaimIds },
          $or: [
            { leaseExpiresAt: { $exists: false }, lockedAt: { $lt: staleThreshold } },
            { leaseExpiresAt: { $exists: true }, $expr: { $lte: [LEASE_EXPIRY, "$$NOW"] } },
          ],
        },
        {
          $set: { status: JobStatus.PENDING, updatedAt: now },
          $unset: CLAIM_CLEANUP_FIELDS,
        },
      );

      return result.modifiedCount;
    });
  }
  /**
   * Find a job that another scheduler holds with the ID of this instance. 1.x schedulers without
   * leases write heartbeats with their own clock, all others with MongoDB's.
   */
  async findActiveInstanceJob(): Promise<string | null> {
    const { schedulerInstanceId, heartbeatInterval } = this.ctx.options;

    const activeJob = await this.ctx.collection.findOne({
      claimedBy: schedulerInstanceId,
      status: JobStatus.PROCESSING,
      $expr: {
        $gte: [
          "$lastHeartbeat",
          {
            $subtract: [
              { $cond: [{ $ifNull: [LEASE_EXPIRY, false] }, "$$NOW", this.now()] },
              { $multiply: [{ $ifNull: ["$heartbeatInterval", heartbeatInterval] }, 2] },
            ],
          },
        ],
      },
    });

    return activeJob ? String(activeJob["name"]) : null;
  }
  /**
   * MongoDB precondition for mutating a job owned by this scheduler.
   * Recovery removes the claim ID, so a match proves that nobody else took the job,
   * even when the lease has expired.
   */
  private ownedJobFilter(job: PersistedJob): Filter<Document> {
    return {
      _id: job._id,
      status: JobStatus.PROCESSING,
      claimedBy: this.ctx.options.schedulerInstanceId,
      claimId: job.claimId ?? null,
    };
  }
  private now(): Date {
    return new Date(this.ctx.clock.now());
  }
}
