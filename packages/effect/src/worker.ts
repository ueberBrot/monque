import type { JobHandler, PersistedJob } from "@monque/core";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import type * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";

export type Worker<T, E, R> = (job: PersistedJob<T>) => Effect.Effect<void, E, R | Scope.Scope>;

/** Each attempt runs in its own scope. An aborted signal interrupts it and waits for finalizers. */
export const toJobHandler = <T, E, R>(
  handler: Worker<T, E, R>,
  services: Context.Context<R>,
  currentSpan: () => Tracer.AnySpan | undefined,
): JobHandler<T> => {
  // The scheduler of `Effect.runSync` blocks the event loop until a fiber waits.
  const base =
    Context.get(services, Scheduler.Scheduler).executionMode === "sync"
      ? Context.omit(Scheduler.Scheduler)(services)
      : services;

  // Replaces the span that was active when the worker was registered.
  const servicesOfAttempt = () => {
    const span = currentSpan();

    return span ? Context.add(base, Tracer.ParentSpan, span) : base;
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
