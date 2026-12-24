import { describe, expect, it } from "@effect/vitest";
import {
  ConnectionError,
  InvalidCronError,
  Monque,
  NonRetryableError,
  ShutdownTimeoutError,
} from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { ObjectId } from "mongodb";
import type { ClientSession, Collection, Db } from "mongodb";
import { vi } from "vite-plus/test";

import { MonqueEffect } from "@/index.js";
import type { MonqueEvent, MonqueScheduler } from "@/index.js";
import { claimOnce, fakeCollection, fakeDb, processingJob } from "@tests/setup/fake-db.js";

const jobId = "000000000000000000000001";

const observe = (scheduler: MonqueScheduler, onEvent: (event: MonqueEvent) => void) =>
  scheduler.events.pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        onEvent(event);
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

const startFailure = (scheduler: MonqueScheduler) =>
  Effect.flip(scheduler.start).pipe(Effect.map(({ message }) => message));

class Mailer extends Context.Service<Mailer, { send: Effect.Effect<void> }>()("test/Mailer") {}

describe("lifecycle", () => {
  it.effect("reads while its scope is open and refuses work after", () =>
    Effect.gen(function* producerScope() {
      const scheduler = yield* Effect.gen(function* readJob() {
        const service = yield* MonqueEffect;
        expect(yield* service.getJob(jobId)).toBeNull();

        return service;
      }).pipe(Effect.provide(MonqueEffect.layer(fakeDb(), { skipIndexCreation: true })));

      expect(yield* Effect.flip(scheduler.now("mail", {}))).toBeInstanceOf(ConnectionError);
    }),
  );

  it.effect("runs setup before processing starts", () =>
    Effect.gen(function* orderedSetup() {
      const instances: MonqueScheduler[] = [];

      const layer = MonqueEffect.layer(
        fakeDb(),
        { skipIndexCreation: true },
        Effect.fnUntraced(function* setup(scheduler) {
          instances.push(scheduler);
          expect(yield* scheduler.isHealthy).toBe(false);
          yield* scheduler.register("mail", () => Effect.void);
        }),
      );

      const scheduler = yield* MonqueEffect.pipe(
        Effect.tap(
          Effect.fnUntraced(function* inspectStartedService(service) {
            expect(service).toBe(instances[0]);
            expect(yield* service.isHealthy).toBe(true);
          }),
        ),
        Effect.provide(layer),
      );

      expect(yield* startFailure(scheduler)).toContain("disposed");
    }),
  );

  it.effect("releases setup resources and the scheduler when setup fails", () =>
    Effect.gen(function* failedSetup() {
      const SetupFailure = Data.TaggedError("SetupFailure");
      const failure = new SetupFailure(undefined);
      const actions: string[] = [];
      const acquired = yield* Deferred.make<MonqueScheduler>();

      const layer = MonqueEffect.layer(
        fakeDb(),
        { skipIndexCreation: true },
        Effect.fnUntraced(function* setup(scheduler) {
          yield* Deferred.succeed(acquired, scheduler);
          yield* Effect.acquireRelease(
            Effect.sync(() => actions.push("acquire")),
            () => Effect.sync(() => actions.push("release")),
          );

          return yield* failure;
        }),
      );

      expect(yield* MonqueEffect.pipe(Effect.provide(layer), Effect.flip)).toBe(failure);
      expect(actions).toStrictEqual(["acquire", "release"]);
      expect(yield* startFailure(yield* Deferred.await(acquired))).toContain("disposed");
    }),
  );

  it.effect("disposes the scheduler when setup is interrupted", () =>
    Effect.gen(function* interruptedSetup() {
      const acquired = yield* Deferred.make<MonqueScheduler>();

      const layer = MonqueEffect.layer(fakeDb(), { skipIndexCreation: true }, (scheduler) =>
        Deferred.succeed(acquired, scheduler).pipe(Effect.andThen(Effect.never)),
      );

      const fiber = yield* MonqueEffect.pipe(Effect.provide(layer), Effect.forkChild);
      const scheduler = yield* Deferred.await(acquired);
      yield* Fiber.interrupt(fiber);
      expect(yield* startFailure(scheduler)).toContain("disposed");
    }),
  );

  it.effect("keeps setup resources open until worker finalizers finish", () =>
    Effect.gen(function* setupResourceLifetime() {
      const started = yield* Deferred.make<undefined>();
      const actions: string[] = [];

      const layer = MonqueEffect.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, workerConcurrency: 1, shutdownTimeout: 0 },
        Effect.fnUntraced(function* setup(scheduler) {
          yield* Effect.addFinalizer(() => Effect.sync(() => actions.push("setup released")));
          yield* scheduler.register("mail", () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.ensuring(Effect.sync(() => actions.push("worker released"))),
            ),
          );
        }),
      );

      yield* MonqueEffect.pipe(Effect.andThen(Deferred.await(started)), Effect.provide(layer));
      expect(actions).toStrictEqual(["worker released", "setup released"]);
    }),
  );

  it.effect("recovers a failed acquisition without closing the database", () =>
    Effect.gen(function* acquisitionFailure() {
      const problem = new Error("database unavailable");

      const db = fromPartial<Db>({
        collection: vi
          .fn<() => Collection>()
          .mockReturnValue(fakeCollection())
          .mockImplementationOnce(() => {
            throw problem;
          }),
      });

      const layer = MonqueEffect.layer(db, { skipIndexCreation: true });
      const failure = yield* MonqueEffect.pipe(Effect.provide(layer), Effect.flip);
      expect(failure).toBeInstanceOf(ConnectionError);
      expect(failure.cause).toBe(problem);

      const job = yield* MonqueEffect.use((scheduler) => scheduler.getJob(jobId)).pipe(
        Effect.provide(layer),
      );

      expect(job).toBeNull();
    }),
  );
});

