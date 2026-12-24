import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { forEach as forEachEffect } from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { Collection } from "mongodb";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import { toError } from "@/shared";

import { attempt, observeBackgroundFailure } from "../effects.js";
import type { JobOwnership } from "./job-ownership.js";
import { JobPersistenceError } from "./job-persistence-error.js";
import type { ResolvedMonqueOptions } from "./types.js";

const DEFAULT_RETENTION_INTERVAL = 3_600_000;

/**
 * A heartbeat does not wait for the previous one, because a slow response must not leave newer
 * claims without a renewal. The limit keeps an unresponsive database from piling up writes. Ten
 * intervals are a full lease, or 5 minutes for longer leases.
 */
const MAX_CONCURRENT_HEARTBEATS = 10;

/** Statuses covered by the completed/failed retention index. */
export const CLEANUP_STATUSES = [JobStatus.COMPLETED, JobStatus.FAILED] as const;

/** A stop call keeps this handle across its execution drain, including restarts. */
export interface MaintenanceRun {
  /** Stops recovery and cleanup. Heartbeats continue, so draining jobs keep their leases. */
  readonly beginDrain: Effect.Effect<void>;
  readonly stop: Effect.Effect<void>;
}

export interface SchedulerMaintenance {
  readonly start: Effect.Effect<MaintenanceRun>;
  readonly cleanupJobs: Effect.Effect<void, JobPersistenceError>;
}

interface MaintenanceDependencies {
  readonly options: Pick<ResolvedMonqueOptions, "heartbeatInterval" | "jobRetention">;
  readonly collection: Collection;
  readonly ownership: JobOwnership["Service"];
  /** The execution owner supplies a fresh snapshot; maintenance owns no Claim registry. */
  readonly activeClaimIds: () => readonly string[];
  readonly emit: <K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]) => boolean;
  readonly notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
}

/**
 * Composed once in the instance Layer. Run scopes own schedules; the instance
 * scope owns already-started writes, which finish even after a run stops. Closing
 * a run never waits for a database write or a Promise Worker. Native Db, client
 * and sessions are borrowed and are never finalized here.
 */
