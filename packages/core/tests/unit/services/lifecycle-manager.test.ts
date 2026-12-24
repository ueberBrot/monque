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

const deleteResult = { acknowledged: true, deletedCount: 0 };

const createMaintenance = (ctx: ReturnType<typeof createMockContext>, clock = systemClock) =>
  new SchedulerMaintenance({
    clock,
    options: ctx.options,
    collection: ctx.collection,
    ownership: ctx.ownership,
    activeClaimIds: () => ctx.admission.activeClaimIds(),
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
    ctx.mockCollection.updateMany.mockResolvedValue(writeResult);
    ctx.mockCollection.deleteMany.mockResolvedValue(deleteResult);
  });
  afterEach(async () => {
    await manager.dispose();
    vi.useRealTimers();
  });

  it("only looks for expired claims without active claims and without a retention", async () => {
    ctx = createMockContext();
    ctx.mockCollection.updateMany.mockResolvedValue(writeResult);
    manager = createMaintenance(ctx);
    run = manager.start();
    await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 3);
    expect(ctx.mockCollection.updateMany.mock.calls.map(([filter]) => filter)).toStrictEqual(
      Array.from({ length: 3 }, () => objectContainingMatcher({ $or: anyMatcher(Array) })),
    );
    expect(ctx.mockCollection.deleteMany).not.toHaveBeenCalled();
  });
  describe("start", () => {
    it("replaces retained heartbeat and cleanup timers without duplicate writes", async () => {
      ctx.options.jobRetention = { completed: 60_000, interval: ctx.options.heartbeatInterval };

      const cleanup = ctx.mockCollection.deleteMany;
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
      ctx.mockCollection.updateMany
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
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith();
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
      ctx.mockCollection.updateMany.mockReturnValue(heartbeat.promise);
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
      ctx.mockCollection.updateMany.mockReturnValueOnce(heartbeat.promise);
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

    it("runs cleanup every hour by default", async () => {
      ctx.options.jobRetention = { completed: 60_000 };
      run = manager.start();
      await vi.advanceTimersByTimeAsync(3_599_999);
      expect(ctx.mockCollection.deleteMany).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(ctx.mockCollection.deleteMany).toHaveBeenCalledTimes(2);
    });

    it.each([
      { write: "heartbeat", failAt: 1, writes: 3 },
      { write: "recovery", failAt: 2, writes: 4 },
    ])("reports a failed $write, and goes on at the next interval", async ({ failAt, writes }) => {
      const error = new Error("Write failed");
      ctx.mockCollection.updateMany.mockImplementation(async () => {
        if (ctx.mockCollection.updateMany.mock.calls.length === failAt) {
          throw error;
        }

        return await Promise.resolve(writeResult);
      });
      run = manager.start();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.emitHistory).toContainEqual({ event: "job:error", payload: { error } });
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(writes);
    });
  });

  it("keeps a later drain renewing after an earlier run stops with a slow heartbeat", async () => {
    ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
    const heartbeat = Promise.withResolvers<typeof writeResult>();
    ctx.mockCollection.updateMany.mockReturnValueOnce(heartbeat.promise);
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

      return await Promise.resolve(deleteResult);
    });
    run = manager.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.mockCollection.deleteMany).toHaveBeenCalledOnce();
  });

  it("skips retention ticks until the previous cleanup settles across restart", async () => {
    ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
    const pending = Promise.withResolvers<typeof deleteResult>();

    const deletion = ctx.mockCollection.deleteMany.mockReturnValueOnce(pending.promise);

    try {
      run = manager.start();
      await vi.advanceTimersByTimeAsync(5000);
      expect(deletion).toHaveBeenCalledOnce();
      run.stop();
      run = manager.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(deletion).toHaveBeenCalledOnce();
      pending.resolve(deleteResult);
      await vi.advanceTimersByTimeAsync(1000);
      expect(deletion).toHaveBeenCalledTimes(2);
      run.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(deletion).toHaveBeenCalledTimes(2);
    } finally {
      pending.resolve(deleteResult);
      run.stop();
    }
  });
  it.each([false, true])(
    "keeps retention single-flight after an early failure until its sibling settles, sibling rejects: %s",
    async (siblingRejects) => {
      ctx.options.jobRetention = { completed: 60_000, failed: 120_000, interval: 1000 };
      const pending = Promise.withResolvers<typeof deleteResult>();
      const error = new Error("Completed retention failed");

      const deletion = ctx.mockCollection.deleteMany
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
          pending.resolve(deleteResult);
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
        pending.resolve(deleteResult);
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

      const deletion = ctx.mockCollection.deleteMany;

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
  it("computes the cutoff of each terminal status again for every cleanup", async () => {
    ctx.options.jobRetention = {
      completed: 60_000,
      failed: 120_000,
      cancelled: 180_000,
      interval: 300_000,
    };
    vi.setSystemTime(new Date("2025-06-01T12:00:00.000Z"));
    run = manager.start();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(ctx.mockCollection.deleteMany.mock.calls.map(([filter]) => filter)).toStrictEqual(
      [
        [JobStatus.COMPLETED, "2025-06-01T11:59:00.000Z"] as const,
        [JobStatus.FAILED, "2025-06-01T11:58:00.000Z"] as const,
        [JobStatus.CANCELLED, "2025-06-01T11:57:00.000Z"] as const,
        [JobStatus.COMPLETED, "2025-06-01T12:04:00.000Z"] as const,
        [JobStatus.FAILED, "2025-06-01T12:03:00.000Z"] as const,
        [JobStatus.CANCELLED, "2025-06-01T12:02:00.000Z"] as const,
      ].map(([status, cutoff]) => ({ status, updatedAt: { $lt: new Date(cutoff) } })),
    );
  });
});
