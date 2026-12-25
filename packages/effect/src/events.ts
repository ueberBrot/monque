import type { Monque, MonqueEventMap } from "@monque/core";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

type EventName = keyof MonqueEventMap;

/** One scheduler event. `_tag` is the event name. */
export type MonqueEvent = {
  readonly [K in EventName]: { readonly _tag: K; readonly payload: MonqueEventMap[K] };
}[EventName];

type EventConstructors = {
  readonly [K in EventName]: (payload: MonqueEventMap[K]) => MonqueEvent;
};

const toEvent: EventConstructors = {
  "job:start": (payload) => ({ _tag: "job:start", payload }),
  "job:complete": (payload) => ({ _tag: "job:complete", payload }),
  "job:fail": (payload) => ({ _tag: "job:fail", payload }),
  "scheduler:error": (payload) => ({ _tag: "scheduler:error", payload }),
  "stale:recovered": (payload) => ({ _tag: "stale:recovered", payload }),
  "changestream:connected": (payload) => ({ _tag: "changestream:connected", payload }),
  "changestream:error": (payload) => ({ _tag: "changestream:error", payload }),
  "changestream:closed": (payload) => ({ _tag: "changestream:closed", payload }),
  "changestream:fallback": (payload) => ({ _tag: "changestream:fallback", payload }),
  "job:cancelled": (payload) => ({ _tag: "job:cancelled", payload }),
  "job:retried": (payload) => ({ _tag: "job:retried", payload }),
  "job:deleted": (payload) => ({ _tag: "job:deleted", payload }),
  "jobs:cancelled": (payload) => ({ _tag: "jobs:cancelled", payload }),
  "jobs:retried": (payload) => ({ _tag: "jobs:retried", payload }),
  "jobs:deleted": (payload) => ({ _tag: "jobs:deleted", payload }),
};

const addListener = <K extends EventName>(
  monque: Monque,
  name: K,
  construct: EventConstructors[K],
  publish: (event: MonqueEvent) => void,
) => {
  monque.on(name, (payload: MonqueEventMap[K]) => {
    publish(construct(payload));
  });
};

/** All readers share one set of listeners. It lives as long as the scheduler. */
export const makeEvents = (monque: Monque) => {
  const readers = new Set<Queue.Queue<MonqueEvent, Cause.Done>>();
  const closed = Latch.makeUnsafe();
  const idle = Latch.makeUnsafe(true);

  const publish = (event: MonqueEvent) => {
    for (const queue of readers) {
      Queue.offerUnsafe(queue, event);
    }
  };

  for (const name of Struct.keys(toEvent)) {
    addListener(monque, name, toEvent[name], publish);
  }

  const stream: Stream.Stream<MonqueEvent> = Stream.callback<MonqueEvent>(
    Effect.fnUntraced(function* readEvents(queue) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          readers.add(queue);
          idle.closeUnsafe();
        }),
        () =>
          Effect.sync(() => {
            readers.delete(queue);

            if (readers.size === 0) {
              idle.openUnsafe();
            }
          }),
      );
      yield* closed.await;
      yield* Queue.end(queue);
    }),
  );

  return {
    stream,
    /** End every stream after the events that it still has to deliver. */
    close: closed.open,
    /** Wait until no stream runs. */
    drained: idle.await,
  };
};
