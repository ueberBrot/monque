import type {
  MonqueClock,
  MonqueInstrumentation,
  MonqueObservation,
  MonqueOperation,
  MonqueOperationResult,
} from "../types.js";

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
  // The error can come from another realm, where `instanceof` does not work.
  const { name }: { readonly name?: unknown } = new Object(error);
  const aborted = name === "AbortError";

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
