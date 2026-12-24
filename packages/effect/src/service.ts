import type { MonqueOptions } from "@monque/core";
import { Monque } from "@monque/core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Scope from "effect/Scope";
import type { Db } from "mongodb";

import { makeEvents } from "./events.js";
import { classifyWith, failure } from "./failure.js";
import { makeScheduler } from "./scheduler.js";
import { makeTelemetry } from "./telemetry.js";
import { toMonqueClock } from "./time.js";

/**
 * Core options as a plain object, not a class instance with getters. The scheduler always uses the
 * `Clock`, `Random`, `Tracer` and metric registry of the Effect that makes it.
 */
export type MonqueEffectOptions = Omit<MonqueOptions, "clock" | "random" | "instrumentation">;

export type MonqueScheduler = ReturnType<typeof makeScheduler>;

const makeScoped = Effect.fnUntraced(function* acquireScheduler(
  db: Db,
  options: MonqueEffectOptions = {},
) {
  const clock = yield* Clock.Clock;
  const random = yield* Random.Random;
  const telemetry = makeTelemetry(yield* Effect.context());

  const { monque, shutdownTimeout } = yield* Effect.try(() => {
    const { shutdownTimeout: timeout = 30_000, ...settings } = options;

    return {
      shutdownTimeout: timeout,
      monque: new Monque(db, {
        ...settings,
        shutdownTimeout: timeout,
        clock: toMonqueClock(clock),
        random: () => random.nextDoubleUnsafe(),
        instrumentation: telemetry.instrumentation,
      }),
    };
  }).pipe(classifyWith(failure.base));

  const events = makeEvents(monque);
  const scheduler = makeScheduler(monque, events, telemetry);
  yield* Effect.acquireRelease(
    Effect.tryPromise(async () => {
      await monque.initialize();
    }).pipe(classifyWith(failure.connection)),
    () =>
      scheduler.dispose.pipe(
        // Disposal emits events too. Readers get time to handle them before their scope closes.
        Effect.ensuring(events.drained.pipe(Effect.timeoutOption(shutdownTimeout))),
        Effect.orDie,
      ),
  );

  return scheduler;
});

/** A scheduler whose lifetime is a scope. The application keeps ownership of its database. */
export class MonqueEffect extends Context.Service<MonqueEffect, MonqueScheduler>()(
  "@monque/effect/MonqueEffect",
) {
  /**
   * Initialize a scheduler and dispose it with the scope. It does not process jobs until `start`.
   * Fork readers of `events` in a scope that closes later, or they miss the last events.
   */
  static readonly make = makeScoped;

  /** `setup` runs before processing starts. Without it, the scheduler stays stopped. */
  static layer<A = void, E = never, R = never>(
    db: Db,
    options?: MonqueEffectOptions,
    setup?: (scheduler: MonqueScheduler) => Effect.Effect<A, E, R>,
  ): Layer.Layer<
    MonqueEffect,
    Effect.Error<ReturnType<typeof makeScoped>> | E,
    Exclude<R, Scope.Scope>
  > {
    return Layer.effect(
      MonqueEffect,
      Effect.gen(function* acquireConfiguredScheduler() {
        // Workers can use setup resources until the scheduler is disposed.
        const setupScope = yield* Scope.fork(yield* Scope.Scope);
        const scheduler = yield* makeScoped(db, options);

        if (setup) {
          yield* setup(scheduler).pipe(Scope.provide(setupScope));
          yield* scheduler.start;
        }

        return scheduler;
      }),
    );
  }
}
