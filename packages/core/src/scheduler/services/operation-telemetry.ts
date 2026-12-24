import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Predicate from "effect/Predicate";

import type {
  MonqueClock,
  MonqueInstrumentation,
  MonqueObservation,
  MonqueOperation,
  MonqueOperationResult,
} from "../types.js";

export interface OperationTelemetry {
  readonly observe: <A, E, R>(
    operation: MonqueOperation,
    body: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

/** Run an operation and report how it ended. */
export type ObserveOperation = <A>(
  operation: MonqueOperation,
  body: () => Promise<A>,
) => Promise<A>;

/** Timers start these operations, whatever request happened to create the timer. */
const BACKGROUND_OPERATIONS = new Set<MonqueOperation>(["dispatch", "recovery"]);

// Only observer and clock calls belong in this guard, never the operation.
const report = <A>(hook: () => A): A | undefined => {
  try {
    return hook();
  } catch {
    return undefined;
  }
};

const startObservation = (instrumentation: MonqueInstrumentation, operation: MonqueOperation) =>
  report(() =>
    instrumentation.start(operation, { background: BACKGROUND_OPERATIONS.has(operation) }),
  );

/** Call an observer at once, without waiting for its promise, and ignore its errors. */
const notify = (hook: () => Promise<void>) => {
  hook().catch(() => null);
};

/** Run `body` once, also if the observer skips it, repeats it, nests it or throws. */
const runObserved = <A>(observation: MonqueObservation, body: () => A): A => {
  let started = false;
  let result: { readonly value: A } | undefined;

  const runOnce = () => {
    if (!started) {
      started = true;
      result = { value: body() };
    }
  };

  notify(async () => {
    await observation.run(runOnce);
  });
  runOnce();

  if (!result) {
    throw new Error("An observed operation did not start");
  }

  return result.value;
};

type Outcome = Omit<MonqueOperationResult, "durationMs">;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A worker can throw any value.
const toFailure = (error: unknown): Outcome => {
  const aborted = Predicate.hasProperty(error, "name") && error.name === "AbortError";

  return { outcome: aborted ? "interrupted" : "failure", error };
};

export const makeOperationObserver = (
  instrumentation: MonqueInstrumentation | undefined,
  clock: Pick<MonqueClock, "monotonicNow">,
): ObserveOperation => {
  if (!instrumentation) {
    return async (_operation, body) => await body();
  }

  return async (operation, body) => {
    const observation = startObservation(instrumentation, operation);

    if (!observation) {
      return await body();
    }

    const startedAt = report(() => clock.monotonicNow());

    const end = (outcome: Outcome) => {
      const endedAt = report(() => clock.monotonicNow());
      const durationMs = startedAt === undefined || endedAt === undefined ? 0 : endedAt - startedAt;

      notify(async () => {
        await observation.end({ ...outcome, durationMs });
      });
    };

    try {
      const value = await runObserved(observation, async () => await body());
      end({ outcome: "success" });

      return value;
    } catch (error) {
      end(toFailure(error));
      throw error;
    }
  };
};

const toResult = (exit: Exit.Exit<unknown, unknown>, durationMs: number): MonqueOperationResult => {
  if (Exit.isSuccess(exit)) {
    return { outcome: "success", durationMs };
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return { outcome: "interrupted", durationMs };
  }

  return { ...toFailure(Cause.squash(exit.cause)), durationMs };
};

/** Run `body` in a fiber of its own. A fiber keeps the async context that it starts in. */
const forkObserved = Effect.fnUntraced(function* forkObservedOperation<A, E, R>(
  observation: MonqueObservation,
  body: Effect.Effect<A, E, R>,
) {
  const clock = yield* Clock.Clock;
  const started = report(() => clock.monotonicTimeNanosUnsafe());
  const run = Effect.runForkWith(yield* Effect.context<R>());
  const fiber = runObserved(observation, () => run(body));

  fiber.addObserver((exit) => {
    const ended = report(() => clock.monotonicTimeNanosUnsafe());

    const durationMs =
      started === undefined || ended === undefined ? 0 : Number(ended - started) / 1_000_000;

    notify(async () => {
      await observation.end(toResult(exit, durationMs));
    });
  });

  return fiber;
});

export const makeOperationTelemetry = (
  instrumentation?: MonqueInstrumentation,
): OperationTelemetry => {
  if (!instrumentation) {
    return { observe: (_operation, body) => body };
  }

  const observe = <A, E, R>(operation: MonqueOperation, body: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask(
      Effect.fnUntraced(function* observeOperation(restore) {
        const observation = startObservation(instrumentation, operation);

        if (!observation) {
          return yield* restore(body);
        }

        const fiber = yield* forkObserved(observation, body);

        const exit = yield* restore(Fiber.await(fiber)).pipe(
          Effect.onInterrupt(() => Fiber.interrupt(fiber)),
        );

        return yield* exit;
      }),
    );

  return { observe };
};
