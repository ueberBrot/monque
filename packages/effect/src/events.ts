import type { Monque, MonqueEventMap } from "@monque/core";
import * as Effect from "effect/Effect";
import type * as Latch from "effect/Latch";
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
  "job:error": (payload) => ({ _tag: "job:error", payload }),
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
  const listener = (payload: MonqueEventMap[K]) => {
    publish(construct(payload));
  };

  monque.on(name, listener);

  return () => {
    monque.off(name, listener);
  };
};

/** Each run of the stream has its own listeners. It ends when `closed` opens. */
export const makeEvents = (monque: Monque, closed: Latch.Latch): Stream.Stream<MonqueEvent> =>
  Stream.callback<MonqueEvent>(
    Effect.fnUntraced(function* listenToEvents(queue) {
      const publish = (event: MonqueEvent) => {
        Queue.offerUnsafe(queue, event);
      };

      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Struct.keys(toEvent).map((name) => addListener(monque, name, toEvent[name], publish)),
        ),
        (removals) =>
          Effect.sync(() => {
            for (const remove of removals) {
              remove();
            }
          }),
      );
      yield* closed.await;
      yield* Queue.end(queue);
    }),
  );
