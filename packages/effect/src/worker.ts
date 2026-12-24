import type { JobHandler, PersistedJob } from "@monque/core";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";

/** Each attempt runs in its own scope. An aborted signal interrupts it and waits for finalizers. */
export const toJobHandler = <T, E, R>(
  handler: (job: PersistedJob<T>) => Effect.Effect<void, E, R | Scope.Scope>,
  services: Context.Context<R>,
  currentSpan: () => Tracer.AnySpan | undefined,
): JobHandler<T> => {
  // Replaces the span that was active when the worker was registered.
  const servicesOfAttempt = () => {
    const span = currentSpan();

    return span ? Context.add(services, Tracer.ParentSpan, span) : services;
  };

  return async (job, { signal }) => {
    const run = Effect.runPromiseExitWith(servicesOfAttempt());
    const exit = await run(Effect.scoped(Effect.suspend(() => handler(job))), { signal });

    if (Exit.isSuccess(exit)) {
      return;
    }

    if (Cause.hasInterruptsOnly(exit.cause)) {
      throw new DOMException("Worker interrupted", "AbortError");
    }

    throw Cause.squash(exit.cause);
  };
};
