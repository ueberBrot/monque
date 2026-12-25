import { EventEmitter } from "node:events";
import { fromPartial } from "@total-typescript/shoehorn";
import type { ChangeStream } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Processing } from "@/scheduler/services/processing.js";
import { SchedulerStateError, ShutdownTimeoutError } from "@/shared";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { renewals, sentClaimIds } from "@tests/setup/claims.js";
import { objectContainingMatcher } from "@tests/setup/matchers.js";

const recovered = (count: number) => ({
  acknowledged: true,
  matchedCount: count,
  modifiedCount: count,
  upsertedCount: 0,
  upsertedId: null,
});

const createStream = (closing: Promise<void> = Promise.resolve()) =>
  // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB Change Streams use EventEmitter listeners.
  Object.assign(new EventEmitter(), {
    close: vi.fn<() => Promise<void>>().mockReturnValue(closing),
  });

describe(Processing, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let processing: Processing;

  /** Register a worker for "email" that runs until the returned function is called. */
  const holdJobs = () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    const handler = vi.fn<() => Promise<void>>().mockReturnValue(release.promise);
    ctx.admission.register("email", handler);

    return { handler, release: release.resolve };
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    ctx = createMockContext();
    ctx.mockCollection.watch.mockReturnValue(fromPartial<ChangeStream>(createStream()));
    ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
    ctx.mockCollection.aggregate.mockReturnValue(
      fromPartial({
        toArray: async () => await Promise.resolve([{ worker: "email", nextRunAt: new Date(0) }]),
      }),
    );
    processing = new Processing(ctx);
  });
  afterEach(async () => {
    await processing.dispose();
    vi.useRealTimers();
  });

  describe("prepare", () => {
    it("recovers expired claims before it looks for another scheduler with the same ID", async () => {
      ctx.mockCollection.updateMany.mockResolvedValueOnce(recovered(2));
      ctx.mockCollection.findOne.mockImplementationOnce(async () => {
        expect(ctx.emitHistory).toStrictEqual([
          { event: "stale:recovered", payload: { count: 2 } },
        ]);

        return await Promise.resolve(JobFactoryHelpers.processing({ name: "email" }));
      });

      const error = new SchedulerStateError(
        'Another active Monque instance is using schedulerInstanceId "test-instance-id". ' +
          'Found processing job "email" with recent heartbeat. ' +
          "Use a unique schedulerInstanceId or wait for the other instance to stop.",
      );

      await expect(processing.prepare()).rejects.toThrow(error);
      expect(ctx.mockCollection.findOne).toHaveBeenCalledOnce();
    });
    it("emits nothing when no claim expired", async () => {
      await processing.prepare();
      expect(ctx.mockCollection.findOne).toHaveBeenCalledOnce();
      expect(ctx.emit).not.toHaveBeenCalled();
    });
    it("rejects with the error of the recovery", async () => {
      const failure = new Error("recovery failed");
      ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);

      await expect(processing.prepare()).rejects.toBe(failure);
      expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
    });
    it("does not poll before the scheduler starts", async () => {
      ctx.admission.register("email", () => {});
      ctx.mockCollection.updateMany.mockResolvedValueOnce(recovered(1));
      await processing.prepare();
      processing.notifyPendingJob("email");
      processing.notifyPendingJob("email", new Date(0));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe("start", () => {
    it("starts once", () => {
      processing.start();
      processing.start();
      expect(processing.running).toBe(true);
      expect(ctx.mockCollection.watch).toHaveBeenCalledOnce();
    });
    it.each([
      { source: "a listener", restart: false },
      { source: "a listener", restart: true },
      { source: "the driver at the first read", restart: false },
      { source: "the driver at the first read", restart: true },
      { source: "the driver at the first cleanup", restart: false },
      { source: "the driver at the first cleanup", restart: true },
    ])("lets $source stop it during the start (restart: $restart)", async ({ source, restart }) => {
      ctx.admission.register("email", () => {});
      ctx.options.jobRetention = { completed: 60_000 };
      const { deleteMany, options } = ctx.mockCollection;
      const deleted = { acknowledged: true, deletedCount: 0 };
      deleteMany.mockResolvedValue(deleted);

      const interrupt = () => {
        void processing.stop();

        if (restart) {
          processing.start();
        }
      };

      if (source === "a listener") {
        ctx.emit.mockImplementationOnce(() => {
          interrupt();

          return true;
        });
      } else if (source === "the driver at the first read") {
        options.mockImplementationOnce(async () => {
          interrupt();

          return await Promise.resolve({});
        });
      } else {
        deleteMany.mockImplementationOnce(async () => {
          interrupt();

          return await Promise.resolve(deleted);
        });
      }

      processing.start();
      expect(processing.running).toBe(restart);
      await vi.advanceTimersByTimeAsync(0);
      ctx.mockCollection.updateMany.mockClear();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(restart ? 1 : 0);
      await processing.stop();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("stop", () => {
    it("waits for the running jobs and keeps their claims until they end", async () => {
      const job = JobFactoryHelpers.processing({ name: "email" });
      const { release } = holdJobs();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
      processing.start();
      await vi.advanceTimersByTimeAsync(0);
      const stopped = vi.fn<() => void>();
      const stopping = processing.stop().then(stopped);
      expect(processing.running).toBe(false);
      ctx.mockCollection.updateMany.mockClear();
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(stopped).not.toHaveBeenCalled();
      expect(ctx.mockCollection.updateMany.mock.calls).toMatchObject([
        [{ claimId: { $in: sentClaimIds(ctx.mockCollection.findOneAndUpdate).slice(0, 1) } }, {}],
      ]);
      release();
      await stopping;
      expect(vi.getTimerCount()).toBe(0);
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "scheduler:error" }),
      );
    });
    it("uses one time budget for the stream and the running jobs", async () => {
      const closing: PromiseWithResolvers<void> = Promise.withResolvers();
      const stream = createStream(closing.promise);
      ctx.mockCollection.watch.mockReturnValueOnce(fromPartial<ChangeStream>(stream));
      const job = JobFactoryHelpers.processing({ name: "email" });
      const { release } = holdJobs();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
      processing.start();
      await vi.advanceTimersByTimeAsync(0);
      const stopped = vi.fn<() => void>();
      const stopping = processing.stop().then(stopped);
      expect(stream.close).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(ctx.options.shutdownTimeout - 1);
      closing.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(stopped).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(stopped).toHaveBeenCalledOnce();
      expect(ctx.emitHistory.at(-1)).toStrictEqual({
        event: "scheduler:error",
        payload: {
          error: new ShutdownTimeoutError(
            `Shutdown timed out after ${ctx.options.shutdownTimeout}ms with 1 incomplete jobs`,
            [job],
          ),
        },
      });
      release();
      await stopping;
    });
    it.each(["stop()", "dispose()"])(
      "renews the claim of a job that outlasts the timeout of %s until it ends",
      async (method) => {
        const { release } = holdJobs();
        ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(
          JobFactoryHelpers.processing({ name: "email" }),
        );
        processing.start();
        await vi.advanceTimersByTimeAsync(0);
        const stopping = processing.stop();
        await vi.advanceTimersByTimeAsync(ctx.options.shutdownTimeout);
        await stopping;
        const disposing = method === "dispose()" ? processing.dispose() : Promise.resolve();
        ctx.mockCollection.updateMany.mockClear();
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval * 2);
        expect(renewals(ctx.mockCollection.updateMany)).toHaveLength(2);
        release();
        await disposing;
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(0);
      },
    );
    it("does not wait for the jobs of a later start", async () => {
      const first = holdJobs();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(
        JobFactoryHelpers.processing({ name: "email" }),
      );
      processing.start();
      await vi.advanceTimersByTimeAsync(0);
      const stopping = processing.stop();
      const later: PromiseWithResolvers<void> = Promise.withResolvers();
      const laterHandler = vi.fn<() => Promise<void>>().mockReturnValue(later.promise);
      ctx.admission.register("email", laterHandler, { replace: true });
      ctx.mockCollection.findOneAndUpdate.mockClear();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(
        JobFactoryHelpers.processing({ name: "email" }),
      );
      processing.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(laterHandler).toHaveBeenCalledOnce();
      first.release();
      await stopping;
      expect(processing.running).toBe(true);
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      expect(renewals(ctx.mockCollection.updateMany).at(-1)?.[0]).toMatchObject({
        claimId: { $in: sentClaimIds(ctx.mockCollection.findOneAndUpdate).slice(0, 1) },
      });
      later.resolve();
    });
  });

  it("keeps the new change stream when a driver callback restarts it during a stop", async () => {
    const streams = [createStream(), createStream()];

    for (const stream of streams) {
      ctx.mockCollection.watch.mockReturnValueOnce(fromPartial<ChangeStream>(stream));
    }

    const read = Promise.withResolvers<[]>();
    ctx.mockCollection.aggregate.mockImplementationOnce((_pipeline, options) => {
      // The driver ends an aborted read at once.
      options?.signal?.addEventListener("abort", () => {
        processing.start();
        read.resolve([]);
      });

      return fromPartial({ toArray: async () => await read.promise });
    });
    ctx.admission.register("email", () => {});
    processing.start();
    await vi.advanceTimersByTimeAsync(0);
    await processing.stop();
    expect(streams.map(({ close }) => close.mock.calls.length)).toStrictEqual([1, 0]);
  });

  describe("dispose", () => {
    it.each(["handler", "stream", "cleanup"])(
      "waits for a %s that outlasts the shutdown",
      async (source) => {
        const pending: PromiseWithResolvers<void> = Promise.withResolvers();
        ctx.options.jobRetention = { completed: 60_000 };
        ctx.mockCollection.deleteMany.mockResolvedValue({ acknowledged: true, deletedCount: 0 });

        if (source === "handler") {
          ctx.admission.register("email", async () => {
            await pending.promise;
          });
          ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(
            JobFactoryHelpers.processing({ name: "email" }),
          );
        } else if (source === "stream") {
          const stream = createStream(pending.promise);
          ctx.mockCollection.watch.mockReturnValueOnce(fromPartial<ChangeStream>(stream));
        } else {
          ctx.mockCollection.deleteMany.mockImplementationOnce(async () => {
            await pending.promise;

            return { acknowledged: true, deletedCount: 0 };
          });
        }

        processing.start();
        await vi.advanceTimersByTimeAsync(0);
        const stopping = processing.stop();
        await vi.advanceTimersByTimeAsync(ctx.options.shutdownTimeout);
        await stopping;
        const disposed = vi.fn<() => void>();
        const disposing = processing.dispose().then(disposed);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(disposed).not.toHaveBeenCalled();
        pending.resolve();
        await disposing;
        expect(vi.getTimerCount()).toBe(0);
      },
    );
  });
});
