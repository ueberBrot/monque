import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import type { Collection, Document, Filter } from "mongodb";

import { documentToPersistedJob, isPersistedJob, JobStatus } from "@/jobs";
import type { Job, PersistedJob } from "@/jobs";
import {
  calculateBackoffDelay,
  getNextCronDate,
  NonRetryableError,
  InvalidCronError,
} from "@/shared";
import type { RetryOptions } from "@/workers";

import { JobPersistenceError } from "./job-persistence-error.js";
import { makeOperationTelemetry } from "./operation-telemetry.js";
import type { ResolvedMonqueOptions } from "./types.js";

/** Native driver boundary. Never retries ownership writes or application side effects. */
const persist = <A>(operation: () => Promise<A>): Effect.Effect<A, JobPersistenceError> =>
  Effect.tryPromise({ try: operation, catch: (cause) => new JobPersistenceError({ cause }) });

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

/** Database transition policy only; no Worker, admission, event or timer ownership. @internal */
export class JobOwnership extends Context.Service<
  JobOwnership,
  {
    readonly claimNext: (
      name: string,
      claimId: string,
    ) => Effect.Effect<PersistedJob | null, JobPersistenceError>;
    readonly releaseOwnedClaim: (job: PersistedJob) => Effect.Effect<void, JobPersistenceError>;
    readonly completeOwned: (
      job: Job,
    ) => Effect.Effect<PersistedJob | null, JobPersistenceError | InvalidCronError>;
    readonly failOwned: (
      job: Job,
      error: Error,
      options?: RetryOptions,
    ) => Effect.Effect<PersistedJob | null, JobPersistenceError>;
    readonly renewClaims: (
      claimIds: readonly string[],
    ) => Effect.Effect<number, JobPersistenceError>;
    readonly recoverStaleJobs: (
      activeClaimIds: readonly string[],
    ) => Effect.Effect<number, JobPersistenceError>;
    readonly findActiveInstanceJob: Effect.Effect<string | null, JobPersistenceError>;
  }
>()("@monque/core/scheduler/JobOwnership") {}

type OwnershipOptions = Pick<
  ResolvedMonqueOptions,
  "leaseDuration" | "heartbeatInterval" | "maxRetries" | "baseRetryInterval" | "maxBackoffDelay"
>;

