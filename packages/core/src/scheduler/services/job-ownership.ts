import type { Collection, Document, Filter, ObjectId } from "mongodb";

import { documentToJob, isRecurringJob, JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import {
  calculateBackoffDelay,
  getNextStoredCronDate,
  isDriverError,
  NonRetryableError,
} from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import type { MonqueClock } from "../types.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { WorkerRegistration } from "./worker-admission.js";

/** How long a claim from a 1.x scheduler without `leaseDuration` can stay in processing. */
const UNLEASED_CLAIM_TIMEOUT = 1_800_000;

const LEASE_EXPIRY = "$leaseExpiresAt";

const CLAIM_ORDER = { priority: -1, nextRunAt: 1, _id: 1 } as const;

export const PRIMARY_READ = {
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

/** Longer error messages could make a document too large, and then the job could never fail. */
const MAX_FAIL_REASON_LENGTH = 10_000;

/** The scheduler already has the payload, and it can be large. */
const STORED_RESULT = { returnDocument: "after", projection: { data: 0 } } as const;

/** Claims of more bytes than this run in parallel parts, because MongoDB rewrites whole documents. */
const CLAIM_PART_SIZE = 4 * 1024 * 1024;

/** Heartbeats and results need connections of the pool too. */
const PARALLEL_PARTS = 5;

/** A due job and the claim ID that it gets. */
interface Selection {
  readonly _id: ObjectId;
  readonly size: number;
  readonly claimId: string;
}

const splitBySize = (selected: readonly Selection[]): Selection[][] => {
  const parts: Selection[][] = [];
  let partSize = Infinity;

  for (const selection of selected) {
    partSize += selection.size;

    if (partSize > CLAIM_PART_SIZE) {
      parts.push([]);
      partSize = selection.size;
    }

    parts.at(-1)?.push(selection);
  }

  return parts;
};

/**
 * Repeat a write that failed. The driver does this only for writes of one document, and not if no
 * connection of the pool was free. A write needs the claim ID, so it cannot apply twice.
 */
const repeatOnce = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    // The driver already waited for a server.
    if (isDriverError(error, "MongoServerSelectionError")) {
      throw error;
    }

    return await write();
  }
};

const completion = (finishedAt: Date, fields: Partial<Job>) => ({
  $set: { ...fields, updatedAt: finishedAt },
  $unset: { ...CLAIM_CLEANUP_FIELDS, failReason: "" },
});

