import { describe, expect, it } from "@effect/vitest";
import { defineJob, JobStatus } from "@monque/core";
import { MongoDBContainer } from "@testcontainers/mongodb";
import type { StartedMongoDBContainer } from "@testcontainers/mongodb";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, beforeAll } from "vite-plus/test";
import { z } from "zod";

import { MonqueScheduler } from "@/index.js";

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
      const retried = yield* scheduler.retryJob(id);
      const stored = yield* scheduler.getJob<{ subject: string }>(id);
      const { jobs } = yield* scheduler.getJobsWithCursor();
      expect([cancelled?.status, retried?.status]).toStrictEqual([
        JobStatus.CANCELLED,
        JobStatus.PENDING,
      ]);
      expect(jobs).toStrictEqual([stored]);
    }).pipe(Effect.provide(MonqueScheduler.layer(db, { collectionName: newCollection() }))),
  );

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
