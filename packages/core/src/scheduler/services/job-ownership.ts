import type { Collection, Document, Filter } from "mongodb";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { calculateBackoffDelay, getNextCronDate, NonRetryableError } from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import type { MonqueClock } from "../types.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { WorkerRegistration } from "./worker-admission.js";

/** How long a claim from a 1.x scheduler without `leaseDuration` can stay in processing. */
const UNLEASED_CLAIM_TIMEOUT = 1_800_000;

const LEASE_EXPIRY = "$leaseExpiresAt";

const CLAIM_ORDER = { priority: -1, nextRunAt: 1, _id: 1 } as const;

const PRIMARY_READ = {
  readPreference: "primary",
  readConcern: { level: "local" },
} as const;

export const CLAIM_CLEANUP_FIELDS = {
  lockedAt: "",
  claimedBy: "",
  claimId: "",
  leaseExpiresAt: "",
  lastHeartbeat: "",
} as const;

interface ClaimedJobs {
  readonly jobs: PersistedJob[];
  /** Whether no other job was due. */
  readonly foundLast: boolean;
}

export interface JobOwnershipDependencies {
  readonly collection: Collection;
  readonly options: Pick<
    ResolvedMonqueOptions,
    "schedulerInstanceId" | "leaseDuration" | "heartbeatInterval"
  >;
  readonly clock: Pick<MonqueClock, "now">;
  readonly random: () => number;
  readonly observe: ObserveOperation;
}

/**
 * Claims jobs for this scheduler instance and stores their results. It repeats only a failed release,
 * and it leaves events and wakeups to its callers.
 */
export class JobOwnership {
  private readonly ctx: JobOwnershipDependencies;
  constructor(ctx: JobOwnershipDependencies) {
    this.ctx = ctx;
  }
  /**
   * Claim a due job for each claim ID, those with the highest priority first. The IDs lead back to
   * the jobs if the response gets lost.
   */
  async claim(name: string, claimIds: readonly string[]): Promise<ClaimedJobs> {
    const [claimId] = claimIds;

    return await this.ctx.observe(
      "claim.acquire",
      async () =>
        await (claimId !== undefined && claimIds.length === 1
          ? this.claimOne(name, claimId)
          : this.claimMany(name, claimIds)),
    );
  }
  /** Give back the jobs of these claims. */
  async releaseClaims(claimIds: readonly string[]): Promise<void> {
    const release = async () => {
      await this.ctx.collection.updateMany(this.claimFilter(claimIds), {
        $set: { status: JobStatus.PENDING, updatedAt: this.now() },
        $unset: CLAIM_CLEANUP_FIELDS,
      });
    };

    await this.ctx.observe("claim.release", async () => {
      try {
        await release();
      } catch {
        // After a failover, the driver repeats only writes of one document.
        await release();
      }
    });
  }
  /** The jobs that these claims still own, in the order in which they run. */
  async findClaimed(claimIds: readonly string[]): Promise<PersistedJob[]> {
    const documents = await this.ctx.collection
      .find(this.claimFilter(claimIds), { ...PRIMARY_READ, sort: CLAIM_ORDER })
      .toArray();

    return documents.map((document) => documentToPersistedJob(document));
  }
  /** Complete an owned job, or schedule the next run of a recurring one. */
  async completeOwned(job: PersistedJob): Promise<PersistedJob | null> {
    return await this.ctx.observe("result.complete", async () => {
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
    job: PersistedJob,
    error: Error,
    { maxRetries, baseRetryInterval, maxBackoffDelay }: WorkerRegistration["retryOptions"],
  ): Promise<PersistedJob | null> {
    return await this.ctx.observe("result.fail", async () => {
      const now = this.now();
      const failCount = job.failCount + 1;

      const terminal = error instanceof NonRetryableError || failCount >= maxRetries;

      const next = terminal
        ? { status: JobStatus.FAILED }
        : {
            status: JobStatus.PENDING,
            nextRunAt: new Date(
              now.getTime() +
                calculateBackoffDelay(
                  this.ctx.random,
                  failCount,
                  baseRetryInterval,
                  maxBackoffDelay,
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

    const { leaseDuration } = this.ctx.options;

    const result = await this.ctx.collection.updateMany(this.claimFilter(claimIds), [
      {
        // Renewals can overlap, and `$$NOW` is the start of the command, so an earlier one
        // that finishes last must not shorten the lease.
        $set: {
          lastHeartbeat: { $max: ["$lastHeartbeat", "$$NOW"] },
          updatedAt: { $max: ["$updatedAt", "$$NOW"] },
          leaseExpiresAt: { $max: [LEASE_EXPIRY, { $add: ["$$NOW", leaseDuration] }] },
        },
      },
    ]);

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
  private async claimOne(name: string, claimId: string): Promise<ClaimedJobs> {
    const document = await this.ctx.collection.findOneAndUpdate(
      this.dueFilter(name),
      this.claimUpdate({ $literal: claimId }),
      { sort: CLAIM_ORDER, returnDocument: "after" },
    );

    return { jobs: document ? [documentToPersistedJob(document)] : [], foundLast: !document };
  }
  /**
   * MongoDB can only change many documents in no particular order, so this selects the jobs first.
   * Parallel claims of single jobs compete for the same document and are several times slower.
   */
  private async claimMany(name: string, claimIds: readonly string[]): Promise<ClaimedJobs> {
    const { collection } = this.ctx;
    const filter = this.dueFilter(name);

    const selected = await collection
      .find<Pick<PersistedJob, "_id">>(filter, {
        ...PRIMARY_READ,
        projection: { _id: 1 },
        sort: CLAIM_ORDER,
        limit: claimIds.length,
      })
      .toArray();

    const foundLast = selected.length < claimIds.length;

    if (selected.length === 0) {
      return { jobs: [], foundLast };
    }

    const ids = selected.map(({ _id }) => _id);
    const position = { $indexOfArray: [{ $literal: ids }, "$_id"] };

    // Another scheduler can take some of them in the meantime.
    const { modifiedCount } = await collection.updateMany(
      { ...filter, _id: { $in: ids } },
      this.claimUpdate({ $arrayElemAt: [{ $literal: claimIds }, position] }),
    );

    return {
      jobs: modifiedCount > 0 ? await this.findClaimed(claimIds) : [],
      foundLast,
    };
  }
  private dueFilter(name: string): Filter<Document> {
    return { name, status: JobStatus.PENDING, nextRunAt: { $lte: this.now() } };
  }
  private claimUpdate(claimId: Document): Document[] {
    const { schedulerInstanceId, heartbeatInterval, leaseDuration } = this.ctx.options;

    return [
      {
        $set: {
          claimId,
          heartbeatInterval,
          status: JobStatus.PROCESSING,
          claimedBy: { $literal: schedulerInstanceId },
          lockedAt: "$$NOW",
          lastHeartbeat: "$$NOW",
          updatedAt: "$$NOW",
          leaseExpiresAt: { $add: ["$$NOW", leaseDuration] },
        },
      },
    ];
  }
  private claimFilter(claimIds: readonly string[]): Filter<Document> {
    return {
      claimId: { $in: claimIds },
      claimedBy: this.ctx.options.schedulerInstanceId,
      status: JobStatus.PROCESSING,
    };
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
