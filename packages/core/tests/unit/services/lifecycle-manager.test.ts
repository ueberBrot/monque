import { it as effectIt } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { map as mapEffect } from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { TestClock } from "effect/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { makeNativeJobOwnership } from "@/scheduler/services/job-ownership.js";
import { makeSchedulerMaintenance } from "@/scheduler/services/lifecycle-manager.js";
import type {
  MaintenanceRun,
  SchedulerMaintenance,
} from "@/scheduler/services/lifecycle-manager.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { clockWithWallTime } from "@tests/setup/clock.js";
import { anyMatcher, anythingMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";
import { renewals } from "@tests/setup/renewals.js";

const readMonotonicNanos = (): bigint => BigInt(Math.round(performance.now() * 1_000_000));
const readSlowMonotonicNanos = (): bigint => (readMonotonicNanos() * 999n) / 1000n;

const writeResult = {
  acknowledged: true,
  matchedCount: 1,
  modifiedCount: 0,
  upsertedCount: 0,
  upsertedId: null,
};

const maintenanceFixture = (ctx: ReturnType<typeof createMockContext>) =>
  makeSchedulerMaintenance({
    options: ctx.options,
    collection: ctx.collection,
    ownership: makeNativeJobOwnership(ctx.collection, ctx.instanceId, ctx.options),
    activeClaimIds: () => {
      const claimIds: string[] = [];

      for (const worker of ctx.workers.values()) {
        for (const job of worker.activeJobs.values()) {
          if (job.claimId !== undefined && job.claimId !== "") {
            claimIds.push(job.claimId);
          }
        }
      }

      return claimIds;
    },
    emit: ctx.emit,
    notifyPendingJob: ctx.notifyPendingJob,
  });

effectIt.effect("only looks for expired claims when no claims are active", () =>
  Effect.gen(function* noActiveClaims() {
    const ctx = createMockContext();
    ctx.mockCollection.updateMany.mockResolvedValue(writeResult);
    const manager = yield* maintenanceFixture(ctx);
    yield* manager.start;
    yield* TestClock.adjust(ctx.options.heartbeatInterval * 3);
    expect(ctx.mockCollection.updateMany.mock.calls.map(([filter]) => filter)).toStrictEqual(
      Array.from({ length: 3 }, () => objectContainingMatcher({ $or: anyMatcher(Array) })),
    );
  }),
);

describe("scheduler maintenance", () => {
  let ctx: ReturnType<typeof createMockContext>;
  let manager: SchedulerMaintenance;
  let run: MaintenanceRun;
  let scope: Scope.Closeable;

  beforeEach(() => {
    ctx = createMockContext();
    scope = Scope.makeUnsafe();
    manager = Effect.runSync(maintenanceFixture(ctx).pipe(Scope.provide(scope)));
    const job = JobFactoryHelpers.processing({ claimId: "owned-claim" });
    ctx.admission.register(job.name, () => {});
    ctx.admission.beginExecution(job.name, job);
    vi.mocked(ctx.mockCollection.updateMany).mockResolvedValue(writeResult);
  });
  afterEach(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  describe("start", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(Effect.runSync(Clock.Clock), "monotonicTimeNanosUnsafe").mockImplementation(
        readMonotonicNanos,
      );
    });

    it("replaces retained heartbeat and cleanup timers without duplicate writes", async () => {
      ctx.options.jobRetention = { completed: 60_000, interval: ctx.options.heartbeatInterval };

      const cleanup = vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });

      run = Effect.runSync(manager.start);
      Effect.runSync(run.beginDrain);
      run = Effect.runSync(manager.start);
      run = Effect.runSync(manager.start);
      cleanup.mockClear();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect({
        heartbeats: renewals(ctx.mockCollection.updateMany).length,
        cleanupMockCallsLength: cleanup.mock.calls.length,
        getTimerCount: vi.getTimerCount(),
      }).toStrictEqual({
        heartbeats: 1,
        cleanupMockCallsLength: 1,
        getTimerCount: 2,
      });
      Effect.runSync(run.stop);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect({
        heartbeats: renewals(ctx.mockCollection.updateMany).length,
        cleanupMockCallsLength: cleanup.mock.calls.length,
        getTimerCount: vi.getTimerCount(),
      }).toStrictEqual({
        heartbeats: 1,
        cleanupMockCallsLength: 1,
        getTimerCount: 0,
      });
    });

    it("renews owned leases before recovering stale jobs, and keeps renewing during a slow recovery", async () => {
      const heartbeat = Promise.withResolvers<typeof writeResult>();
      const recovery = Promise.withResolvers<typeof writeResult>();
      vi.mocked(ctx.mockCollection.updateMany)
        .mockReturnValueOnce(heartbeat.promise)
        .mockReturnValueOnce(recovery.promise);
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      heartbeat.resolve(writeResult);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 5);
      expect({
        renewals: renewals(ctx.mockCollection.updateMany).length,
        callCount: ctx.mockCollection.updateMany.mock.calls.length,
        operations: ctx.mockCollection.updateMany.mock.calls.slice(0, 2),
      }).toStrictEqual({
        renewals: 6,
        callCount: 7,
        operations: [
          [
            objectContainingMatcher({ claimId: { $in: ["owned-claim"] } }),
            [
              {
                $set: objectContainingMatcher({
                  leaseExpiresAt: { $max: ["$leaseExpiresAt", { $add: ["$$NOW", 10_000] }] },
                }),
              },
            ],
          ],
          [
            objectContainingMatcher({ $or: anyMatcher(Array) }),
            objectContainingMatcher({
              $set: objectContainingMatcher({ status: JobStatus.PENDING }),
            }),
          ],
        ],
      });
      recovery.resolve({ ...writeResult, modifiedCount: 2 });
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(9);
      expect(ctx.emitHistory).toContainEqual({ event: "stale:recovered", payload: { count: 2 } });
      expect(ctx.notifyPendingJob).toHaveBeenCalledWith(undefined, anyMatcher(Date));
    });

    it("sends one heartbeat per interval when timers fire early", async () => {
      vi.spyOn(Effect.runSync(Clock.Clock), "monotonicTimeNanosUnsafe").mockImplementation(
        readSlowMonotonicNanos,
      );
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 5);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(5);
    });

    it("keeps its heartbeat rhythm across quick restarts", async () => {
      for (let restart = 0; restart < 4; restart += 1) {
        run = Effect.runSync(manager.start);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each restart follows the previous wait.
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 0.75);
        Effect.runSync(run.stop);
      }

      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(3);
    });

    it("keeps sending heartbeats while earlier ones wait for a response, up to a limit", async () => {
      const heartbeat = Promise.withResolvers<typeof writeResult>();
      vi.mocked(ctx.mockCollection.updateMany).mockReturnValue(heartbeat.promise);
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 3);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 20);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(10);
      heartbeat.resolve(writeResult);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(11);
    });

    it("keeps renewing leases after stopping during a heartbeat without recovering stale jobs", async () => {
      const heartbeat = Promise.withResolvers<typeof writeResult>();
      vi.mocked(ctx.mockCollection.updateMany).mockReturnValueOnce(heartbeat.promise);
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      Effect.runSync(run.beginDrain);
      vi.mocked(ctx.isRunning).mockReturnValue(false);
      heartbeat.resolve(writeResult);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(2);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledWith(
        objectContainingMatcher({ claimId: { $in: ["owned-claim"] } }),
        anyMatcher(Array),
      );
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalledWith(
        objectContainingMatcher({ $or: anyMatcher(Array) }),
        anythingMatcher(),
      );
    });

    it("emits recovery errors and allows the next maintenance interval to run", async () => {
      const recoveryError = new Error("Recovery failed");
      vi.mocked(ctx.mockCollection.updateMany)
        .mockResolvedValueOnce(writeResult)
        .mockRejectedValueOnce(recoveryError);
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.emitHistory).toContainEqual({
        event: "job:error",
        payload: { error: recoveryError },
      });
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(4);
    });

    it("should set up cleanup interval when jobRetention is configured", () => {
      ctx.options.jobRetention = { completed: 60_000, failed: 120_000 };
      vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });
      run = Effect.runSync(manager.start);
      // cleanupJobs should run immediately on start
      expect(vi.mocked(ctx.mockCollection.deleteMany).mock.calls.length).toBeGreaterThan(0);
    });

    it("should run cleanup on interval when jobRetention is configured", async () => {
      const retentionInterval = 5000;
      ctx.options.jobRetention = {
        completed: 60_000,
        failed: 120_000,
        interval: retentionInterval,
      };
      vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });
      run = Effect.runSync(manager.start);
      // Clear the immediate call
      vi.mocked(ctx.mockCollection.deleteMany).mockClear();
      // Advance by the retention interval
      await vi.advanceTimersByTimeAsync(retentionInterval);
      expect(vi.mocked(ctx.mockCollection.deleteMany).mock.calls.length).toBeGreaterThan(0);
    });

    it("should skip cleanup when no jobRetention is configured", async () => {
      // Default ctx has no jobRetention — spy must be in place before
      // startTimers so any immediate cleanup call would be observed.
      vi.spyOn(ctx.mockCollection, "deleteMany");
      run = Effect.runSync(manager.start);
      await vi.advanceTimersByTimeAsync(10_000);
      // With no jobRetention, cleanupJobs is never called
      expect(ctx.mockCollection.deleteMany).not.toHaveBeenCalled();
    });

    it("emits job:error and retries on the next interval when heartbeat updates reject", async () => {
      const heartbeatError = new Error("Heartbeat failed");
      vi.mocked(ctx.mockCollection.updateMany).mockRejectedValueOnce(heartbeatError);
      run = Effect.runSync(manager.start);
      // Advance past one heartbeat interval
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({
          event: "job:error",
          payload: objectContainingMatcher({ error: heartbeatError }),
        }),
      );
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(2);
    });

    it("should emit job:error when initial cleanupJobs rejects", async () => {
      ctx.options.jobRetention = { completed: 60_000, failed: 120_000 };
      const cleanupError = new Error("Cleanup failed");
      vi.spyOn(ctx.mockCollection, "deleteMany").mockRejectedValue(cleanupError);
      run = Effect.runSync(manager.start);
      // Wait for the initial cleanupJobs rejection to be handled
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({
          event: "job:error",
          payload: objectContainingMatcher({ error: cleanupError }),
        }),
      );
    });

    it("should emit job:error when interval cleanupJobs rejects", async () => {
      const retentionInterval = 5000;
      ctx.options.jobRetention = {
        completed: 60_000,
        failed: 120_000,
        interval: retentionInterval,
      };
      const cleanupError = new Error("Cleanup failed");
      vi.spyOn(ctx.mockCollection, "deleteMany")
        .mockResolvedValueOnce({ acknowledged: true, deletedCount: 0 })
        .mockRejectedValueOnce(cleanupError);
      run = Effect.runSync(manager.start);
      // Advance by the retention interval to trigger the failing cleanup
      await vi.advanceTimersByTimeAsync(retentionInterval);
      expect(ctx.emitHistory).toContainEqual(
        objectContainingMatcher({
          event: "job:error",
          payload: objectContainingMatcher({ error: cleanupError }),
        }),
      );
    });
  });
  describe("stop", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(Effect.runSync(Clock.Clock), "monotonicTimeNanosUnsafe").mockImplementation(
        readMonotonicNanos,
      );
    });

    it("should clear all intervals so callbacks stop firing", async () => {
      run = Effect.runSync(manager.start);
      // Clear initial call counts
      vi.mocked(ctx.mockCollection.updateMany).mockClear();
      Effect.runSync(run.stop);
      // Advance time — no callbacks should fire
      await vi.advanceTimersByTimeAsync(ctx.options.pollInterval * 5);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 5);
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalled();
    });

    it("should be safe to call multiple times", () => {
      run = Effect.runSync(manager.start);
      expect(() => {
        Effect.runSync(run.stop);
        Effect.runSync(run.stop);
      }).not.toThrow();
    });
  });
  effectIt.effect(
    "keeps a later drain renewing after an earlier run stops with a slow heartbeat",
    () =>
      Effect.gen(function* drainAcrossRestart() {
        ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
        const heartbeat = Promise.withResolvers<typeof writeResult>();
        vi.mocked(ctx.mockCollection.updateMany).mockReturnValueOnce(heartbeat.promise);
        vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
          acknowledged: true,
          deletedCount: 0,
        });
        const earlier = yield* manager.start;

        try {
          yield* TestClock.adjust(1000);
          yield* earlier.beginDrain;
          yield* TestClock.adjust(2000);
          expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(3);
          const later = yield* manager.start;
          yield* later.beginDrain;
          heartbeat.resolve(writeResult);
          yield* TestClock.adjust(1000);
          expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(4);
          yield* earlier.stop;
          yield* earlier.beginDrain;
          yield* TestClock.adjust(1000);
          expect({
            heartbeats: ctx.mockCollection.updateMany.mock.calls.length,
            cleanups: ctx.mockCollection.deleteMany.mock.calls.length,
          }).toStrictEqual({ heartbeats: 5, cleanups: 3 });
          expect(ctx.mockCollection.updateMany).not.toHaveBeenCalledWith(
            objectContainingMatcher({ $or: anyMatcher(Array) }),
            anythingMatcher(),
          );
          yield* later.stop;
          yield* TestClock.adjust(5000);
          expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(5);
        } finally {
          heartbeat.resolve(writeResult);
        }
      }),
  );

  effectIt.effect("skips retention ticks until the previous cleanup settles across restart", () =>
    Effect.gen(function* effectWorkflow1() {
      ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
      const result = { acknowledged: true, deletedCount: 0 };
      const pending = Promise.withResolvers<typeof result>();

      const deletion = vi
        .mocked(ctx.mockCollection.deleteMany)
        .mockResolvedValue(result)
        .mockReturnValueOnce(pending.promise);

      try {
        run = yield* manager.start;
        yield* TestClock.adjust(5000);
        expect(deletion).toHaveBeenCalledOnce();
        yield* run.stop;
        run = yield* manager.start;
        yield* TestClock.adjust(2000);
        expect(deletion).toHaveBeenCalledOnce();
        pending.resolve(result);
        yield* TestClock.adjust(1000);
        expect(deletion).toHaveBeenCalledTimes(2);
        yield* run.stop;
        yield* TestClock.adjust(5000);
        expect(deletion).toHaveBeenCalledTimes(2);
      } finally {
        pending.resolve(result);
        yield* run.stop;
      }
    }),
  );
  effectIt.effect.each([false, true])(
    "keeps retention single-flight after an early failure until its sibling settles, sibling rejects: %s",
    (siblingRejects) =>
      Effect.gen(function* effectWorkflow2() {
        ctx.options.jobRetention = { completed: 60_000, failed: 120_000, interval: 1000 };
        const result = { acknowledged: true, deletedCount: 0 };
        const pending = Promise.withResolvers<typeof result>();
        const error = new Error("Completed retention failed");

        const deletion = vi
          .mocked(ctx.mockCollection.deleteMany)
          .mockResolvedValue(result)
          .mockRejectedValueOnce(error)
          .mockReturnValueOnce(pending.promise);

        try {
          run = yield* manager.start;
          yield* TestClock.adjust(0);
          expect(ctx.emitHistory).toStrictEqual([{ event: "job:error", payload: { error } }]);
          yield* TestClock.adjust(5000);
          expect(deletion).toHaveBeenCalledTimes(2);
          yield* run.stop;
          run = yield* manager.start;
          yield* TestClock.adjust(1000);
          expect(deletion).toHaveBeenCalledTimes(2);

          if (siblingRejects) {
            pending.reject(new Error("Failed retention failed"));
          } else {
            pending.resolve(result);
          }

          yield* TestClock.adjust(1000);
          expect({
            deletionMockCallsLength: deletion.mock.calls.length,
            emitHistoryLength: ctx.emitHistory.length,
          }).toStrictEqual({
            deletionMockCallsLength: 4,
            emitHistoryLength: 1,
          });
        } finally {
          pending.resolve(result);
          yield* run.stop;
        }
      }),
  );
  effectIt.effect.each([-1500, 1500])(
    "keeps heartbeat and retention cadence when wall time shifts by %i ms",
    (shift) =>
      Effect.gen(function* effectWorkflow3() {
        const testClock = yield* TestClock.testClockWith(Effect.succeed);
        const clock = yield* Clock.Clock;
        let offset = 60_000;
        yield* Effect.gen(function* effectWorkflow4() {
          ctx.options.jobRetention = { completed: 10_000, interval: 1000 };

          const deletion = vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
            acknowledged: true,
            deletedCount: 0,
          });

          try {
            run = yield* manager.start;
            yield* testClock.adjust(1000);
            expect({
              heartbeats: renewals(ctx.mockCollection.updateMany).length,
              deletionMockCallsLength: deletion.mock.calls.length,
            }).toStrictEqual({
              heartbeats: 1,
              deletionMockCallsLength: 2,
            });
            offset += shift;

            for (let tick = 2; tick <= 4; tick += 1) {
              yield* testClock.adjust(999);
              expect({
                heartbeats: renewals(ctx.mockCollection.updateMany).length,
                deletionMockCallsLength: deletion.mock.calls.length,
              }).toStrictEqual({
                heartbeats: tick - 1,
                deletionMockCallsLength: tick,
              });
              yield* testClock.adjust(1);
              expect({
                heartbeats: renewals(ctx.mockCollection.updateMany).length,
                deletionMockCallsLength: deletion.mock.calls.length,
              }).toStrictEqual({
                heartbeats: tick,
                deletionMockCallsLength: tick + 1,
              });
            }

            expect(deletion).toHaveBeenLastCalledWith({
              status: JobStatus.COMPLETED,
              updatedAt: { $lt: new Date(54_000 + shift) },
            });
          } finally {
            yield* run.stop;
          }
        }).pipe(
          Effect.provideService(
            Clock.Clock,
            clockWithWallTime(
              clock,
              mapEffect(clock.currentTimeMillis, (now) => now + offset),
              () => clock.currentTimeMillisUnsafe() + offset,
            ),
          ),
        );
      }),
  );
  describe("cleanupJobs", () => {
    effectIt.effect.each([
      { status: JobStatus.COMPLETED, age: 60_000, cutoff: "2025-06-01T11:59:00.000Z" },
      { status: JobStatus.FAILED, age: 120_000, cutoff: "2025-06-01T11:58:00.000Z" },
      { status: JobStatus.CANCELLED, age: 180_000, cutoff: "2025-06-01T11:57:00.000Z" },
    ])("deletes $status jobs before the configured retention cutoff", ({ status, age, cutoff }) =>
      Effect.gen(function* effectWorkflow5() {
        ctx.options.jobRetention = { [status]: age };
        vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
          acknowledged: true,
          deletedCount: 3,
        });
        yield* TestClock.setTime(new Date("2025-06-01T12:00:00.000Z").getTime());
        yield* manager.cleanupJobs;
        expect(ctx.mockCollection.deleteMany).toHaveBeenCalledExactlyOnceWith({
          status,
          updatedAt: { $lt: new Date(cutoff) },
        });
      }),
    );
    effectIt.effect(
      "recalculates every terminal retention cutoff from the current Effect time",
      () =>
        Effect.gen(function* effectWorkflow6() {
          ctx.options.jobRetention = { completed: 60_000, failed: 120_000, cancelled: 180_000 };
          vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
            acknowledged: true,
            deletedCount: 0,
          });
          yield* TestClock.setTime(new Date("2025-06-01T12:00:00.000Z").getTime());
          yield* manager.cleanupJobs;
          vi.mocked(ctx.mockCollection.deleteMany).mockClear();
          yield* TestClock.setTime(new Date("2025-06-01T12:05:00.000Z").getTime());
          yield* manager.cleanupJobs;
          expect(ctx.mockCollection.deleteMany).toHaveBeenCalledTimes(3);
          expect(ctx.mockCollection.deleteMany).toHaveBeenCalledWith({
            status: JobStatus.COMPLETED,
            updatedAt: { $lt: new Date("2025-06-01T12:04:00.000Z") },
          });
          expect(ctx.mockCollection.deleteMany).toHaveBeenCalledWith({
            status: JobStatus.FAILED,
            updatedAt: { $lt: new Date("2025-06-01T12:03:00.000Z") },
          });
          expect(ctx.mockCollection.deleteMany).toHaveBeenCalledWith({
            status: JobStatus.CANCELLED,
            updatedAt: { $lt: new Date("2025-06-01T12:02:00.000Z") },
          });
        }),
    );
    effectIt.effect("does not delete jobs when retention is not configured", () =>
      Effect.gen(function* effectWorkflow7() {
        yield* manager.cleanupJobs;
        expect(ctx.mockCollection.deleteMany).not.toHaveBeenCalled();
      }),
    );
  });
});
