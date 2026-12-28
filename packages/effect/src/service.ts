import type { MonqueOptions } from "@monque/core";
import { Monque, MonqueError } from "@monque/core";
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
 * Core options. The scheduler always uses the `Clock`, `Random`, `Tracer` and metric registry of the
 * Effect that makes it.
 */
export type MonqueSchedulerOptions = Omit<MonqueOptions, "clock" | "random" | "instrumentation">;

const liveClock = Context.get(Context.empty(), Clock.Clock);

type Runtime = {
  readonly [Key in "clock" | "random" | "instrumentation"]: MonqueOptions[Key] | undefined;
};

/** Reads each option when core asks for it, because a copy would lose the getters of a class. */
const withRuntime = (options: MonqueOptions, runtime: Runtime): MonqueOptions =>
  new Proxy<MonqueOptions>(
    {},
    {
      get: (_target, key: keyof MonqueOptions) =>
        key === "clock" || key === "random" || key === "instrumentation"
          ? runtime[key]
          : options[key],
      has: (_target, key) => key in options,
    },
  );

const makeScoped = Effect.fnUntraced(function* acquireScheduler(
  db: Db,
  options: MonqueSchedulerOptions = {},
) {
  const clock = yield* Clock.Clock;
  const random = yield* Random.Random;
  const telemetry = makeTelemetry(yield* Effect.context());

  const runtime: Runtime = {
    // The timers of the live clock keep the process running. Those of the scheduler do not.
    clock: clock === liveClock ? undefined : toMonqueClock(clock),
    random: () => random.nextDoubleUnsafe(),
    instrumentation: telemetry.instrumentation,
  };

  const { monque, shutdownTimeout } = yield* Effect.try(() => {
    if ("instrumentation" in options) {
      throw new MonqueError(
        "Remove the instrumentation option. The scheduler uses the tracer and the metrics of its Effect.",
      );
    }

    return {
      monque: new Monque(db, withRuntime(options, runtime)),
      shutdownTimeout: options.shutdownTimeout ?? 30_000,
    };
  }).pipe(classifyWith(failure.base));

  const events = makeEvents(monque);
  const scheduler = makeScheduler(monque, events, telemetry);
  yield* Effect.acquireRelease(
    Effect.tryPromise(async () => {
      await monque.initialize();
    }).pipe(classifyWith(failure.common)),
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
export class MonqueScheduler extends Context.Service<
  MonqueScheduler,
  ReturnType<typeof makeScheduler>
>()("@monque/effect/MonqueScheduler") {
  /**
   * Initialize a scheduler and dispose it with the scope. It does not process jobs until `start`.
   * Fork readers of `events` in a scope that closes later, or they miss the last events.
   */
  static readonly make = makeScoped;

  /** `setup` runs before processing starts. Without it, the scheduler stays stopped. */
  static layer<A = void, E = never, R = never>(
    db: Db,
    options?: MonqueSchedulerOptions,
    setup?: (scheduler: MonqueScheduler["Service"]) => Effect.Effect<A, E, R>,
  ): Layer.Layer<
    MonqueScheduler,
    Effect.Error<ReturnType<typeof makeScoped>> | E,
    Exclude<R, Scope.Scope>
  > {
    return Layer.effect(
      MonqueScheduler,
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
