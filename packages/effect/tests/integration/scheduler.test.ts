import { describe, expect, it } from "@effect/vitest";
import { defineJob, JobStatus } from "@monque/core";
import { MongoDBContainer } from "@testcontainers/mongodb";
import type { StartedMongoDBContainer } from "@testcontainers/mongodb";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { MongoClient, MongoNetworkError } from "mongodb";
import type { ClientSession, Db, ObjectId } from "mongodb";
import { afterAll, beforeAll, vi } from "vite-plus/test";
import { z } from "zod";

import { MonqueScheduler, withTransaction } from "@/index.js";

type Wrap = (cause: Error) => Error | { readonly _tag: "OrderFailure"; readonly cause: Error };

class MailFailure extends Data.TaggedError("MailFailure") {}

describe("scheduler with MongoDB", () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  let db: Db;
  let collections = 0;

  const newCollection = () => {
    collections += 1;

    return `jobs_${collections}`;
  };

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:8").start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
    }).connect();
    db = client.db("effect");
  });

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  it.live("shares intake, management and reads", () =>
    Effect.gen(function* manageJob() {
      const scheduler = yield* MonqueScheduler;
      const { _id } = yield* scheduler.enqueue("mail", { subject: "Hello" });
      const id = _id.toHexString();
      const cancelled = yield* scheduler.cancelJob(id);
      const refused = yield* Effect.flip(scheduler.retryJob(id, { status: JobStatus.FAILED }));
      const retried = yield* scheduler.retryJob(id);
      const stored = yield* scheduler.getJob<{ subject: string }>(id);
      const { jobs } = yield* scheduler.getJobsWithCursor();
      expect([cancelled?.status, retried?.status]).toStrictEqual([
        JobStatus.CANCELLED,
        JobStatus.PENDING,
      ]);
      expect(refused).toMatchObject({ _tag: "JobStateError", currentStatus: JobStatus.CANCELLED });
      expect(jobs).toStrictEqual([stored]);
    }).pipe(Effect.provide(MonqueScheduler.layer(db, { collectionName: newCollection() }))),
  );

  describe("a transaction", () => {
    it.live.each<{ label: string; wrap: Wrap }>([
      { label: "", wrap: (cause) => cause },
      {
        label: " that is the cause of another failure",
        wrap: (cause) => ({ _tag: "OrderFailure", cause }),
      },
    ])("runs again after a write conflict$label", ({ wrap }) =>
      Effect.gen(function* conflict() {
        const collectionName = newCollection();
        const scheduler = yield* MonqueScheduler.make(db, { collectionName });
        const options = { uniqueKey: "shared" };
        let attempts = 0;
        let competitor: ObjectId | undefined;

        const job = yield* withTransaction(
          client,
          Effect.fnUntraced(function* compete(session) {
            attempts += 1;
            // The first read sets the snapshot of the transaction.
            yield* Effect.promise(
              async () => await db.collection(collectionName).findOne({}, { session }),
            );
            competitor ??= (yield* scheduler.enqueue("mail", {}, options))._id;

            return yield* scheduler
              .enqueue("mail", {}, { ...options, session })
              .pipe(Effect.mapError(wrap));
          }),
        );

        expect({ attempts, id: job._id }).toStrictEqual({ attempts: 2, id: competitor });
      }),
    );

    it.live("runs again after a network error", () =>
      Effect.gen(function* networkFailure() {
        const networkError = new MongoNetworkError("Disconnected", { cause: new Error("Reset") });
        networkError.addErrorLabel("TransientTransactionError");
        let attempts = 0;

        yield* withTransaction(client, () => {
          attempts += 1;

          return attempts === 1 ? Effect.fail(networkError) : Effect.void;
        });

        expect(attempts).toBe(2);
      }),
    );

    it.live("does not run again after an interruption between two attempts", () =>
      Effect.gen(function* interruptedRetry() {
        const networkError = new MongoNetworkError("Disconnected");
        networkError.addErrorLabel("TransientTransactionError");
        const aborted = yield* Deferred.make<undefined>();
        const interrupted = Promise.withResolvers<undefined>();
        let attempts = 0;

        const transaction = yield* withTransaction(client, (session) => {
          attempts += 1;
          const abort = session.abortTransaction.bind(session);

          vi.spyOn(session, "abortTransaction").mockImplementation(async (options) => {
            await abort(options);
            Deferred.doneUnsafe(aborted, Effect.undefined);
            await interrupted.promise;
          });

          return Effect.fail(networkError);
        }).pipe(Effect.forkChild);

        yield* Deferred.await(aborted);

        const interruption = yield* Fiber.interrupt(transaction).pipe(
          Effect.forkChild({ startImmediately: true }),
        );

        interrupted.resolve(undefined);
        yield* Fiber.join(interruption);
        expect(attempts).toBe(1);
      }),
    );

    it.live("removes its jobs and keeps the error if the Effect fails", () =>
      Effect.gen(function* rollback() {
        const scheduler = yield* MonqueScheduler.make(db, { collectionName: newCollection() });

        const failure = yield* withTransaction(client, (session) =>
          scheduler
            .enqueue("mail", {}, { session })
            .pipe(Effect.andThen(Effect.fail(new MailFailure()))),
        ).pipe(Effect.flip);

        expect(failure).toBeInstanceOf(MailFailure);
        expect((yield* scheduler.getJobsWithCursor()).jobs).toStrictEqual([]);
      }),
    );

    it.live("keeps an error whose causes form a circle", () =>
      Effect.gen(function* circle() {
        const first = new Error("first");
        const second = new Error("second", { cause: first });
        first.cause = second;

        const failure = yield* withTransaction(client, () => Effect.fail(first)).pipe(Effect.flip);

        expect(failure).toBe(first);
      }),
    );

    it.live("aborts before its interruption ends", () =>
      Effect.gen(function* interruption() {
        const scheduler = yield* MonqueScheduler.make(db, { collectionName: newCollection() });
        const stored = yield* Deferred.make<ClientSession>();

        const transaction = yield* withTransaction(client, (session) =>
          scheduler
            .enqueue("mail", {}, { session })
            .pipe(Effect.andThen(Deferred.succeed(stored, session)), Effect.andThen(Effect.never)),
        ).pipe(Effect.forkChild);

        const session = yield* Deferred.await(stored);
        yield* Fiber.interrupt(transaction);
        expect([session.inTransaction(), session.hasEnded]).toStrictEqual([false, true]);
        expect((yield* scheduler.getJobsWithCursor()).jobs).toStrictEqual([]);
      }),
    );
  });

  it.live("types the payloads of a defined job", () =>
    Effect.gen(function* definedJob() {
      const resize = defineJob("resize", {
        schema: z.object({ width: z.string().transform(Number) }),
      });

      const scheduler = yield* MonqueScheduler.make(db, { collectionName: newCollection() });
      const widths = yield* Queue.unbounded<number>();
      yield* scheduler.register(resize, ({ data }) => Queue.offer(widths, data.width));
      yield* scheduler.now(resize, { width: "1" });
      yield* scheduler.enqueue(resize, { width: "1" });
      yield* scheduler.enqueueMany([{ job: resize, data: { width: "1" } }]);
      const { _id } = yield* scheduler.schedule("@yearly", resize, { width: "1" });
      yield* scheduler.rescheduleJob(_id.toHexString(), new Date());
      yield* scheduler.start;
      expect(yield* Queue.takeN(widths, 4)).toStrictEqual([1, 1, 1, 1]);

      // @ts-expect-error -- The schema expects a string.
      const wrong = scheduler.now(resize, { width: 1 });
      expect(Effect.isEffect(wrong)).toBe(true);
      const text = defineJob<string>("text");
      // @ts-expect-error -- The definition owns the schema.
      const twice = scheduler.register(text, () => Effect.void, { schema: z.string() });
      expect(Effect.isEffect(twice)).toBe(true);
    }),
  );

  it.effect("plans a retry with the clock and the random values of Effect", () =>
    Effect.gen(function* retryDeadline() {
      const start = Date.UTC(2026, 0, 1);
      yield* TestClock.setTime(start);
      const failed = yield* Deferred.make<Date>();

      const scheduler = yield* MonqueScheduler.make(db, {
        collectionName: newCollection(),
        baseRetryInterval: 1000,
        maxBackoffDelay: 1000,
      });

      yield* scheduler.events.pipe(
        Stream.runForEach((event) =>
          event._tag === "job:fail"
            ? Deferred.succeed(failed, event.payload.job.nextRunAt)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* scheduler.register("mail", () => new MailFailure());
      yield* scheduler.now("mail", {});
      yield* scheduler.start;
      expect(yield* Deferred.await(failed)).toStrictEqual(new Date(start + 875));
    }).pipe(
      Effect.provideService(Random.Random, {
        nextDoubleUnsafe: () => 0.25,
        nextIntUnsafe: () => 0,
      }),
    ),
  );

  it.live("stores the failure of a worker that its scope interrupted", () =>
    Effect.gen(function* scopeShutdown() {
      const collectionName = newCollection();
      const started = yield* Deferred.make<undefined>();
      let finalized = false;

      const { _id } = yield* Effect.gen(function* closeWhileRunning() {
        const scheduler = yield* MonqueScheduler;
        yield* scheduler.register("work", () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.ensuring(
              Effect.sync(() => {
                finalized = true;
              }),
            ),
          ),
        );
        const pending = yield* scheduler.now("work", {});
        yield* scheduler.start;
        yield* Deferred.await(started);

        return pending;
      }).pipe(Effect.provide(MonqueScheduler.layer(db, { collectionName, shutdownTimeout: 0 })));

      expect(finalized).toBe(true);
      const observer = yield* MonqueScheduler.make(db, { collectionName });
      expect(yield* observer.getJob(_id)).toMatchObject({
        status: JobStatus.PENDING,
        failCount: 1,
      });
    }),
  );
});