interface ClaimedJobs {
  readonly jobs: Job[];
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
 * Claims jobs for this scheduler instance and stores their results. It leaves events and wakeups to
 * its callers.
 */
export class JobOwnership {
  private readonly ctx: JobOwnershipDependencies;
  constructor(ctx: JobOwnershipDependencies) {
    this.ctx = ctx;
  }
  /**
   * Claim a due job for each claim ID, those with the highest priority first. The IDs lead back to
   * the jobs if the response gets lost. After an abort, a claim sends no further updates.
   */
  async claim(
    name: string,
    claimIds: readonly string[],
    signal: AbortSignal,
  ): Promise<ClaimedJobs> {
    const [claimId] = claimIds;

    return await this.ctx.observe(
      "claim.acquire",
      async () =>
        await (claimId !== undefined && claimIds.length === 1
          ? this.claimOne(name, claimId)
          : this.claimMany(name, claimIds, signal)),
    );
  }
  async releaseClaims(claimIds: readonly string[]): Promise<void> {
    const release = async () =>
      await this.ctx.collection.updateMany(this.claimFilter(claimIds), {
        $set: { status: JobStatus.PENDING, updatedAt: this.now() },
        $unset: CLAIM_CLEANUP_FIELDS,
      });

    await this.ctx.observe("claim.release", async () => {
      await repeatOnce(release);
    });
  }
  /** The claims that still own their jobs. */
  async findOwned(claimIds: readonly string[]): Promise<string[]> {
    const documents = await this.ctx.collection
      .find<{ claimId: string }>(this.claimFilter(claimIds), {
        ...PRIMARY_READ,
        projection: { _id: 0, claimId: 1 },
      })
      .toArray();

    return documents.map(({ claimId }) => claimId);
  }
  /**
   * Complete an owned job, or schedule the next run of a recurring one. After an error, call this
   * again with the same date and `repeated`, because the first write can have arrived.
   */
  async completeOwned(job: Job, finishedAt: Date, repeated = false): Promise<Job | null> {
    return await this.ctx.observe("result.complete", async () => {
      if (!isRecurringJob(job)) {
        return await this.storeResult(
          job,
          completion(finishedAt, { status: JobStatus.COMPLETED }),
          repeated,
        );
      }

      return await this.completeRecurring(job, finishedAt, repeated);
    });
  }
  /** `schedule()` can change the cron expression and the timezone while the job runs. */
  private async completeRecurring(
    job: Job,
    finishedAt: Date,
    repeated: boolean,
    { repeatInterval = "", timezone }: Pick<Job, "repeatInterval" | "timezone"> = job,
  ): Promise<Job | null> {
    const completed = await this.storeResult(
      job,
      completion(finishedAt, {
        status: JobStatus.PENDING,
        nextRunAt: getNextStoredCronDate(repeatInterval, finishedAt, timezone),
        failCount: 0,
      }),
      repeated,
      { repeatInterval, timezone: timezone ?? null },
    );

    if (completed) {
      return completed;
    }

    // A stored result keeps the expression too, so this also finds a result without a response.
    const document = await this.ctx.collection.findOne({ _id: job._id }, PRIMARY_READ);
    const current = document && documentToJob(document);

    if (!current || !isRecurringJob(current)) {
      return null;
    }

    const isChanged = current.repeatInterval !== repeatInterval || current.timezone !== timezone;
    // The expression can change back before this reads it.
    const isOwned = current.status === JobStatus.PROCESSING && current.claimId === job.claimId;

    return isChanged || isOwned
      ? await this.completeRecurring(job, finishedAt, repeated, current)
      : null;
  }
  /** Fail an owned job, either with a later retry or for good. */
  async failOwned(
    job: Job,
    error: Error,
    { maxAttempts, baseRetryInterval, maxBackoffDelay }: WorkerRegistration["retryOptions"],
  ): Promise<Job | null> {
    return await this.ctx.observe("result.fail", async () => {
      const now = this.now();
      const failCount = job.failCount + 1;

      const terminal = error instanceof NonRetryableError || failCount >= maxAttempts;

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

      return await this.storeResult(job, {
        $set: {
          ...next,
          failCount,
          // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- Applications also set other values as the message.
          failReason: String(error.message).slice(0, MAX_FAIL_REASON_LENGTH),
          updatedAt: now,
        },
        $unset: CLAIM_CLEANUP_FIELDS,
      });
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
    const { schedulerInstanceId } = this.ctx.options;

    const activeJob = await this.ctx.collection.findOne(
      {
        claimedBy: schedulerInstanceId,
        status: JobStatus.PROCESSING,
        $expr: {
          $gte: [
            "$lastHeartbeat",
            {
              $subtract: [
                { $cond: [{ $ifNull: [LEASE_EXPIRY, false] }, "$$NOW", this.now()] },
                { $multiply: ["$heartbeatInterval", 2] },
              ],
            },
          ],
        },
      },
      PRIMARY_READ,
    );

    return activeJob ? String(activeJob["name"]) : null;
  }
  /** Returns null if the job no longer has its claim. */
  private async storeResult(
    job: Job,
    update: { readonly $set: Document; readonly $unset: Document },
    repeated = false,
    condition: Filter<Document> = {},
  ): Promise<Job | null> {
    const { collection } = this.ctx;
    let canBeStored = repeated;

    const result = await repeatOnce(async () => {
      const isRepeat = canBeStored;
      canBeStored = true;

      const updated = await collection.findOneAndUpdate(
        { ...this.ownedJobFilter(job), ...condition },
        update,
        STORED_RESULT,
      );

      if (updated || !isRepeat) {
        return updated;
      }

      // The write before this one can have arrived although its response did not.
      return await collection.findOne(
        { ...update.$set, _id: job._id, claimId: { $exists: false } },
        { ...PRIMARY_READ, projection: STORED_RESULT.projection },
      );
    });

    return result ? { ...documentToJob(result), data: job.data } : null;
  }
  private async claimOne(name: string, claimId: string): Promise<ClaimedJobs> {
    const document = await this.ctx.collection.findOneAndUpdate(
      this.dueFilter(name),
      this.claimUpdate({ $literal: claimId }),
      { sort: CLAIM_ORDER, returnDocument: "after" },
    );

    return { jobs: document ? [documentToJob(document)] : [], foundLast: !document };
  }
  /**
   * MongoDB can only change many documents in no particular order, so this selects the jobs first.
   * Parallel claims of single jobs compete for the same document and are several times slower.
   */
  private async claimMany(
    name: string,
    claimIds: readonly string[],
    signal: AbortSignal,
  ): Promise<ClaimedJobs> {
    const filter = this.dueFilter(name);

    const found = await this.ctx.collection
      .find<{ _id: ObjectId; size: number }>(filter, {
        ...PRIMARY_READ,
        projection: { _id: 1, size: { $bsonSize: "$$ROOT" } },
        sort: CLAIM_ORDER,
        limit: claimIds.length,
      })
      .toArray();

    const selected = claimIds.flatMap((claimId, index) => {
      const job = found[index];

      return job ? [{ ...job, claimId }] : [];
    });

    const parts = splitBySize(selected);
    const jobs: Job[] = [];

    for (let index = 0; index < parts.length && !signal.aborted; index += PARALLEL_PARTS) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Waiting here is what limits the updates.
      const results = await Promise.allSettled(
        parts
          .slice(index, index + PARALLEL_PARTS)
          .map(async (part) => await this.claimSelected(filter, part)),
      );

      // The caller releases all claims after an error, so no part can still run then.
      for (const result of results) {
        if (result.status === "rejected") {
          throw result.reason;
        }

        jobs.push(...result.value);
      }
    }

    return { jobs, foundLast: found.length < claimIds.length };
  }
  /** Claim these jobs, without those that another scheduler took in the meantime. */
  private async claimSelected(
    filter: Filter<Document>,
    selected: readonly Selection[],
  ): Promise<Job[]> {
    const ids = selected.map(({ _id }) => _id);
    const claimIds = selected.map(({ claimId }) => claimId);
    const position = { $indexOfArray: [{ $literal: ids }, "$_id"] };

    const { modifiedCount } = await this.ctx.collection.updateMany(
      { ...filter, _id: { $in: ids } },
      this.claimUpdate({ $arrayElemAt: [{ $literal: claimIds }, position] }),
    );

    if (modifiedCount === 0) {
      return [];
    }

    const documents = await this.ctx.collection
      .find(this.claimFilter(claimIds), { ...PRIMARY_READ, sort: CLAIM_ORDER })
      .toArray();

    return documents.map((document) => documentToJob(document));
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
  private ownedJobFilter(job: Job): Filter<Document> {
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
