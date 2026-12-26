import { describe, expect, it } from "@effect/vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AggregationCursor } from "mongodb";

import { MonqueScheduler } from "@/index.js";
import type { MonqueSchedulerOptions } from "@/index.js";
import { fakeDb } from "@tests/setup/fake-db.js";

const positiveInteger = Schema.Int.check(Schema.isGreaterThan(0));

describe("scheduler options", () => {
  it.effect.prop(
    "can be a class with getters",
    { attempts: positiveInteger, concurrency: positiveInteger, instanceId: Schema.String },
    (values) =>
      Effect.gen(function* readGetters() {
        class Options implements MonqueSchedulerOptions {
          readonly #values = values;
          readonly skipIndexCreation = true;
          get maxAttempts() {
            return this.#values.attempts;
          }
          get defaultWorkerConcurrency() {
            return this.#values.concurrency;
          }
          get schedulerInstanceId() {
            return this.#values.instanceId;
          }
        }

        const db = fakeDb({
          aggregate: () =>
            fromPartial<AggregationCursor>({ toArray: async () => await Promise.resolve([]) }),
        });

        const scheduler = yield* MonqueScheduler.make(db, new Options());
        yield* scheduler.register("mail", () => Effect.void);
        const [summary] = yield* scheduler.getQueueViewSummaries();
        const { instanceId } = yield* scheduler.getProcessingState();

        expect({
          instanceId,
          attempts: summary?.worker?.maxAttempts,
          concurrency: summary?.worker?.concurrency,
        }).toStrictEqual({ ...values });
      }),
    { arbitrary: { seed: 42 } },
  );
});
