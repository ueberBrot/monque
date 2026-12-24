import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { SchedulerMaintenance } from "@/scheduler/services/lifecycle-manager.js";
import type { MaintenanceRun } from "@/scheduler/services/lifecycle-manager.js";
import { systemClock } from "@/scheduler/system-clock.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher, anythingMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";
import { renewals } from "@tests/setup/renewals.js";

const writeResult = {
  acknowledged: true,
  matchedCount: 1,
  modifiedCount: 0,
  upsertedCount: 0,
  upsertedId: null,
};

const createMaintenance = (ctx: ReturnType<typeof createMockContext>, clock = systemClock) =>
  new SchedulerMaintenance({
    clock,
    options: ctx.options,
    collection: ctx.collection,
    ownership: ctx.ownership,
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

describe("scheduler maintenance", () => {
  let ctx: ReturnType<typeof createMockContext>;
  let manager: SchedulerMaintenance;
  let run: MaintenanceRun;

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    ctx = createMockContext();
    manager = createMaintenance(ctx);
    const job = JobFactoryHelpers.processing({ claimId: "owned-claim" });
    ctx.admission.register(job.name, () => {});
    ctx.admission.beginExecution(job.name, job);
    vi.mocked(ctx.mockCollection.updateMany).mockResolvedValue(writeResult);
  });
  afterEach(async () => {
    await manager.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("only looks for expired claims when no claims are active", async () => {
    ctx = createMockContext();
    ctx.mockCollection.updateMany.mockResolvedValue(writeResult);
    manager = createMaintenance(ctx);
    run = manager.start();
    await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 3);
    expect(ctx.mockCollection.updateMany.mock.calls.map(([filter]) => filter)).toStrictEqual(
      Array.from({ length: 3 }, () => objectContainingMatcher({ $or: anyMatcher(Array) })),
    );
  });
  describe("start", () => {
    it("replaces retained heartbeat and cleanup timers without duplicate writes", async () => {
      ctx.options.jobRetention = { completed: 60_000, interval: ctx.options.heartbeatInterval };

      const cleanup = vi.spyOn(ctx.mockCollection, "deleteMany").mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });

      run = manager.start();
      run.beginDrain();
      run = manager.start();
      run = manager.start();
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
      run.stop();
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
      run = manager.start();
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
      manager = createMaintenance(ctx, {
        ...systemClock,
        monotonicNow: () => systemClock.monotonicNow() * 0.999,
      });
      run = manager.start();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 5);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(5);
    });

    it("keeps its heartbeat rhythm across quick restarts", async () => {
      for (let restart = 0; restart < 4; restart += 1) {
        run = manager.start();
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each restart follows the previous wait.
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 0.75);
        run.stop();
      }

      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(3);
    });

    it("keeps sending heartbeats while earlier ones wait for a response, up to a limit", async () => {
      const heartbeat = Promise.withResolvers<typeof writeResult>();
      vi.mocked(ctx.mockCollection.updateMany).mockReturnValue(heartbeat.promise);
      run = manager.start();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 3);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 20);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(10);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(10);
      heartbeat.resolve(writeResult);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(11);
    });

    it("keeps renewing leases after stopping during a heartbeat without recovering stale jobs", async () => {
      const heartbeat = Promise.withResolvers<typeof writeResult>();
      vi.mocked(ctx.mockCollection.updateMany).mockReturnValueOnce(heartbeat.promise);
      run = manager.start();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      run.beginDrain();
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
      run = manager.start();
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
      run = manager.start();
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
      run = manager.start();
      // Clear the immediate call
      vi.mocked(ctx.mockCollection.deleteMany).mockClear();
      // Advance by the retention interval
      await vi.advanceTimersByTimeAsync(retentionInterval);
      expect(vi.mocked(ctx.mockCollection.deleteMany).mock.calls.length).toBeGreaterThan(0);
    });

    it("runs cleanup every hour by default", async () => {
      ctx.options.jobRetention = { completed: 60_000 };
      vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });
      run = manager.start();
      await vi.advanceTimersByTimeAsync(3_599_999);
      expect(ctx.mockCollection.deleteMany).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(ctx.mockCollection.deleteMany).toHaveBeenCalledTimes(2);
    });

    it("should skip cleanup when no jobRetention is configured", async () => {
      // Default ctx has no jobRetention — spy must be in place before
      // startTimers so any immediate cleanup call would be observed.
      vi.spyOn(ctx.mockCollection, "deleteMany");
      run = manager.start();
      await vi.advanceTimersByTimeAsync(10_000);
      // With no jobRetention, cleanupJobs is never called
      expect(ctx.mockCollection.deleteMany).not.toHaveBeenCalled();
    });

    it("emits job:error and retries on the next interval when heartbeat updates reject", async () => {
      const heartbeatError = new Error("Heartbeat failed");
      vi.mocked(ctx.mockCollection.updateMany).mockRejectedValueOnce(heartbeatError);
      run = manager.start();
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
      run = manager.start();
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
      run = manager.start();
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
    it("should clear all intervals so callbacks stop firing", async () => {
      run = manager.start();
      // Clear initial call counts
      vi.mocked(ctx.mockCollection.updateMany).mockClear();
      run.stop();
      // Advance time — no callbacks should fire
      await vi.advanceTimersByTimeAsync(ctx.options.pollInterval * 5);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 5);
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalled();
    });

    it("should be safe to call multiple times", () => {
      run = manager.start();
      expect(() => {
        run.stop();
        run.stop();
      }).not.toThrow();
    });
  });
  it("keeps a later drain renewing after an earlier run stops with a slow heartbeat", async () => {
    ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
    const heartbeat = Promise.withResolvers<typeof writeResult>();
    vi.mocked(ctx.mockCollection.updateMany).mockReturnValueOnce(heartbeat.promise);
    vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
      acknowledged: true,
      deletedCount: 0,
    });
    const earlier = manager.start();

    try {
      await vi.advanceTimersByTimeAsync(1000);
      earlier.beginDrain();
      await vi.advanceTimersByTimeAsync(2000);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(3);
      const later = manager.start();
      later.beginDrain();
      heartbeat.resolve(writeResult);
      await vi.advanceTimersByTimeAsync(1000);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(4);
      earlier.stop();
      earlier.beginDrain();
      await vi.advanceTimersByTimeAsync(1000);
      expect({
        heartbeats: ctx.mockCollection.updateMany.mock.calls.length,
        cleanups: ctx.mockCollection.deleteMany.mock.calls.length,
      }).toStrictEqual({ heartbeats: 5, cleanups: 3 });
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalledWith(
        objectContainingMatcher({ $or: anyMatcher(Array) }),
        anythingMatcher(),
      );
      later.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(5);
    } finally {
      heartbeat.resolve(writeResult);
    }
  });

  it("cleans up once when a restart interrupts the first deletion", async () => {
    ctx.options.jobRetention = { completed: 60_000 };
    ctx.mockCollection.deleteMany.mockImplementation(async () => {
      if (ctx.mockCollection.deleteMany.mock.calls.length === 1) {
        manager.start();
      }

      return await Promise.resolve({ acknowledged: true, deletedCount: 0 });
    });
    run = manager.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.mockCollection.deleteMany).toHaveBeenCalledOnce();
  });

  it("skips retention ticks until the previous cleanup settles across restart", async () => {
    ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
    const result = { acknowledged: true, deletedCount: 0 };
    const pending = Promise.withResolvers<typeof result>();

    const deletion = vi
      .mocked(ctx.mockCollection.deleteMany)
      .mockResolvedValue(result)
      .mockReturnValueOnce(pending.promise);

    try {
      run = manager.start();
      await vi.advanceTimersByTimeAsync(5000);
      expect(deletion).toHaveBeenCalledOnce();
      run.stop();
      run = manager.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(deletion).toHaveBeenCalledOnce();
      pending.resolve(result);
      await vi.advanceTimersByTimeAsync(1000);
      expect(deletion).toHaveBeenCalledTimes(2);
      run.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(deletion).toHaveBeenCalledTimes(2);
    } finally {
      pending.resolve(result);
      run.stop();
    }
  });
  it.each([false, true])(
    "keeps retention single-flight after an early failure until its sibling settles, sibling rejects: %s",
    async (siblingRejects) => {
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
        run = manager.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(ctx.emitHistory).toStrictEqual([{ event: "job:error", payload: { error } }]);
        await vi.advanceTimersByTimeAsync(5000);
        expect(deletion).toHaveBeenCalledTimes(2);
        run.stop();
        run = manager.start();
        await vi.advanceTimersByTimeAsync(1000);
        expect(deletion).toHaveBeenCalledTimes(2);

        if (siblingRejects) {
          pending.reject(new Error("Failed retention failed"));
        } else {
          pending.resolve(result);
        }

        await vi.advanceTimersByTimeAsync(1000);
        expect({
          deletionMockCallsLength: deletion.mock.calls.length,
          emitHistoryLength: ctx.emitHistory.length,
        }).toStrictEqual({
          deletionMockCallsLength: 4,
          emitHistoryLength: 1,
        });
      } finally {
        pending.resolve(result);
        run.stop();
      }
    },
  );
  it.each([-1500, 1500])(
    "keeps heartbeat and retention cadence when wall time shifts by %i ms",
    async (shift) => {
      let offset = 60_000;
      manager = createMaintenance(ctx, { ...systemClock, now: () => systemClock.now() + offset });
      ctx.options.jobRetention = { completed: 10_000, interval: 1000 };

      const deletion = vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });

      const writes = () => ({
        heartbeats: renewals(ctx.mockCollection.updateMany).length,
        deletions: deletion.mock.calls.length,
      });

      run = manager.start();
      await vi.advanceTimersByTimeAsync(1000);
      expect(writes()).toStrictEqual({ heartbeats: 1, deletions: 2 });
      offset += shift;
      await vi.advanceTimersByTimeAsync(999);
      expect(writes()).toStrictEqual({ heartbeats: 1, deletions: 2 });
      await vi.advanceTimersByTimeAsync(1);
      expect(writes()).toStrictEqual({ heartbeats: 2, deletions: 3 });
      await vi.advanceTimersByTimeAsync(2000);
      expect(writes()).toStrictEqual({ heartbeats: 4, deletions: 5 });
      expect(deletion).toHaveBeenLastCalledWith({
        status: JobStatus.COMPLETED,
        updatedAt: { $lt: new Date(54_000 + shift) },
      });
    },
  );
  describe("cleanupJobs", () => {
    it.each([
      { status: JobStatus.COMPLETED, age: 60_000, cutoff: "2025-06-01T11:59:00.000Z" },
      { status: JobStatus.FAILED, age: 120_000, cutoff: "2025-06-01T11:58:00.000Z" },
      { status: JobStatus.CANCELLED, age: 180_000, cutoff: "2025-06-01T11:57:00.000Z" },
    ])(
      "deletes $status jobs before the configured retention cutoff",
      async ({ status, age, cutoff }) => {
        ctx.options.jobRetention = { [status]: age };
        vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
          acknowledged: true,
          deletedCount: 3,
        });
        vi.setSystemTime(new Date("2025-06-01T12:00:00.000Z"));
        await manager.cleanupJobs();
        expect(ctx.mockCollection.deleteMany).toHaveBeenCalledExactlyOnceWith({
          status,
          updatedAt: { $lt: new Date(cutoff) },
        });
      },
    );
    it("recalculates every terminal retention cutoff from the current time", async () => {
      ctx.options.jobRetention = { completed: 60_000, failed: 120_000, cancelled: 180_000 };
      vi.mocked(ctx.mockCollection.deleteMany).mockResolvedValue({
        acknowledged: true,
        deletedCount: 0,
      });
      vi.setSystemTime(new Date("2025-06-01T12:00:00.000Z"));
      await manager.cleanupJobs();
      vi.mocked(ctx.mockCollection.deleteMany).mockClear();
      vi.setSystemTime(new Date("2025-06-01T12:05:00.000Z"));
      await manager.cleanupJobs();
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
    });
    it("does not delete jobs when retention is not configured", async () => {
      await manager.cleanupJobs();
      expect(ctx.mockCollection.deleteMany).not.toHaveBeenCalled();
    });
  });
});
