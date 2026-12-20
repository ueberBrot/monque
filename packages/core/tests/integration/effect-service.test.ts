import { it as effectIt } from "@effect/vitest";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import { TestClock } from "effect/testing";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { JobStatus, Monque, MonqueEffect, NonRetryableError } from "@/index.js";
import { cleanupTestDb, getTestDb, uniqueCollectionName, waitFor } from "@test-utils/test-utils.js";

class MailFailure extends Data.TaggedError("MailFailure") {}

describe("ordinary and native Effect consumers", () => {
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("effect-consumer");
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it.each(["ordinary", "effect"] as const)(
    "shares intake, management and reads (%s)",
    async (consumer) => {
      const monque = new Monque(db, { collectionName: uniqueCollectionName("consumer") });
      await monque.initialize();

      try {
        const run =
          consumer === "ordinary"
            ? monque
            : {
                enqueue: async (name: string, data: { subject: string }) =>
                  await Effect.runPromise(monque.effects.enqueue(name, data)),
                getJob: async (id: string) => await Effect.runPromise(monque.effects.getJob(id)),
                cancelJob: async (id: string) =>
                  await Effect.runPromise(monque.effects.cancelJob(id)),
                retryJob: async (id: string) =>
                  await Effect.runPromise(monque.effects.retryJob(id)),
              };

        const job = await run.enqueue("mail", { subject: "Hello" });
        await expect(run.getJob(job._id.toHexString())).resolves.toMatchObject({
          status: JobStatus.PENDING,
        });
        await expect(run.cancelJob(job._id.toHexString())).resolves.toMatchObject({
          status: JobStatus.CANCELLED,
        });
        await expect(run.retryJob(job._id.toHexString())).resolves.toMatchObject({
          status: JobStatus.PENDING,
        });
      } finally {
        await monque.dispose();
      }
    },
  );

  effectIt.effect.each([
    { random: 0, delay: 750 },
    { random: 0.5, delay: 1000 },
    { random: 0.99, delay: 1000 },
  ])("jitters a capped Worker retry to $delay ms with random=$random", ({ random, delay }) =>
    Effect.gen(function* retryDeadline() {
      const failed = yield* Deferred.make<Date>();
      const start = Date.UTC(2026, 0, 1);
      yield* TestClock.setTime(start);

      const monque = yield* Monque.scoped(db, {
        collectionName: uniqueCollectionName("retry-deadline"),
        baseRetryInterval: 1000,
        maxBackoffDelay: 1000,
      });

      monque.on("job:fail", ({ job }) => {
        Deferred.doneUnsafe(failed, Effect.succeed(job.nextRunAt));
      });
      yield* monque.effects.register("mail", () => Effect.fail(new MailFailure()));
      yield* monque.effects.now("mail", {});
      yield* monque.effects.start;
      expect(yield* Deferred.await(failed)).toStrictEqual(new Date(start + delay));
    }).pipe(
      Effect.scoped,
      Effect.provideService(Random.Random, {
        nextDoubleUnsafe: () => random,
        nextIntUnsafe: () => 0,
      }),
    ),
  );

  it.each(["typed", "defect", "interrupt", "terminal"] as const)(
    "persists native Worker failure and finalizes (%s)",
    async (outcome) => {
      let finalized = 0;
      await Effect.runPromise(
        Effect.gen(function* workerOutcome() {
          const scheduler = yield* MonqueEffect;

          const failures = {
            typed: Effect.fail(new MailFailure()),
            defect: Effect.die(new Error("defect")),
            interrupt: Effect.interrupt,
            terminal: Effect.fail<unknown>(new NonRetryableError("terminal")),
          };

          const failure = failures[outcome];
          yield* scheduler.register("mail", () =>
            failure.pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  finalized += 1;
                }),
              ),
            ),
          );
          const job = yield* scheduler.now("mail", {});
          yield* scheduler.start;
          const run = Effect.runPromiseWith(yield* Effect.context());
          yield* Effect.promise(async () => {
            await waitFor(async () => {
              const current = await run(scheduler.getJob(job._id));

              return current?.failCount === 1;
            });
          });
          yield* scheduler.stop;
          expect(yield* scheduler.getJob(job._id)).toMatchObject({
            status: outcome === "terminal" ? JobStatus.FAILED : JobStatus.PENDING,
            failCount: 1,
          });
          expect(finalized).toBe(1);
        }).pipe(
          Effect.provide(
            MonqueEffect.layer(db, {
              collectionName: uniqueCollectionName("worker"),
              pollInterval: 10,
              baseRetryInterval: 60_000,
            }),
          ),
        ),
      );
      await expect(db.command({ ping: 1 })).resolves.toMatchObject({ ok: 1 });
    },
  );
});

describe("native scope shutdown", () => {
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("effect-shutdown");
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it("finalizes a native Worker and persists its fenced failure on scope closure", async () => {
    const started = Promise.withResolvers<undefined>();
    let finalized = false;
    const collectionName = uniqueCollectionName("shutdown");

    const job = await Effect.runPromise(
      Effect.gen(function* scopeShutdown() {
        const scheduler = yield* MonqueEffect;
        yield* scheduler.register("work", () =>
          Effect.sync(() => {
            started.resolve(undefined);
          }).pipe(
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
        yield* Effect.promise(async () => {
          await started.promise;
        });

        return pending;
      }).pipe(
        Effect.provide(
          MonqueEffect.layer(db, { collectionName, shutdownTimeout: 0, pollInterval: 10 }),
        ),
      ),
    );

    expect(finalized).toBe(true);
    const observer = new Monque(db, { collectionName });
    await observer.initialize();

    try {
      await expect(observer.getJob(job._id)).resolves.toMatchObject({
        status: JobStatus.PENDING,
        failCount: 1,
      });
    } finally {
      await observer.dispose();
    }
  });
});
