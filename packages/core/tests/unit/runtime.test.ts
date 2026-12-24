import { EventEmitter } from "node:events";
import { it as effectIt } from "@effect/vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { TestClock } from "effect/testing";
import { ObjectId } from "mongodb";
import type { ChangeStream } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { makeSchedulerLayer, Processing } from "@/scheduler/runtime.js";
import { makeChangeStreamHandler } from "@/scheduler/services/change-stream-handler.js";
import { JobExecution, makeJobExecution } from "@/scheduler/services/job-execution.js";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import { JobOwnership, makeNativeJobOwnershipLayer } from "@/scheduler/services/job-ownership.js";
import { JobQueryService } from "@/scheduler/services/job-query.js";
import { makeSchedulerMaintenance } from "@/scheduler/services/lifecycle-manager.js";
import { makePendingNotificationRouter } from "@/scheduler/services/pending-notification-router.js";
import { WorkerAdmission } from "@/scheduler/services/worker-admission.js";
import { ConnectionError } from "@/shared";
import { createMockContext, createWorker, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";
import { renewals } from "@tests/setup/renewals.js";

describe("composed initialization", () => {
  effectIt.effect("recovers before checking collisions without publishing processing", () =>
    Effect.gen(function* initializeRecovery() {
      const order: string[] = [];
      const ctx = createMockContext();
      ctx.mockCollection.updateMany.mockImplementationOnce(async () => {
        order.push("recover");

        return await Promise.resolve({
          acknowledged: true,
          matchedCount: 2,
          modifiedCount: 2,
          upsertedCount: 0,
          upsertedId: null,
        });
      });
      ctx.emit.mockImplementation((event) => {
        order.push(event);

        return true;
      });
      ctx.mockCollection.findOne.mockImplementationOnce(async () => {
        order.push("collision");

        return await Promise.resolve(JobFactoryHelpers.processing({ name: "email" }));
      });
      yield* TestClock.setTime(1234);
      const error = yield* makeSchedulerLayer(ctx).pipe(Layer.build, Effect.flip);
      expect(order).toStrictEqual(["recover", "stale:recovered", "collision"]);
      expect(ctx.emit).toHaveBeenCalledExactlyOnceWith("stale:recovered", { count: 2 });
      expect(error).toBeInstanceOf(ConnectionError);
      expect(error).toHaveProperty(
        "message",
        'Another active Monque instance is using schedulerInstanceId "test-instance-id". ' +
          'Found processing job "email" with recent heartbeat. ' +
          "Use a unique schedulerInstanceId or wait for the other instance to stop.",
      );
    }),
  );

  effectIt.effect.each(["native", "listener"] as const)(
    "preserves %s recovery failure and allows a fresh initialization attempt",
    (stage) =>
      Effect.gen(function* retryRecovery() {
        const ctx = createMockContext();
        const failure = new Error("recovery failed");
        ctx.mockCollection.updateMany.mockResolvedValue({
          acknowledged: true,
          matchedCount: 1,
          modifiedCount: 1,
          upsertedCount: 0,
          upsertedId: null,
        });

        if (stage === "native") {
          ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);
        } else {
          ctx.emit.mockImplementationOnce(() => {
            throw failure;
          });
        }

        const error = yield* makeSchedulerLayer(ctx).pipe(Layer.build, Effect.scoped, Effect.flip);
        expect(error).toBe(failure);
        expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
        ctx.mockCollection.findOne.mockResolvedValueOnce(null);
        yield* makeSchedulerLayer(ctx).pipe(Layer.build);
        expect(ctx.mockCollection.findOne).toHaveBeenCalledOnce();
      }),
  );

  it("initializes without a notification when no claim expired", async () => {
    const ctx = createMockContext();
    await Effect.runPromise(makeSchedulerLayer(ctx).pipe(Layer.build, Effect.scoped));
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
    expect(ctx.emit).not.toHaveBeenCalled();
    expect(ctx.mockCollection.findOne).toHaveBeenCalledOnce();
  });

  effectIt.effect("keeps recovery unpublished while the whole graph acquires", () =>
    Effect.gen(function* recoveryReadiness() {
      const ctx = createMockContext();
      ctx.admission.register("email", () => {});
      ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
      ctx.mockCollection.updateMany.mockResolvedValue({
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
        upsertedCount: 0,
        upsertedId: null,
      });
      const acquiring = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
      const ready: PromiseWithResolvers<void> = Promise.withResolvers();

      ctx.mockCollection.findOne.mockImplementation(async () => {
        Deferred.doneUnsafe(acquiring, Effect.void);
        await ready.promise;

        return null;
      });

      const building = yield* makeSchedulerLayer(ctx).pipe(Layer.build, Effect.forkChild);

      yield* Deferred.await(acquiring);
      yield* TestClock.adjust(1000);
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      ready.resolve();
      const context = yield* Fiber.join(building);
      yield* TestClock.adjust(1000);
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      Context.get(context, Processing).notifyRunnableJob("email");
      yield* TestClock.adjust(100);
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
    }),
  );

  effectIt.effect("isolates local producer routing when the same Layer is acquired twice", () =>
    Effect.gen(function* isolatedProducerRouting() {
      const ctx = createMockContext();
      ctx.admission.register("email", () => {});
      ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
      const layer = makeSchedulerLayer(ctx);
      const firstOwner = yield* Scope.fork(yield* Effect.scope);
      const secondOwner = yield* Scope.fork(yield* Effect.scope);
      const first = yield* layer.pipe(Layer.buildWithScope(firstOwner));
      yield* layer.pipe(Layer.buildWithScope(secondOwner));
      yield* Scope.close(secondOwner, Exit.void);
      ctx.mockCollection.insertOne.mockResolvedValue({
        acknowledged: true,
        insertedId: new ObjectId(),
      });
      yield* Context.get(first, JobIntake).enqueue("email", {});
      yield* TestClock.adjust(100);
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
      expect(ctx.mockCollection.insertOne).toHaveBeenCalledOnce();
    }),
  );

  effectIt.effect("retains an active Promise execution until its initialized owner can close", () =>
    Effect.gen(function* closeExecutionOwner() {
      const ctx = createMockContext();
      const started = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
      const release = Promise.withResolvers<Effect.Success<typeof Effect.void>>();
      ctx.admission.register("email", async () => {
        Deferred.doneUnsafe(started, Effect.void);
        await release.promise;
      });

      ctx.mockCollection.aggregate.mockReturnValue(
        fromPartial({
          toArray: async () => await Promise.resolve([{ _id: "email", nextRunAt: new Date(0) }]),
          close: async () => {
            await Promise.resolve();
          },
        }),
      );
      ctx.mockCollection.findOneAndUpdate
        .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "email" }))
        .mockResolvedValue(null);
      const owner = yield* Scope.make();

      const context = yield* makeSchedulerLayer(ctx).pipe(Layer.buildWithScope(owner));

      const processing = Context.get(context, Processing);
      let closed = false;

      try {
        ctx.admission.stop();
        processing.start();
        yield* Deferred.await(started);

        const closing = yield* Scope.close(owner, Exit.void).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              closed = true;
            }),
          ),
          Effect.forkChild,
        );

        yield* TestClock.adjust(1);
        expect({ closed, active: ctx.admission.activeJobs().length }).toStrictEqual({
          closed: false,
          active: 1,
        });
        release.resolve();
        yield* Context.get(context, JobExecution).captureDrain().await(1000);
        yield* Fiber.join(closing);
        expect({ closed, active: ctx.admission.activeJobs().length }).toStrictEqual({
          closed: true,
          active: 0,
        });
      } finally {
        release.resolve();
        yield* Scope.close(owner, Exit.void);
      }
    }),
  );

  effectIt.effect(
    "keeps reads, maintenance and Promise Workers alive across stream replacement and notification close",
    () =>
      Effect.gen(function* closeOnlyNotifications() {
        const ctx = createMockContext();
        const started = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const reading = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const completion = Promise.withResolvers<Effect.Success<typeof Effect.void>>();
        const query = Promise.withResolvers<never[]>();
        const closeRead = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
        const job = JobFactoryHelpers.processing({ name: "email", claimId: "surviving" });
        const streamClosing = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const streamClosed = Promise.withResolvers<Effect.Success<typeof Effect.void>>();

        // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB Change Streams use EventEmitter listeners.
        const oldStream = Object.assign(new EventEmitter(), {
          close: vi.fn<() => Promise<void>>(async () => {
            Deferred.doneUnsafe(streamClosing, Effect.void);

            await streamClosed.promise;
          }),
        });

        // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB Change Streams use EventEmitter listeners.
        const replacement = Object.assign(new EventEmitter(), {
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        });

        ctx.mockCollection.watch
          .mockReturnValueOnce(fromPartial<ChangeStream>(oldStream))
          .mockReturnValue(fromPartial<ChangeStream>(replacement));

        ctx.admission.register(
          "email",
          async () => {
            Deferred.doneUnsafe(started, Effect.void);
            await completion.promise;
          },
          { concurrency: 1 },
        );

        ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job).mockResolvedValue(null);
        ctx.mockCollection.updateMany.mockResolvedValue({
          acknowledged: true,
          matchedCount: 1,
          modifiedCount: 1,
          upsertedCount: 0,
          upsertedId: null,
        });
        ctx.mockCollection.aggregate
          .mockReturnValue(
            fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
              toArray: async () => {
                Deferred.doneUnsafe(reading, Effect.void);

                return await query.promise;
              },
              close: closeRead,
            }),
          )
          .mockReturnValueOnce(
            fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
              toArray: vi
                .fn<() => Promise<{ _id: string; nextRunAt: Date }[]>>()
                .mockResolvedValue([{ _id: "email", nextRunAt: new Date(0) }]),
              close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
            }),
          );

        const context = yield* makeNativeJobOwnershipLayer(
          ctx.collection,
          ctx.options.schedulerInstanceId,
          ctx.options,
        ).pipe(Layer.build);

        const execution = yield* makeJobExecution(ctx).pipe(
          Effect.provideService(JobOwnership, Context.get(context, JobOwnership)),
          Effect.provideService(WorkerAdmission, ctx.admission),
        );

        const notifications = yield* makePendingNotificationRouter(ctx, (names, isCurrent) =>
          execution.poll(names, isCurrent),
        );

        const streams = yield* makeChangeStreamHandler(ctx, notifications);

        const timers = yield* makeSchedulerMaintenance({
          ...ctx,
          ownership: Context.get(context, JobOwnership),
          activeClaimIds: () => ctx.admission.activeClaimIds(),
        });

        const queries = new JobQueryService(ctx);
        const run = yield* timers.start;

        try {
          streams.setup();
          notifications.start();
          yield* Deferred.await(started);
          const read = queries.getQueueViewSummaries();
          yield* Deferred.await(reading);
          const closing = yield* streams.close().pipe(Effect.forkChild);
          yield* Deferred.await(streamClosing);
          streams.setup();
          notifications.close();
          yield* TestClock.adjust(1000);
          expect({
            slots: ctx.admission.availableSlots("email"),
            readClosures: closeRead.mock.calls.length,
          }).toStrictEqual({ slots: 0, readClosures: 0 });
          expect(renewals(ctx.mockCollection.updateMany)).toMatchObject([
            [{ claimId: { $in: ["surviving"] } }, anyMatcher(Array)],
          ]);
          streamClosed.resolve();
          yield* Fiber.join(closing);
          query.resolve([]);
          expect(yield* Effect.promise(async () => await read)).toMatchObject([
            { name: "email", worker: { activeCount: 1 } },
          ]);
          yield* run.stop;
          completion.resolve();
          yield* execution.captureDrain().await(1000);
          expect(ctx.admission.availableSlots("email")).toBe(1);
          ctx.mockCollection.findOneAndUpdate.mockClear();
          notifications.notifyRunnableJob("email");
          yield* TestClock.adjust(1000);
          expect({
            claims: ctx.mockCollection.findOneAndUpdate.mock.calls.length,
            heartbeats: renewals(ctx.mockCollection.updateMany).length,
            oldListeners: oldStream.listenerCount("change"),
            replacementListeners: replacement.listenerCount("change"),
            replacementCloses: replacement.close.mock.calls.length,
          }).toStrictEqual({
            claims: 1,
            heartbeats: 1,
            oldListeners: 0,
            replacementListeners: 1,
            replacementCloses: 0,
          });
        } finally {
          streamClosed.resolve();
          query.resolve([]);
          completion.resolve();
          notifications.close();
          yield* streams.close();
          yield* run.stop;
        }
      }).pipe(Effect.scoped),
  );

  effectIt.effect.each([false, true])(
    "fences late Claims while maintenance teardown waits (restart: %s)",
    (restart) =>
      Effect.gen(function* stopBeforeMaintenanceWaits() {
        const ctx = createMockContext();
        ctx.options.jobRetention = { completed: 1000, interval: 37_000 };
        ctx.admission.stop();
        const clock = yield* Clock.Clock;
        const sleeping = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const cancelling = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const releaseCancellation = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const claiming = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
        const handled = yield* Deferred.make<Effect.Success<typeof Effect.void>>();

        const claim = Promise.withResolvers<ReturnType<
          typeof JobFactoryHelpers.processing
        > | null>();

        const workerCompletion = Promise.withResolvers<Effect.Success<typeof Effect.void>>();

        const handler = vi.fn<() => Promise<void>>(async () => {
          Deferred.doneUnsafe(handled, Effect.void);
          await workerCompletion.promise;
        });

        ctx.admission.register("email", handler);
        ctx.mockCollection.findOneAndUpdate
          .mockImplementationOnce(async () => {
            Deferred.doneUnsafe(claiming, Effect.void);

            return await claim.promise;
          })
          .mockResolvedValue(null);
        ctx.mockCollection.updateOne.mockImplementation(async () => {
          Deferred.doneUnsafe(handled, Effect.void);

          return await Promise.resolve({
            acknowledged: true,
            matchedCount: 1,
            modifiedCount: 1,
            upsertedCount: 0,
            upsertedId: null,
          });
        });
        ctx.mockCollection.aggregate.mockReturnValue(
          fromPartial({
            toArray: async () => await Promise.resolve([{ _id: "email", nextRunAt: new Date(0) }]),
            close: async () => {
              await Promise.resolve();
            },
          }),
        );

        // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB cursors deliver Node EventEmitter callbacks.
        const stream = Object.assign(new EventEmitter(), {
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        });

        // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB cursors deliver Node EventEmitter callbacks.
        const replacement = Object.assign(new EventEmitter(), {
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        });

        ctx.mockCollection.watch
          .mockReturnValueOnce(fromPartial<ChangeStream>(stream))
          .mockReturnValue(fromPartial<ChangeStream>(replacement));

        const blockingClock: Clock.Clock = {
          currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
          currentTimeMillis: clock.currentTimeMillis,
          currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
          currentTimeNanos: clock.currentTimeNanos,
          monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
          monotonicTimeNanos: clock.monotonicTimeNanos,
          sleep: (duration) =>
            Duration.toMillis(duration) === 37_000
              ? Deferred.succeed(sleeping, undefined).pipe(
                  Effect.andThen(clock.sleep(duration)),
                  Effect.onInterrupt(() =>
                    Deferred.succeed(cancelling, undefined).pipe(
                      Effect.andThen(Deferred.await(releaseCancellation)),
                    ),
                  ),
                )
              : clock.sleep(duration),
        };

        const context = yield* makeSchedulerLayer(ctx).pipe(
          Layer.build,
          Effect.provideService(Clock.Clock, blockingClock),
        );

        const processing = Context.get(context, Processing);
        processing.start();
        yield* Deferred.await(sleeping);
        yield* Deferred.await(claiming);
        const stopping = yield* processing.stop.pipe(Effect.forkChild);

        try {
          yield* Deferred.await(cancelling);

          if (restart) {
            processing.start();
          }

          const job = JobFactoryHelpers.processing({
            name: "email",
            claimedBy: ctx.options.schedulerInstanceId,
            claimId: "late-claim",
          });

          claim.resolve(job);
          yield* Deferred.await(handled);
          expect(handler).not.toHaveBeenCalled();
          expect(ctx.mockCollection.updateOne).toHaveBeenCalledWith(
            objectContainingMatcher({ _id: job._id, claimId: job.claimId }),
            objectContainingMatcher({
              $set: objectContainingMatcher({ status: JobStatus.PENDING }),
            }),
          );
          yield* Deferred.succeed(releaseCancellation, undefined);
          yield* Fiber.join(stopping);

          if (restart) {
            expect({
              running: ctx.admission.running,
              listeners: replacement.listenerCount("change"),
              closes: replacement.close.mock.calls.length,
            }).toStrictEqual({ running: true, listeners: 1, closes: 0 });
          }
        } finally {
          claim.resolve(null);
          workerCompletion.resolve();
          yield* Deferred.succeed(releaseCancellation, undefined);
          yield* Fiber.join(stopping);
          yield* processing.stop;
        }
      }),
  );

  effectIt.effect("retains native cleanup in the instance after its close waiter times out", () =>
    Effect.gen(function* retainNativeCleanup() {
      const ctx = createMockContext();
      const completion = Promise.withResolvers<Effect.Success<typeof Effect.void>>();
      const started = yield* Deferred.make<Effect.Success<typeof Effect.void>>();

      // oxlint-disable-next-line unicorn/prefer-event-target -- Native MongoDB cursors deliver Node EventEmitter callbacks.
      const stream = Object.assign(new EventEmitter(), {
        close: vi.fn<() => Promise<void>>(async () => {
          Deferred.doneUnsafe(started, Effect.void);
          await completion.promise;
        }),
      });

      ctx.mockCollection.watch.mockReturnValue(fromPartial<ChangeStream>(stream));
      const owner = yield* Scope.make();
      const context = yield* makeSchedulerLayer(ctx).pipe(Layer.buildWithScope(owner));
      const processing = Context.get(context, Processing);
      ctx.admission.stop();
      ctx.options.shutdownTimeout = 10;
      processing.start();
      let returned = false;

      const closing = yield* processing.stop.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            returned = true;
          }),
        ),
        Effect.forkChild,
      );

      let disposed = false;

      try {
        yield* Deferred.await(started);
        yield* TestClock.adjust(10);
        expect(returned).toBe(true);

        const disposing = yield* Scope.close(owner, Exit.void).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              disposed = true;
            }),
          ),
          Effect.forkChild,
        );

        yield* TestClock.adjust(10);
        expect({
          disposed,
          changeListeners: stream.listenerCount("change"),
          errorListeners: stream.listenerCount("error"),
        }).toStrictEqual({ disposed: false, changeListeners: 0, errorListeners: 1 });
        completion.resolve();
        yield* Fiber.join(disposing);
        expect({
          disposed,
          errorListeners: stream.listenerCount("error"),
          closes: stream.close.mock.calls.length,
        }).toStrictEqual({ disposed: true, errorListeners: 0, closes: 1 });
        expect(ctx.emit).toHaveBeenCalledWith("changestream:closed", undefined);
      } finally {
        completion.resolve();
        yield* Fiber.join(closing);
        yield* Scope.close(owner, Exit.void);
      }
    }),
  );

  effectIt.effect("owns notification scheduling without starting it during Layer acquisition", () =>
    Effect.gen(function* closeNotificationLayer() {
      const ctx = createMockContext();
      ctx.registerWorker("email", createWorker());
      const owner = yield* Scope.make();

      const context = yield* Layer.buildWithScope(makeSchedulerLayer(ctx), owner);

      const processing = Context.get(context, Processing);
      yield* TestClock.adjust(10_000);
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      processing.notifyRunnableJob("email");
      yield* Scope.close(owner, Exit.void);
      ctx.admission.stop();
      processing.start();
      processing.notifyRunnableJob("email");
      yield* TestClock.adjust(30_000);
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    }),
  );

  effectIt.effect(
    "keeps captured Worker observations current through replacement and release",
    () =>
      Effect.gen(function* liveWorkerObservations() {
        const ctx = createMockContext();
        ctx.options.instanceConcurrency = 1;
        ctx.mockCollection.aggregate.mockReturnValue(
          fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
            toArray: vi.fn<() => Promise<never[]>>().mockResolvedValue([]),
            close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          }),
        );

        const context = yield* makeSchedulerLayer(ctx).pipe(Layer.build);

        const reads = new JobQueryService(ctx);
        const readSummaries = Effect.promise(async () => await reads.getQueueViewSummaries());
        const admission = Context.get(context, WorkerAdmission);

        expect(yield* readSummaries).toStrictEqual([]);

        admission.register("work", () => {}, { concurrency: 2 });

        const release = admission.beginExecution(
          "work",
          JobFactoryHelpers.processing({ name: "work" }),
        );

        const active = yield* readSummaries;

        expect(active).toMatchObject([
          { worker: { concurrency: 2, activeCount: 1, paused: false } },
        ]);

        admission.register("work", () => {}, { replace: true, concurrency: 3 });
        admission.register("later", () => {});
        admission.pause("work");
        admission.stop();
        admission.start();
        expect({
          availableSlots: admission.availableSlots("later"),
          views: yield* readSummaries,
        }).toMatchObject({
          availableSlots: 0,
          views: [
            { name: "later", worker: { activeCount: 0, paused: false } },
            { name: "work", worker: { concurrency: 3, activeCount: 1, paused: true } },
          ],
        });

        release();

        const releaseLater = admission.beginExecution(
          "later",
          JobFactoryHelpers.processing({ name: "later" }),
        );

        release();

        const occupiedAfterRepeatedRelease = admission.availableSlots("work");

        releaseLater();
        expect({
          occupiedAfterRepeatedRelease,
          availableSlots: admission.availableSlots("work"),
          views: yield* readSummaries,
          previousSnapshot: active,
        }).toMatchObject({
          occupiedAfterRepeatedRelease: 0,
          availableSlots: 1,
          views: [
            { name: "later", worker: { activeCount: 0 } },
            { name: "work", worker: { concurrency: 3, activeCount: 0, paused: true } },
          ],
          previousSnapshot: [{ worker: { concurrency: 2, activeCount: 1, paused: false } }],
        });
      }).pipe(Effect.scoped),
  );

  effectIt.effect("keeps immediate Worker controls while the composed Layer awaits readiness", () =>
    Effect.gen(function* controlsDuringAcquisition() {
      const ctx = createMockContext();
      const acquiring = yield* Deferred.make<Effect.Success<typeof Effect.void>>();
      const ready: PromiseWithResolvers<void> = Promise.withResolvers();

      ctx.mockCollection.findOne.mockImplementation(async () => {
        Deferred.doneUnsafe(acquiring, Effect.void);
        await ready.promise;

        return null;
      });

      const build = yield* makeSchedulerLayer(ctx).pipe(Layer.build, Effect.forkChild);

      yield* Deferred.await(acquiring);
      ctx.admission.register("work", () => {}, { concurrency: 2 });
      ctx.admission.pause("work");
      ready.resolve();
      const context = yield* Fiber.join(build);
      const admission = Context.get(context, WorkerAdmission);
      expect(admission.processingState("work")).toMatchObject({
        paused: true,
        globallyPaused: false,
      });
      expect(admission.availableSlots("work")).toBe(2);
      admission.resume("work");
      expect(ctx.admission.isPaused("work")).toBe(false);
    }).pipe(Effect.scoped),
  );

  effectIt.effect("renews fresh admission records across replacement, drain and restart", () =>
    Effect.gen(function* renewLiveExecutions() {
      const ctx = createMockContext();
      ctx.options.instanceConcurrency = 1;
      ctx.mockCollection.updateMany.mockResolvedValue({
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
        upsertedCount: 0,
        upsertedId: null,
      });
      const context = yield* makeSchedulerLayer(ctx).pipe(Layer.build);

      const timers = yield* makeSchedulerMaintenance({
        ...ctx,
        ownership: Context.get(context, JobOwnership),
        activeClaimIds: () => ctx.admission.activeClaimIds(),
      });

      const admission = Context.get(context, WorkerAdmission);
      const earlier = yield* timers.start;
      admission.register("work", () => {});

      const releaseEarlier = admission.beginExecution(
        "work",
        JobFactoryHelpers.processing({ name: "work", claimId: "earlier" }),
      );

      yield* TestClock.adjust(1000);
      expect(renewals(ctx.mockCollection.updateMany)[0]?.[0]).toMatchObject({
        claimId: { $in: ["earlier"] },
        status: JobStatus.PROCESSING,
      });
      yield* earlier.beginDrain;
      admission.stop();
      admission.start();
      admission.register("work", () => {}, { replace: true });
      expect(admission.availableSlots("work")).toBe(0);
      const later = yield* timers.start;
      yield* later.beginDrain;
      yield* earlier.stop;
      yield* earlier.beginDrain;
      yield* TestClock.adjust(1000);
      expect(renewals(ctx.mockCollection.updateMany)[1]?.[0]).toMatchObject({
        claimId: { $in: ["earlier"] },
      });
      releaseEarlier();

      const releaseLater = admission.beginExecution(
        "work",
        JobFactoryHelpers.processing({ name: "work", claimId: "later" }),
      );

      releaseEarlier();
      yield* TestClock.adjust(1000);
      expect(renewals(ctx.mockCollection.updateMany)[2]?.[0]).toMatchObject({
        claimId: { $in: ["later"] },
      });
      releaseLater();
      yield* TestClock.adjust(1000);
      expect({
        renewals: renewals(ctx.mockCollection.updateMany).length,
        slots: admission.availableSlots("work"),
      }).toStrictEqual({ renewals: 3, slots: 1 });
      yield* later.stop;
    }).pipe(Effect.scoped),
  );

  effectIt.effect(
    "keeps started native maintenance writes owned by their initialized instance",
    () =>
      Effect.gen(function* awaitOwnedWrites() {
        const ctx = createMockContext();
        ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
        const deletion = Promise.withResolvers<{ acknowledged: boolean; deletedCount: number }>();
        ctx.mockCollection.deleteMany.mockReturnValueOnce(deletion.promise);
        const scope = yield* Scope.make();
        let closed = false;

        try {
          const context = yield* makeSchedulerLayer(ctx).pipe(Layer.build, Scope.provide(scope));

          const processing = Context.get(context, Processing);
          ctx.admission.stop();
          processing.start();
          yield* processing.stop;

          const closing = yield* Scope.close(scope, Exit.void).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                closed = true;
              }),
            ),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);
          expect(closed).toBe(false);

          const other = createMockContext();
          other.options.jobRetention = { completed: 60_000, interval: 1000 };
          other.mockCollection.deleteMany.mockResolvedValue({
            acknowledged: true,
            deletedCount: 0,
          });

          const otherContext = yield* makeSchedulerLayer(other).pipe(Layer.build);

          const otherProcessing = Context.get(otherContext, Processing);
          other.admission.stop();
          otherProcessing.start();
          yield* TestClock.adjust(1000);
          expect({
            first: ctx.mockCollection.deleteMany.mock.calls.length,
            other: other.mockCollection.deleteMany.mock.calls.length,
          }).toStrictEqual({ first: 1, other: 2 });
          deletion.resolve({ acknowledged: true, deletedCount: 1 });
          yield* Fiber.join(closing);
          yield* otherProcessing.stop;
          yield* TestClock.adjust(1000);
          expect({ closed, first: ctx.mockCollection.deleteMany.mock.calls.length }).toStrictEqual({
            closed: true,
            first: 1,
          });
        } finally {
          deletion.resolve({ acknowledged: true, deletedCount: 1 });
          yield* Scope.close(scope, Exit.void);
        }
      }).pipe(Effect.scoped),
  );

  effectIt.effect("releases maintenance schedules with their owning instance scope", () =>
    Effect.gen(function* releaseMaintenance() {
      const ctx = createMockContext();
      ctx.options.jobRetention = { completed: 60_000, interval: 1000 };
      let maintenanceWrites = 0;
      ctx.mockCollection.deleteMany.mockImplementation(async () => {
        maintenanceWrites += 1;

        return await Promise.resolve({ acknowledged: true, deletedCount: 0 });
      });

      yield* Effect.gen(function* startMaintenance() {
        const services = yield* makeSchedulerLayer(ctx).pipe(
          Layer.build,
          Effect.map((built) => Context.get(built, Processing)),
        );

        ctx.admission.stop();
        services.start();
        yield* TestClock.adjust(1000);
        expect(maintenanceWrites).toBe(2);
      }).pipe(Effect.scoped);

      yield* TestClock.adjust(3000);
      expect(maintenanceWrites).toBe(2);
    }),
  );
});