describe("workers", () => {
  it.effect("interrupts a running worker only after the shutdown timeout", () =>
    Effect.gen(function* disposalDeadline() {
      const started = yield* Deferred.make<undefined>();
      const timeouts: ShutdownTimeoutError[] = [];
      let finalized = false;

      const scheduler = yield* MonqueEffect.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, workerConcurrency: 1, shutdownTimeout: 1000 },
      );

      yield* observe(scheduler, (event) => {
        if (event._tag === "job:error" && event.payload.error instanceof ShutdownTimeoutError) {
          timeouts.push(event.payload.error);
        }
      });
      yield* scheduler.register("mail", () =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(
            Effect.sync(() => {
              finalized = true;
            }),
          ),
        ),
      );
      yield* scheduler.start;
      yield* Deferred.await(started);
      const disposal = yield* scheduler.dispose.pipe(Effect.forkChild);
      yield* TestClock.adjust(999);
      expect({ timeouts: timeouts.length, finalized }).toStrictEqual({
        timeouts: 0,
        finalized: false,
      });
      yield* TestClock.adjust(1);
      yield* Fiber.join(disposal);
      yield* Effect.yieldNow;
      expect({ timeouts: timeouts.length, finalized }).toStrictEqual({
        timeouts: 1,
        finalized: true,
      });
    }),
  );

  it.effect("waits for a running stop before disposal interrupts workers", () =>
    Effect.gen(function* disposeDuringStop() {
      const started = yield* Deferred.make<undefined>();
      const release = yield* Deferred.make<undefined>();
      const outcomes: string[] = [];

      const scheduler = yield* MonqueEffect.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, workerConcurrency: 1, shutdownTimeout: 1000 },
      );

      yield* scheduler.register("mail", () =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.onExit((exit) => Effect.sync(() => outcomes.push(exit._tag))),
        ),
      );
      yield* scheduler.start;
      yield* Deferred.await(started);
      const stopping = yield* scheduler.stop.pipe(Effect.forkChild);
      const disposal = yield* scheduler.dispose.pipe(Effect.forkChild);
      yield* TestClock.adjust(999);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.joinAll([stopping, disposal]);
      expect(outcomes).toStrictEqual(["Success"]);
    }),
  );

  it.effect("uses application services, the test clock and one scope per attempt", () =>
    Effect.gen(function* workerResources() {
      const started = yield* Deferred.make<undefined>();
      const completed = yield* Deferred.make<undefined>();
      const actions: string[] = [];
      const record = (action: string) => Effect.sync(() => actions.push(action));

      const layer = MonqueEffect.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, workerConcurrency: 1 },
        Effect.fnUntraced(function* setup(scheduler) {
          yield* observe(scheduler, (event) => {
            if (event._tag === "job:complete") {
              Deferred.doneUnsafe(completed, Effect.undefined);
            }
          });
          yield* scheduler.register(
            "mail",
            Effect.fnUntraced(function* sendMail() {
              const mailer = yield* Mailer;
              yield* Effect.acquireRelease(record("acquire"), () => record("release"));
              yield* Deferred.succeed(started, undefined);
              yield* Effect.sleep(1000);
              yield* mailer.send;
            }),
          );
        }),
      ).pipe(
        Layer.provide(
          Layer.succeed(Mailer, {
            send: Effect.asVoid(record("send")),
          }),
        ),
      );

      yield* Effect.gen(function* passTime() {
        yield* Deferred.await(started);
        expect(actions).toStrictEqual(["acquire"]);
        yield* TestClock.adjust(1000);
        yield* Deferred.await(completed);
        expect(actions).toStrictEqual(["acquire", "send", "release"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  const typed = new NonRetryableError("typed");
  const defect = new Error("defect");

  it.effect.each([
    { outcome: "typed failure", work: Effect.fail(typed), error: typed },
    { outcome: "defect", work: Effect.die(defect), error: defect },
    {
      outcome: "interruption",
      work: Effect.interrupt,
      error: new DOMException("Worker interrupted", "AbortError"),
    },
  ])("reports the original error of a $outcome", ({ work, error }) =>
    Effect.gen(function* workerFailure() {
      const failed = yield* Deferred.make<Error>();

      const scheduler = yield* MonqueEffect.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, workerConcurrency: 1 },
      );

      yield* observe(scheduler, (event) => {
        if (event._tag === "job:fail") {
          Deferred.doneUnsafe(failed, Effect.succeed(event.payload.error));
        }
      });
      yield* scheduler.register("mail", () => work);
      yield* scheduler.start;
      const reported = yield* Deferred.await(failed);
      expect(reported).toStrictEqual(error);
      expect(reported.name).toBe(error.name);
    }),
  );
});

describe("events", () => {
  it.effect("stops listening when a reader stops", () =>
    Effect.gen(function* stopReading() {
      const added = vi.spyOn(Monque.prototype, "on");
      const removed = vi.spyOn(Monque.prototype, "off");
      const scheduler = yield* MonqueEffect.make(fakeDb(), { skipIndexCreation: true });
      yield* scheduler.events.pipe(Stream.take(1), Stream.runDrain, Effect.timeoutOption(0));
      expect(added.mock.calls.length).toBeGreaterThan(0);
      expect(removed.mock.calls).toStrictEqual(added.mock.calls);
    }),
  );

  it.effect("delivers events to every reader and ends after disposal", () =>
    Effect.gen(function* readEvents() {
      const job = processingJob("mail");

      const scheduler = yield* MonqueEffect.make(
        fakeDb({
          findOne: vi.fn<Collection["findOne"]>().mockResolvedValue(null),
          findOneAndUpdate: vi
            .fn<Collection["findOneAndUpdate"]>()
            .mockResolvedValue({ ...job, status: "cancelled" }),
        }),
        { skipIndexCreation: true },
      );

      const read = scheduler.events.pipe(
        Stream.runCollect,
        Effect.forkScoped({ startImmediately: true }),
      );

      const readers = [yield* read, yield* read];
      yield* scheduler.cancelJob(jobId);
      yield* scheduler.dispose;
      const events = yield* Fiber.joinAll(readers);
      expect(events).toMatchObject([[{ _tag: "job:cancelled" }], [{ _tag: "job:cancelled" }]]);
      expect(yield* Stream.runCollect(scheduler.events)).toStrictEqual([]);
    }),
  );
});

describe("operations", () => {
  it.effect("returns an invalid schedule as a tagged error", () =>
    Effect.gen(function* recoverSchedule() {
      const scheduler = yield* MonqueEffect.make(fakeDb(), { skipIndexCreation: true });

      const expression = yield* scheduler.schedule("bad cron", "mail", {}).pipe(
        Effect.catchTag("InvalidCronError", (error) => {
          expect(error).toBeInstanceOf(InvalidCronError);
          expect(error.cause).toBeInstanceOf(Error);

          return Effect.succeed(error.expression);
        }),
      );

      expect(expression).toBe("bad cron");
    }),
  );

  it.effect("keeps a driver error as the cause", () =>
    Effect.gen(function* driverFailure() {
      const problem = new Error("write failed");
      const insertOne = vi.fn<Collection["insertOne"]>().mockRejectedValue(problem);

      const scheduler = yield* MonqueEffect.make(fakeDb({ insertOne }), {
        skipIndexCreation: true,
      });

      const session = fromPartial<ClientSession>({ inTransaction: () => true });
      const failure = yield* Effect.flip(scheduler.now("mail", {}, { session }));
      expect(failure).toBeInstanceOf(ConnectionError);
      expect(failure.cause).toBe(problem);
    }),
  );

  it.effect("finishes a started write before interruption and disposal finish", () =>
    Effect.gen(function* interruptedWrite() {
      const started = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const actions: string[] = [];

      const scheduler = yield* MonqueEffect.make(
        fakeDb({
          insertOne: async () => {
            started.resolve(undefined);
            await release.promise;
            actions.push("written");

            return { acknowledged: true, insertedId: new ObjectId() };
          },
        }),
        { skipIndexCreation: true },
      );

      const write = yield* scheduler.now("mail", {}).pipe(Effect.forkChild);
      yield* Effect.promise(async () => {
        await started.promise;
      });

      const interrupting = yield* Fiber.interrupt(write).pipe(
        Effect.andThen(Effect.sync(() => actions.push("interrupted"))),
        Effect.forkChild,
      );

      const disposal = yield* scheduler.dispose.pipe(
        Effect.andThen(Effect.sync(() => actions.push("disposed"))),
        Effect.forkChild,
      );

      yield* Effect.yieldNow;
      expect(actions).toStrictEqual([]);
      release.resolve(undefined);
      yield* Fiber.joinAll([interrupting, disposal]);
      expect(actions[0]).toBe("written");
      expect(actions).toHaveLength(3);
    }),
  );

  it.effect.each(Array.from({ length: 12 }, (_, index) => index + 1))(
    "disposes after a read is interrupted at yield point %i",
    (target) =>
      Effect.gen(function* interruptedRead() {
        const scheduler = yield* MonqueEffect.make(fakeDb(), { skipIndexCreation: true });
        let steps = 0;
        const interrupting = new Scheduler.MixedScheduler();

        interrupting.shouldYield = (fiber) => {
          steps += 1;

          if (steps === target) {
            queueMicrotask(() => {
              fiber.interruptUnsafe();
            });

            return true;
          }

          return false;
        };

        yield* scheduler
          .getJob(jobId)
          .pipe(
            Effect.provideService(Scheduler.Scheduler, interrupting),
            Effect.forkChild,
            Effect.flatMap(Fiber.await),
          );
        expect(steps).toBeGreaterThan(0);
        yield* scheduler.dispose;
        expect(yield* startFailure(scheduler)).toContain("disposed");
      }),
  );
});