/** Borrows the collection; acquires no connection, session or background resources. */
export const makeNativeJobOwnership = (
  collection: Collection,
  instanceId: string,
  defaults: OwnershipOptions,
  telemetry = makeOperationTelemetry(),
): JobOwnership["Service"] => {
  /**
   * MongoDB precondition for mutating a job owned by this scheduler.
   * Recovery removes the claim ID, so a match proves that nobody else took the job,
   * even when the lease has expired.
   */
  const ownedJobFilter = (job: PersistedJob): Filter<Document> => ({
    _id: job._id,
    status: JobStatus.PROCESSING,
    claimedBy: instanceId,
    claimId: job.claimId ?? null,
  });

  const retryDate = Effect.fnUntraced(function* calculateRetryDate(
    failCount: number,
    options: RetryOptions,
  ): Effect.fn.Return<Date> {
    const random = yield* Random.Random;

    const delay = calculateBackoffDelay(
      () => random.nextDoubleUnsafe(),
      failCount,
      options.baseRetryInterval ?? defaults.baseRetryInterval,
      options.maxBackoffDelay ?? defaults.maxBackoffDelay,
    );

    const now = yield* DateTime.now;

    return DateTime.toDateUtc(DateTime.mapEpochMillis(now, (millis) => millis + delay));
  });

  return JobOwnership.of({
    /**
     * Atomically claim the highest-priority due pending Job for a Worker.
     */
    claimNext: Effect.fnUntraced(
      function* claimNextJob(
        name: string,
        claimId: string,
      ): Effect.fn.Return<PersistedJob | null, JobPersistenceError> {
        const now = yield* DateTime.nowAsDate;

        const result = yield* persist(
          async () =>
            await collection.findOneAndUpdate(
              {
                name,
                status: JobStatus.PENDING,
                nextRunAt: { $lte: now },
              },
              [
                {
                  $set: {
                    status: JobStatus.PROCESSING,
                    claimedBy: { $literal: instanceId },
                    claimId: { $literal: claimId },
                    lockedAt: "$$NOW",
                    lastHeartbeat: "$$NOW",
                    heartbeatInterval: defaults.heartbeatInterval,
                    updatedAt: "$$NOW",
                    leaseExpiresAt: { $add: ["$$NOW", defaults.leaseDuration] },
                  },
                },
              ],
              {
                sort: { priority: -1, nextRunAt: 1, _id: 1 },
                returnDocument: "after",
              },
            ),
        );

        return result ? documentToPersistedJob(result) : null;
      },
      (body) => telemetry.observe("claim.acquire", body),
    ),
    /**
     * Release a just-claimed job when processing cannot start.
     */
    releaseOwnedClaim: Effect.fnUntraced(
      function* releaseOwnedJob(job: PersistedJob): Effect.fn.Return<void, JobPersistenceError> {
        const now = yield* DateTime.nowAsDate;
        yield* persist(
          async () =>
            await collection.updateOne(ownedJobFilter(job), {
              $set: {
                status: JobStatus.PENDING,
                updatedAt: now,
              },
              $unset: CLAIM_CLEANUP_FIELDS,
            }),
        );
      },
      (body) => telemetry.observe("claim.release", body),
    ),
    /**
     * Complete an Owned Job or reschedule its recurring next run.
     */
    completeOwned: Effect.fnUntraced(
      function* completeOwnedJob(
        job: Job,
      ): Effect.fn.Return<PersistedJob | null, JobPersistenceError | InvalidCronError> {
        if (!isPersistedJob(job)) {
          return null;
        }

        const now = yield* DateTime.nowAsDate;
        const { repeatInterval } = job;

        const completion =
          repeatInterval !== undefined && repeatInterval
            ? {
                status: JobStatus.PENDING,
                nextRunAt: yield* Effect.try({
                  try: () => getNextCronDate(repeatInterval, now, job.timezone),
                  catch: (cause) =>
                    cause instanceof InvalidCronError ? cause : new JobPersistenceError({ cause }),
                }),
                failCount: 0,
              }
            : { status: JobStatus.COMPLETED };

        const result = yield* persist(
          async () =>
            await collection.findOneAndUpdate(
              ownedJobFilter(job),
              {
                $set: { ...completion, updatedAt: now },
                $unset: { ...CLAIM_CLEANUP_FIELDS, failReason: "" },
              },
              { returnDocument: "after" },
            ),
        );

        if (!result) {
          return null;
        }

        return documentToPersistedJob(result);
      },
      (body) => telemetry.observe("result.complete", body),
    ),
    /**
     * Fail an Owned Job, either scheduling a retry or marking it terminal.
     */
    failOwned: Effect.fnUntraced(
      function* failOwnedJob(
        job: Job,
        error: Error,
        options: RetryOptions = {},
      ): Effect.fn.Return<PersistedJob | null, JobPersistenceError> {
        if (!isPersistedJob(job)) {
          return null;
        }

        const now = yield* DateTime.now;
        const newFailCount = job.failCount + 1;

        const terminal =
          error instanceof NonRetryableError ||
          newFailCount >= (options.maxRetries ?? defaults.maxRetries);

        const retry = terminal
          ? { status: JobStatus.FAILED }
          : {
              status: JobStatus.PENDING,
              nextRunAt: yield* retryDate(newFailCount, options),
            };

        const result = yield* persist(
          async () =>
            await collection.findOneAndUpdate(
              ownedJobFilter(job),
              {
                $set: {
                  ...retry,
                  failCount: newFailCount,
                  failReason: error.message,
                  updatedAt: DateTime.toDateUtc(now),
                },
                $unset: CLAIM_CLEANUP_FIELDS,
              },
              { returnDocument: "after" },
            ),
        );

        if (!result) {
          return null;
        }

        return documentToPersistedJob(result);
      },
      (body) => telemetry.observe("result.fail", body),
    ),
    /**
     * Renew the leases of claims that this scheduler instance still owns, and count them.
     */
    renewClaims: Effect.fnUntraced(function* renewOwnedClaims(
      claimIds: readonly string[],
    ): Effect.fn.Return<number, JobPersistenceError> {
      if (claimIds.length === 0) {
        return 0;
      }

      const result = yield* persist(
        async () =>
          await collection.updateMany(
            {
              claimedBy: instanceId,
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
                  leaseExpiresAt: {
                    $max: [LEASE_EXPIRY, { $add: ["$$NOW", defaults.leaseDuration] }],
                  },
                },
              },
            ],
          ),
      );

      return result.matchedCount;
    }),
    /**
     * Recover processing jobs whose claim has expired. A blocked event loop can delay this
     * instance's own renewals, so the claims of its running handlers stay out.
     */
    recoverStaleJobs: Effect.fnUntraced(
      function* recoverStaleClaims(
        activeClaimIds: readonly string[],
      ): Effect.fn.Return<number, JobPersistenceError> {
        const now = yield* DateTime.now;

        const staleThreshold = DateTime.toDateUtc(
          DateTime.subtractDuration(now, UNLEASED_CLAIM_TIMEOUT),
        );

        const result = yield* persist(
          async () =>
            await collection.updateMany(
              {
                status: JobStatus.PROCESSING,
                claimId: { $nin: activeClaimIds },
                $or: [
                  { leaseExpiresAt: { $exists: false }, lockedAt: { $lt: staleThreshold } },
                  {
                    leaseExpiresAt: { $exists: true },
                    $expr: { $lte: [LEASE_EXPIRY, "$$NOW"] },
                  },
                ],
              },
              {
                $set: {
                  status: JobStatus.PENDING,
                  updatedAt: DateTime.toDateUtc(now),
                },
                $unset: CLAIM_CLEANUP_FIELDS,
              },
            ),
        );

        return result.modifiedCount;
      },
      (body) => telemetry.observe("recovery", body),
    ),
    /**
     * Guard startup against another active scheduler using this instance id. 1.x schedulers
     * without leases write heartbeats with their own clock, all others with MongoDB's.
     */
    findActiveInstanceJob: Effect.gen(function* checkInstanceCollision(): Effect.fn.Return<
      string | null,
      JobPersistenceError
    > {
      const now = yield* DateTime.nowAsDate;

      const activeJob = yield* persist(
        async () =>
          await collection.findOne({
            claimedBy: instanceId,
            status: JobStatus.PROCESSING,
            $expr: {
              $gte: [
                "$lastHeartbeat",
                {
                  $subtract: [
                    { $cond: [{ $ifNull: [LEASE_EXPIRY, false] }, "$$NOW", now] },
                    {
                      $multiply: [
                        { $ifNull: ["$heartbeatInterval", defaults.heartbeatInterval] },
                        2,
                      ],
                    },
                  ],
                },
              ],
            },
          }),
      );

      return activeJob ? String(activeJob["name"]) : null;
    }),
  });
};

export const makeNativeJobOwnershipLayer = (
  collection: Collection,
  instanceId: string,
  options: OwnershipOptions,
  telemetry = makeOperationTelemetry(),
): Layer.Layer<JobOwnership> =>
  Layer.succeed(JobOwnership, makeNativeJobOwnership(collection, instanceId, options, telemetry));
