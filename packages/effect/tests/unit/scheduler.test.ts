import { describe, expect, it } from "@effect/vitest";
import {
  ConnectionError,
  InvalidCronError,
  Monque,
  NonRetryableError,
  SchedulerStateError,
  ShutdownTimeoutError,
} from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { ObjectId } from "mongodb";
import type { ClientSession, Collection, Db } from "mongodb";
import { vi } from "vite-plus/test";

import { MonqueScheduler } from "@/index.js";
import type { MonqueEvent } from "@/index.js";
import { toMonqueClock } from "@/time.js";
import { claimOnce, fakeCollection, fakeDb, processingJob } from "@tests/setup/fake-db.js";

const jobId = "000000000000000000000001";

/** The longest delay that core asks a clock for. */
const MAX_DELAY = 2_147_483_647;

const Milliseconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_DELAY }));

const observe = (scheduler: MonqueScheduler["Service"], onEvent: (event: MonqueEvent) => void) =>
  scheduler.events.pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        onEvent(event);
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

const startFailure = (scheduler: MonqueScheduler["Service"]) =>
  Effect.flip(scheduler.start).pipe(Effect.map(({ message }) => message));

/** Interrupt an Effect at its nth yield point. Returns whether it reached that point. */
const interruptAt = Effect.fnUntraced(function* interruptAt<A, E>(
  effect: Effect.Effect<A, E>,
  target: number,
) {
  let steps = 0;
  const interrupting = new Scheduler.MixedScheduler();

  interrupting.shouldYield = (fiber) => {
    steps += 1;

    if (steps !== target) {
      return false;
    }

    queueMicrotask(() => {
      fiber.interruptUnsafe();
    });

    return true;
  };

  yield* effect.pipe(
    Effect.provideService(Scheduler.Scheduler, interrupting),
    Effect.forkChild,
    Effect.flatMap(Fiber.await),
  );

  return steps >= target;
});

/** Run a check for each yield point until the check does not reach its point. */
const atEveryYieldPoint = <E>(check: (target: number) => Effect.Effect<boolean, E, Scope.Scope>) =>
  Effect.gen(function* checkYieldPoints() {
    let target = 1;

    while (yield* Effect.scoped(check(target))) {
      target += 1;
    }

    expect(target).toBeGreaterThan(1);
  });

class Mailer extends Context.Service<Mailer, { send: Effect.Effect<void> }>()("test/Mailer") {}

