import { describe, expect, it } from "@effect/vitest";
import { MonqueError } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { ObjectId } from "mongodb";
import type { AggregationCursor, Collection } from "mongodb";
import { vi } from "vite-plus/test";

import { MonqueScheduler } from "@/index.js";
import type { MonqueSchedulerOptions } from "@/index.js";
import { toMonqueClock } from "@/time.js";
import { fakeDb } from "@tests/setup/fake-db.js";

describe("scheduler options", () => {
  it.effect("can be a class with getters", () =>
    Effect.gen(function* readGetters() {
      class Options implements MonqueSchedulerOptions {
        readonly #values = { attempts: 3, concurrency: 4, instanceId: "" };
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
      }).toStrictEqual({ attempts: 3, concurrency: 4, instanceId: "" });
    }),
  );

  it.effect("cannot have a name of 1.x", () =>
    Effect.gen(function* useOldName() {
      const options = { skipIndexCreation: true, lockTimeout: 600_000 };
      const error = yield* Effect.flip(MonqueScheduler.make(fakeDb(), options));

      expect(error).toBeInstanceOf(MonqueError);
      expect(error.message).toContain("Replace lockTimeout with leaseDuration.");
    }),
  );

  it.live("cannot replace the clock of the Effect", () =>
    Effect.gen(function* useLiveClock() {
      const now = vi.fn<() => number>(() => 0);
      const clock = { ...toMonqueClock(yield* Clock.Clock), now };
      const options = { skipIndexCreation: true, clock };

      const insertOne = vi
        .fn<Collection["insertOne"]>()
        .mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });

      const scheduler = yield* MonqueScheduler.make(fakeDb({ insertOne }), options);
      yield* scheduler.enqueue("mail", {});

      expect(now).not.toHaveBeenCalled();
    }),
  );
});
