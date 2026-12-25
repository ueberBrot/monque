// @effect-diagnostics unstableApiUsage:off
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { startHost } from "./host";
import type { ManagementTestHost } from "./host";

const bounded = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.timeout(2000));

const readProcessing = (host: ManagementTestHost, identity: string, signal?: AbortSignal) =>
  Effect.tryPromise(async () => {
    const response = await fetch(`${host.url}/api/v1/processing`, {
      headers: { "x-identity": identity },
      signal: signal ?? null,
    });

    const body: unknown = await response.json();

    return { status: response.status, body };
  });

const state = { instanceId: "proof-686", paused: false, globallyPaused: false };

describe("a request to a Node.js host", () => {
  it.live("is answered over HTTP and RPC and closes its scope in the span of the host", () =>
    Effect.gen(function* requestLifecycle() {
      const host = yield* startHost();

      const overHttp = [
        yield* readProcessing(host, "alice"),
        yield* readProcessing(host, "denied"),
      ];

      const readOverRpc = async (identity: string) => await host.client(identity).processingState();

      const overRpc = [
        yield* Effect.promise(async () => await readOverRpc("alice")),
        yield* Effect.flip(Effect.tryPromise(async () => await readOverRpc("denied"))),
      ];

      expect(overHttp).toStrictEqual([
        { status: 200, body: state },
        { status: 403, body: { error: "Denied" } },
      ]);
      expect(overRpc).toMatchObject([state, { cause: { code: "FORBIDDEN", message: "Denied" } }]);

      expect(host.events).toStrictEqual(
        ["alice", "denied", "alice", "denied"].flatMap((identity) => [
          `entered:${identity}`,
          `finalized:${identity}`,
        ]),
      );
      expect(host.traces.map(({ parent }) => parent)).toStrictEqual(
        host.traces.map((trace) => trace.host),
      );
    }),
  );

  it.live("keeps its services apart from an overlapping request", () =>
    Effect.gen(function* overlappingIdentities() {
      const both = yield* Deferred.make<undefined>();
      const seen: string[] = [];

      const host = yield* startHost({
        beforeAuthorize: (identity) =>
          Effect.gen(function* authorizeIdentity() {
            seen.push(identity);

            if (seen.length === 2) {
              yield* Deferred.succeed(both, undefined);
            }

            yield* Deferred.await(both);
          }),
      });

      yield* Effect.all([readProcessing(host, "alice"), readProcessing(host, "bob")], {
        concurrency: "unbounded",
      });

      expect(host.resumedIdentities.toSorted()).toStrictEqual(["alice", "bob"]);
      expect(new Set(host.traces.map((trace) => trace.host)).size).toBe(2);
    }),
  );

  it.live("interrupts its hooks when the client aborts, before it closes its scope", () =>
    Effect.gen(function* joinRunner() {
      const entered = yield* Deferred.make<undefined>();
      const cleaning = yield* Deferred.make<undefined>();
      const release = yield* Deferred.make<undefined>();
      const finalized = yield* Deferred.make<undefined>();

      const host = yield* startHost({
        beforeAuthorize: () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
        onRunnerFinalize: () =>
          Deferred.succeed(cleaning, undefined).pipe(Effect.andThen(Deferred.await(release))),
        onFinalized: () => Deferred.succeed(finalized, undefined).pipe(Effect.asVoid),
      });

      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined));
      // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- Exercise an external client AbortSignal.
      // @effect-diagnostics-next-line abortControllerInEffect:off
      const controller = new AbortController();

      const pending = yield* Effect.forkChild(
        Effect.exit(readProcessing(host, "alice", controller.signal)),
      );

      yield* bounded(Deferred.await(entered));
      controller.abort();
      yield* bounded(Deferred.await(cleaning));
      expect(host.events).toStrictEqual(["entered:alice"]);
      yield* Deferred.succeed(release, undefined);
      yield* bounded(Deferred.await(finalized));
      yield* bounded(Fiber.join(pending));
      expect(host.events).toStrictEqual(["entered:alice", "finalized:alice"]);
    }),
  );

  it.live("finishes before the host releases its resources", () =>
    Effect.gen(function* shutdownRequest() {
      const entered = yield* Deferred.make<undefined>();

      const host = yield* startHost({
        beforeAuthorize: () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
      });

      const pending = yield* Effect.forkChild(Effect.exit(readProcessing(host, "alice")));
      yield* bounded(Deferred.await(entered));
      yield* bounded(host.close);
      yield* bounded(Fiber.join(pending));
      expect(host.events).toStrictEqual(["entered:alice", "finalized:alice", "shared-released"]);
    }),
  );
});
