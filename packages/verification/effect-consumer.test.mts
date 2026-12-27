// @effect-diagnostics unstableApiUsage:off
import { createRequire } from "node:module";
import { assert, it, describe } from "@effect/vitest";
import { MonqueScheduler } from "@monque/effect";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { MongoClient } from "mongodb";

class Greeting extends Context.Service<Greeting, { text: string }>()("consumer/Greeting") {}

describe("isolated package consumption", () => {
  it.live(
    "packed native entrypoints run scoped workers with host services",
    () =>
      Effect.gen(function* packedConsumer() {
        const require = createRequire(import.meta.url);
        const commonJsEntry: unknown = require("@monque/effect");
        assert.ok(Predicate.hasProperty(commonJsEntry, "MonqueScheduler"));
        assert.strictEqual(commonJsEntry.MonqueScheduler, MonqueScheduler);

        const client = yield* Effect.acquireRelease(
          Effect.tryPromise(async () => {
            const mongo = new MongoClient(process.env.MONQUE_VERIFY_URI ?? "", {
              directConnection: true,
            });

            await mongo.connect();

            return mongo;
          }),
          (mongo) =>
            Effect.promise(async () => {
              await mongo.close();
            }),
        );

        const db = client.db("packed_effect");
        const completed = yield* Deferred.make<undefined>();

        const workers = MonqueScheduler.layer(db, {}, (scheduler) =>
          scheduler.register("greet", () =>
            Effect.gen(function* greet() {
              const greeting = yield* Greeting;
              assert.strictEqual(greeting.text, "hello");
              yield* Deferred.succeed(completed, undefined);
            }),
          ),
        ).pipe(Layer.provide(Layer.succeed(Greeting, { text: "hello" })));

        yield* Effect.gen(function* application() {
          const scheduler = yield* MonqueScheduler;
          assert.strictEqual(yield* scheduler.isRunning, true);

          const invalid = yield* scheduler
            .listJobs({ cursor: "bad" })
            .pipe(Effect.catchTag("InvalidCursorError", () => Effect.succeed("invalid cursor")));

          assert.strictEqual(invalid, "invalid cursor");
          const job = yield* scheduler.enqueue("greet", {});
          assert.strictEqual((yield* scheduler.getJob(job._id))?.name, "greet");
          yield* Deferred.await(completed);
          yield* scheduler.stop;
        }).pipe(Effect.provide(workers));
        const ping = yield* Effect.tryPromise(async () => await db.command({ ping: 1 }));
        assert.strictEqual(ping.ok, 1);
      }),
    120_000,
  );
});