export const makeSchedulerMaintenance = Effect.fnUntraced(function* makeSchedulerMaintenance(
  dependencies: MaintenanceDependencies,
): Effect.fn.Return<SchedulerMaintenance, never, Scope.Scope> {
  const { options, ownership, collection, activeClaimIds, emit, notifyPendingJob } = dependencies;
  const instanceScope = yield* Scope.Scope;
  const heartbeatPermits = yield* Semaphore.make(MAX_CONCURRENT_HEARTBEATS);
  const recoveryPermit = yield* Semaphore.make(1);
  const cleanupPermit = yield* Semaphore.make(1);
  let current: MaintenanceRun | undefined;
  /** Survives restarts, so that a restart does not postpone the next heartbeat. */
  let lastHeartbeatAt: bigint | undefined;

  const untilNextHeartbeat = Clock.monotonicTimeNanos.pipe(
    Effect.map((now) => {
      lastHeartbeatAt ??= now;
      const elapsed = Number(now - lastHeartbeatAt) / 1_000_000;

      return Math.max(0, options.heartbeatInterval - elapsed);
    }),
  );

  const reportFailure = <A, E>(operation: Effect.Effect<A, E>) =>
    operation.pipe(
      Effect.mapError((failure) =>
        failure instanceof JobPersistenceError ? failure.cause : failure,
      ),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          emit("job:error", { error: toError(Cause.squash(cause)) });
        }),
      ),
    );

  const forkOperation = <A, E>(operation: Effect.Effect<A, E>) =>
    Effect.forkIn(operation, instanceScope, { startImmediately: true, uninterruptible: true });

  const dispatch = <A, E>(operation: Effect.Effect<A, E>) =>
    forkOperation(operation).pipe(
      Effect.tap((fiber) => Effect.sync(() => observeBackgroundFailure(fiber))),
    );

  const cleanupJobs = Effect.gen(function* cleanExpiredJobs() {
    if (!options.jobRetention) {
      return;
    }

    const now = yield* Clock.currentTimeMillis;

    const deletions = [...CLEANUP_STATUSES, JobStatus.CANCELLED].flatMap((status) => {
      const age = options.jobRetention?.[status];

      return age === null || age === undefined
        ? []
        : [
            Effect.tryPromise({
              try: async () =>
                await collection.deleteMany({ status, updatedAt: { $lt: new Date(now - age) } }),
              catch: (cause) => new JobPersistenceError({ cause }),
            }),
          ];
    });

    if (deletions.length > 0 && (yield* cleanupPermit.takeIfAvailable(1))) {
      const fibers = yield* forEachEffect(deletions, forkOperation);

      // Report the first failure promptly, but retain the permit until every
      // native deletion settles. Later ticks (also after restart) are skipped.
      yield* forkOperation(Fiber.awaitAll(fibers).pipe(Effect.andThen(cleanupPermit.release(1))));
      yield* Fiber.joinAll(fibers);
    }
  }).pipe(Effect.asVoid, Effect.uninterruptible);

  const notifyRecovery = (count: number, now: Date) =>
    attempt(() => {
      emit("stale:recovered", { count });
      notifyPendingJob(undefined, now);
    });

  const start = Effect.gen(function* startMaintenanceRun() {
    if (current) {
      yield* current.stop;
    }

    const heartbeatScope = yield* Scope.fork(instanceScope);
    const cleanupScope = yield* Scope.fork(instanceScope);
    let recovering = true;

    const stop = Effect.gen(function* stopMaintenanceRun() {
      recovering = false;
      yield* Scope.close(cleanupScope, Exit.void);
      yield* Scope.close(heartbeatScope, Exit.void);
    });

    const run: MaintenanceRun = {
      beginDrain: Effect.gen(function* beginMaintenanceDrain() {
        recovering = false;
        yield* Scope.close(cleanupScope, Exit.void);
      }),
      stop,
    };

    // Publish before immediate cleanup can synchronously reenter the adapter.
    current = run;

    const recovery = Effect.gen(function* recoverExpiredClaims() {
      const count = yield* ownership.recoverStaleJobs(activeClaimIds());

      if (count > 0) {
        const now = yield* Clock.currentTimeMillis;
        yield* notifyRecovery(count, new Date(now));
      }
    }).pipe(recoveryPermit.withPermitsIfAvailable(1), reportFailure);

    const heartbeat = Effect.gen(function* refreshOwnedHeartbeats() {
      lastHeartbeatAt = yield* Clock.monotonicTimeNanos;
      yield* ownership.renewClaims(activeClaimIds());

      if (recovering) {
        // A slow recovery must not hold up the next renewal.
        yield* dispatch(recovery);
      }
    }).pipe(heartbeatPermits.withPermitsIfAvailable(1), reportFailure);

    yield* Effect.forkIn(
      untilNextHeartbeat.pipe(
        Effect.flatMap(Effect.sleep),
        Effect.andThen(
          // `Schedule.fixed` runs twice when a timer fires a fraction of a millisecond early.
          dispatch(heartbeat).pipe(Effect.repeat(Schedule.spaced(options.heartbeatInterval))),
        ),
      ),
      heartbeatScope,
      { startImmediately: true, uninterruptible: false },
    );

    if (options.jobRetention) {
      yield* Effect.forkIn(
        dispatch(reportFailure(cleanupJobs)).pipe(
          Effect.repeat(
            Schedule.spaced(options.jobRetention.interval ?? DEFAULT_RETENTION_INTERVAL),
          ),
        ),
        cleanupScope,
        { startImmediately: true, uninterruptible: false },
      );
    }

    return run;
  }).pipe(Effect.uninterruptible);

  return { start, cleanupJobs };
});