describe("lifecycle", () => {
  it.effect("reads while its scope is open and refuses work after", () =>
    Effect.gen(function* producerScope() {
      const scheduler = yield* Effect.gen(function* readJob() {
        const service = yield* MonqueScheduler;
        expect(yield* service.getJob(jobId)).toBeNull();

        return service;
      }).pipe(Effect.provide(MonqueScheduler.layer(fakeDb(), { skipIndexCreation: true })));

      expect(yield* Effect.flip(scheduler.enqueue("mail", {}))).toBeInstanceOf(SchedulerStateError);
    }),
  );

  it.effect("runs setup before processing starts", () =>
    Effect.gen(function* orderedSetup() {
      const instances: MonqueScheduler["Service"][] = [];

      const layer = MonqueScheduler.layer(
        fakeDb(),
        { skipIndexCreation: true },
        Effect.fnUntraced(function* setup(scheduler) {
          instances.push(scheduler);
          expect(yield* scheduler.isRunning).toBe(false);
          yield* scheduler.register("mail", () => Effect.void);
        }),
      );

      const scheduler = yield* MonqueScheduler.pipe(
        Effect.tap(
          Effect.fnUntraced(function* inspectStartedService(service) {
            expect(service).toBe(instances[0]);
            expect(yield* service.isRunning).toBe(true);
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
      const acquired = yield* Deferred.make<MonqueScheduler["Service"]>();

      const layer = MonqueScheduler.layer(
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

      expect(yield* MonqueScheduler.pipe(Effect.provide(layer), Effect.flip)).toBe(failure);
      expect(actions).toStrictEqual(["acquire", "release"]);
      expect(yield* startFailure(yield* Deferred.await(acquired))).toContain("disposed");
    }),
  );

  it.effect("disposes the scheduler when setup is interrupted", () =>
    Effect.gen(function* interruptedSetup() {
      const acquired = yield* Deferred.make<MonqueScheduler["Service"]>();

      const layer = MonqueScheduler.layer(fakeDb(), { skipIndexCreation: true }, (scheduler) =>
        Deferred.succeed(acquired, scheduler).pipe(Effect.andThen(Effect.never)),
      );

      const fiber = yield* MonqueScheduler.pipe(Effect.provide(layer), Effect.forkChild);
      const scheduler = yield* Deferred.await(acquired);
      yield* Fiber.interrupt(fiber);
      expect(yield* startFailure(scheduler)).toContain("disposed");
    }),
  );

  it.effect("keeps setup resources open until worker finalizers finish", () =>
    Effect.gen(function* setupResourceLifetime() {
      const started = yield* Deferred.make<undefined>();
      const actions: string[] = [];

      const layer = MonqueScheduler.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1, shutdownTimeout: 0 },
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

      yield* MonqueScheduler.pipe(Effect.andThen(Deferred.await(started)), Effect.provide(layer));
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

      const layer = MonqueScheduler.layer(db, { skipIndexCreation: true });
      const failure = yield* MonqueScheduler.pipe(Effect.provide(layer), Effect.flip);
      expect(failure).toBeInstanceOf(ConnectionError);
      expect(failure.cause).toBe(problem);

      const job = yield* MonqueScheduler.use((scheduler) => scheduler.getJob(jobId)).pipe(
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

      const scheduler = yield* MonqueScheduler.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1, shutdownTimeout: 1000 },
      );

      yield* observe(scheduler, (event) => {
        if (
          event._tag === "scheduler:error" &&
          event.payload.error instanceof ShutdownTimeoutError
        ) {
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

      const scheduler = yield* MonqueScheduler.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1, shutdownTimeout: 1000 },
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

  it("does not keep the process running for the heartbeats of a worker after stop", async () => {
    const heartbeatInterval = 12_345;
    const heartbeats: NodeJS.Timeout[] = [];
    const startTimer = globalThis.setTimeout;

    vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, delay) => {
      const timer = startTimer(callback, delay);

      // The delay is a difference of two fractional times, so it is not always exact.
      if (Math.round(delay ?? 0) === heartbeatInterval) {
        heartbeats.push(timer);
      }

      return timer;
    });

    const started = Promise.withResolvers<undefined>();
    const claims = claimOnce(processingJob("mail"));

    const runtime = ManagedRuntime.make(
      MonqueScheduler.layer(fakeDb({ findOneAndUpdate: claims }), {
        skipIndexCreation: true,
        defaultWorkerConcurrency: 1,
        shutdownTimeout: 0,
        leaseDuration: 10 * heartbeatInterval,
      }),
    );

    const scheduler = await runtime.runPromise(MonqueScheduler);
    runtime.runSync(
      scheduler.register("mail", () =>
        Effect.sync(() => {
          started.resolve(undefined);
        }).pipe(Effect.andThen(Effect.never)),
      ),
    );
    await runtime.runPromise(scheduler.start);
    await started.promise;
    await runtime.runPromise(scheduler.stop);

    expect(heartbeats.map((timer) => timer.hasRef())).toStrictEqual([false]);
    await runtime.dispose();
  });

  it("lets timers run between the steps of a worker that a synchronous Effect registered", async () => {
    const observed = Promise.withResolvers<boolean>();

    const runtime = ManagedRuntime.make(
      MonqueScheduler.layer(fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }), {
        skipIndexCreation: true,
        defaultWorkerConcurrency: 1,
      }),
    );

    const scheduler = await runtime.runPromise(MonqueScheduler);
    runtime.runSync(
      scheduler.register(
        "mail",
        Effect.fnUntraced(function* yieldToTimers() {
          let ran = false;
          setImmediate(() => {
            ran = true;
          });

          for (let step = 0; step < 10; step += 1) {
            yield* Effect.yieldNow;
          }

          observed.resolve(ran);
        }),
      ),
    );
    await runtime.runPromise(scheduler.start);
    await expect(observed.promise).resolves.toBe(true);
    await runtime.dispose();
  });

  it.effect("uses application services, the test clock and one scope per attempt", () =>
    Effect.gen(function* workerResources() {
      const started = yield* Deferred.make<undefined>();
      const completed = yield* Deferred.make<undefined>();
      const actions: string[] = [];
      const record = (action: string) => Effect.sync(() => actions.push(action));

      const layer = MonqueScheduler.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1 },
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
    {
      outcome: "failure during an interruption",
      work: Effect.failCause(Cause.combine(Cause.interrupt(), Cause.fail(typed))),
      error: typed,
    },
    { outcome: "defect", work: Effect.die(defect), error: defect },
    {
      outcome: "interruption",
      work: Effect.interrupt,
      error: new DOMException("Worker interrupted", "AbortError"),
    },
  ])("reports the original error of a $outcome", ({ work, error }) =>
    Effect.gen(function* workerFailure() {
      const failed = yield* Deferred.make<Error>();

      const scheduler = yield* MonqueScheduler.make(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1 },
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
  it.effect("does not warn about a memory leak when many readers run", () =>
    Effect.gen(function* manyReaders() {
      const warnings = vi.spyOn(process, "emitWarning");
      const scheduler = yield* MonqueScheduler.make(fakeDb(), { skipIndexCreation: true });
      yield* Effect.replicateEffect(
        observe(scheduler, () => {}),
        30,
      );
      expect(warnings).not.toHaveBeenCalled();
    }),
  );

  it.effect("lets a setup reader handle the events of the shutdown", () =>
    Effect.gen(function* lastEvents() {
      const started = yield* Deferred.make<undefined>();
      const seen: string[] = [];

      const layer = MonqueScheduler.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, defaultWorkerConcurrency: 1, shutdownTimeout: 1000 },
        Effect.fnUntraced(function* setup(scheduler) {
          yield* scheduler.events.pipe(
            Stream.filter(({ _tag }) => !_tag.startsWith("changestream:")),
            Stream.runForEach((event) =>
              Effect.sleep(100).pipe(Effect.andThen(Effect.sync(() => seen.push(event._tag)))),
            ),
            Effect.forkScoped({ startImmediately: true }),
          );
          yield* scheduler.register("mail", () =>
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
          );
        }),
      );

      // SIGTERM interrupts the application, so its scope closes in an interrupted fiber.
      const application = yield* Effect.never.pipe(Effect.provide(layer), Effect.forkChild);
      yield* Deferred.await(started);
      const closing = yield* Fiber.interrupt(application).pipe(Effect.forkChild);
      yield* TestClock.adjust(1000);
      yield* TestClock.adjust(1000);
      yield* Fiber.join(closing);
      expect(seen).toStrictEqual(["job:start", "scheduler:error", "job:fail"]);
    }),
  );

  it.effect("stops waiting for a blocked reader after the shutdown timeout", () =>
    Effect.gen(function* blockedReader() {
      const reading = yield* Deferred.make<undefined>();

      const layer = MonqueScheduler.layer(
        fakeDb({ findOneAndUpdate: claimOnce(processingJob("mail")) }),
        { skipIndexCreation: true, shutdownTimeout: 1000 },
        Effect.fnUntraced(function* setup(scheduler) {
          yield* scheduler.events.pipe(
            Stream.runForEach(() =>
              Deferred.succeed(reading, undefined).pipe(Effect.andThen(Effect.never)),
            ),
            Effect.forkScoped({ startImmediately: true }),
          );
          yield* scheduler.register("mail", () => Effect.void);
        }),
      );

      const application = yield* Deferred.await(reading).pipe(
        Effect.provide(layer),
        Effect.forkChild,
      );

      yield* Deferred.await(reading);
      yield* TestClock.adjust(999);
      expect(application.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      yield* Fiber.join(application);
    }),
  );

  it.effect("ends only with a disposal that its interruption did not prevent", () =>
    atEveryYieldPoint(
      Effect.fnUntraced(function* interruptedDisposal(target) {
        const disposals = vi.spyOn(Monque.prototype, "dispose").mockClear();
        const scheduler = yield* MonqueScheduler.make(fakeDb(), { skipIndexCreation: true });
        const reached = yield* interruptAt(scheduler.dispose, target);

        const reader = yield* scheduler.events.pipe(
          Stream.runDrain,
          Effect.forkScoped({ startImmediately: true }),
        );

        yield* Effect.yieldNow;
        expect(reader.pollUnsafe() !== undefined).toBe(disposals.mock.calls.length > 0);

        return reached;
      }),
    ),
  );

  it.effect("delivers events to every reader and ends after disposal", () =>
    Effect.gen(function* readEvents() {
      const job = processingJob("mail");

      const scheduler = yield* MonqueScheduler.make(
        fakeDb({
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
      const scheduler = yield* MonqueScheduler.make(fakeDb(), { skipIndexCreation: true });

      const expression = yield* scheduler
        .schedule("mail", {}, { cron: "bad cron", uniqueKey: "mail" })
        .pipe(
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

      const scheduler = yield* MonqueScheduler.make(fakeDb({ insertOne }), {
        skipIndexCreation: true,
      });

      const session = fromPartial<ClientSession>({ inTransaction: () => true });
      const failure = yield* Effect.flip(scheduler.enqueue("mail", {}, { session }));
      expect(failure).toBeInstanceOf(ConnectionError);
      expect(failure.cause).toBe(problem);
    }),
  );

  it.effect("finishes a started write before interruption and disposal finish", () =>
    Effect.gen(function* interruptedWrite() {
      const started = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const actions: string[] = [];

      const scheduler = yield* MonqueScheduler.make(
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

      const write = yield* scheduler.enqueue("mail", {}).pipe(Effect.forkChild);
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

  it.effect("disposes after an interrupted read", () =>
    atEveryYieldPoint(
      Effect.fnUntraced(function* interruptedRead(target) {
        const scheduler = yield* MonqueScheduler.make(fakeDb(), { skipIndexCreation: true });
        const reached = yield* interruptAt(scheduler.getJob(jobId), target);
        yield* scheduler.dispose;
        expect(yield* startFailure(scheduler)).toContain("disposed");

        return reached;
      }),
    ),
  );
});

describe("time", () => {
  it.effect.prop(
    "runs each timer once and at its time, unless it is cancelled before",
    {
      timers: Schema.Array(Schema.Struct({ delay: Milliseconds, cancelled: Schema.Boolean })),
      cancelAt: Milliseconds,
    },
    ({ timers, cancelAt }) =>
      Effect.gen(function* advanceTimers() {
        const clock = toMonqueClock(yield* Clock.Clock);
        const start = clock.monotonicNow();

        const running = timers.map(({ delay, cancelled }) => {
          const runs: number[] = [];

          const cancel = clock.setTimer(() => {
            runs.push(clock.monotonicNow() - start);
          }, delay);

          return { delay, runs, cancelled, cancel };
        });

        yield* TestClock.adjust(cancelAt);

        for (const { cancelled, cancel } of running) {
          if (cancelled) {
            cancel();
          }
        }

        yield* TestClock.adjust(MAX_DELAY);
        expect(running.map(({ runs }) => runs)).toStrictEqual(
          timers.map(({ delay, cancelled }) => (cancelled && delay > cancelAt ? [] : [delay])),
        );
      }),
    { arbitrary: { seed: 42 } },
  );

  it("reports a failing timer to the process", async () => {
    const microtasks = vi.spyOn(globalThis, "queueMicrotask").mockReturnValue(undefined);
    const problem = new Error("timer failed");

    const failing = vi.fn<() => void>(() => {
      throw problem;
    });

    toMonqueClock(Effect.runSync(Clock.Clock)).setTimer(failing, 0);
    await vi.waitFor(() => {
      expect(failing).toHaveBeenCalledOnce();
    });
    const report = microtasks.mock.lastCall?.[0];
    microtasks.mockRestore();
    expect(report).toThrow(problem);
  });
});
