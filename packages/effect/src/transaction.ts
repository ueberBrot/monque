import { ConnectionError } from "@monque/core";
import * as Cause from "effect/Cause";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import type { ClientSession, MongoClient, TransactionOptions } from "mongodb";

import { classifyWith } from "./failure.js";

const asConnectionError = classifyWith(
  (cause) => new ConnectionError("The transaction failed", { cause }),
);

/** The driver repeats a transaction only for its own errors. Typed errors have them as the cause. */
const driverErrorOf = <E>(cause: Cause.Cause<E>) => {
  const failure = Cause.squash(cause);
  // The causes can form a circle.
  const visited = new Set<unknown>();
  let error = failure;

  while (Predicate.isObject(error) && !("hasErrorLabel" in error) && !visited.has(error)) {
    visited.add(error);
    error = error["cause"];
  }

  return error ?? failure;
};

const commit = async <A, E>(
  session: ClientSession,
  attempt: () => Promise<Exit.Exit<A, E>>,
  options: TransactionOptions | undefined,
): Promise<Effect.Effect<A, E | ConnectionError>> => {
  let failed: { readonly error: unknown; readonly cause: Cause.Cause<E> } | undefined;

  try {
    return await session.withTransaction(async () => {
      const exit = await attempt();

      if (Exit.isFailure(exit)) {
        failed = { error: driverErrorOf(exit.cause), cause: exit.cause };
        throw failed.error;
      }

      return exit;
    }, options);
  } catch (error) {
    return failed && Object.is(failed.error, error)
      ? Effect.failCause(failed.cause)
      : Effect.fail(new Cause.UnknownError(error)).pipe(asConnectionError);
  }
};

/** Interruption aborts the transaction and waits for the driver. */
const runInSession = <A, E>(
  session: ClientSession,
  attempt: (signal: AbortSignal) => Promise<Exit.Exit<A, E>>,
  options: TransactionOptions | undefined,
) =>
  Effect.callback<A, E | ConnectionError>((resume, signal) => {
    const settled = commit(
      session,
      // The driver can start another attempt after the interruption.
      async () => (signal.aborted ? Exit.interrupt() : await attempt(signal)),
      options,
    ).then(resume);

    return Effect.promise(async () => {
      await settled;
    });
  });

/**
 * Run an Effect in a MongoDB transaction. Pass the session to each operation. The driver runs the
 * Effect again after a temporary error, for example a write conflict. If the Effect fails or is
 * interrupted, the transaction aborts. An interruption cannot undo a commit that has started.
 */
export const withTransaction = <A, E, R>(
  client: Pick<MongoClient, "startSession">,
  body: (session: ClientSession) => Effect.Effect<A, E, R>,
  options?: TransactionOptions,
): Effect.Effect<A, E | ConnectionError, R> =>
  Effect.contextWith((services: Context.Context<R>) => {
    const run = Effect.runPromiseExitWith(services);

    return Effect.acquireUseRelease(
      Effect.try(() => client.startSession()).pipe(asConnectionError),
      (session) => {
        const effect = Effect.suspend(() => body(session));

        return runInSession(session, async (signal) => await run(effect, { signal }), options);
      },
      (session) =>
        Effect.promise(async () => {
          await session.endSession();
        }),
    );
  });
