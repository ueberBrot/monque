// @effect-diagnostics unstableApiUsage:off
import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { MonqueScheduler } from "@monque/effect";
import type { ManagementContract } from "@monque/management/contract";
import { ORPCError, createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { HttpServerRequest } from "effect/http";
import * as Scope from "effect/Scope";
import { MongoClient } from "mongodb";

import { createManagementEffectHandler } from "../../src/index";
import type { ManagementEffectOptions } from "../../src/index";
import { makeOfflineScheduler } from "../setup/scheduler";

export class Identity extends Context.Service<Identity, string>()(
  "tests/management-effect/Identity",
) {}

interface HostOptions {
  /** MongoDB of the scheduler. Without it, the scheduler stores no jobs. */
  uri?: string;
  management?: Partial<ManagementEffectOptions<string, Identity | Scope.Scope>>;
  beforeAuthorize?: (identity: string) => Effect.Effect<void>;
  onRunnerFinalize?: () => Effect.Effect<void>;
  onFinalized?: () => Effect.Effect<void>;
}

const connectScheduler = Effect.fnUntraced(function* connectScheduler(uri: string) {
  const client = yield* Effect.acquireRelease(
    Effect.sync(() => new MongoClient(uri)),
    (connection) =>
      Effect.promise(async () => {
        await connection.close();
      }),
  );

  return yield* MonqueScheduler.make(client.db(`native-${crypto.randomUUID()}`), {
    schedulerInstanceId: "proof-686",
  });
});

/** Starts a Node.js host that records the lifecycle of its requests. */
export const startHost = Effect.fnUntraced(function* startHost(options: HostOptions = {}) {
  const events: string[] = [];
  const resumedIdentities: string[] = [];
  const traces: { host: string; parent: string | undefined }[] = [];
  const scope = yield* Scope.fork(yield* Effect.scope, "sequential");

  const authorizeIdentity = Effect.gen(function* authorizeIdentity() {
    const identity = yield* Identity;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => events.push(`finalized:${identity}`)).pipe(
        Effect.andThen(options.onFinalized?.() ?? Effect.void),
      ),
    );
    events.push(`entered:${identity}`);
    yield* options.beforeAuthorize?.(identity) ?? Effect.void;
    resumedIdentities.push(yield* Identity);

    if (identity === "denied") {
      return yield* Effect.fail(new ORPCError("FORBIDDEN", { message: "Denied" }));
    }

    return true;
  }).pipe(Effect.ensuring(options.onRunnerFinalize?.() ?? Effect.void));

  const makeApp = (scheduler: MonqueScheduler["Service"]) =>
    Effect.gen(function* app() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const identity = request.headers["x-identity"] ?? "anonymous";
      const hostSpan = yield* Effect.currentSpan;

      const recordTrace = Effect.gen(function* recordTrace() {
        const { parent } = yield* Effect.currentSpan;
        traces.push({
          host: hostSpan.spanId,
          parent: parent._tag === "Some" ? parent.value.spanId : undefined,
        });
      });

      return yield* createManagementEffectHandler<string, Identity | Scope.Scope>({
        monque: scheduler,
        context: () => Effect.succeed(identity),
        authorize: () =>
          Effect.andThen(recordTrace, authorizeIdentity).pipe(Effect.withSpan("orpc.operation")),
        ...options.management,
      }).pipe(Effect.provideService(Identity, identity));
    }).pipe(Effect.withSpan("host.request"), Effect.interruptible);

  const { url, scheduler } = yield* Effect.gen(function* serveApp() {
    yield* Effect.addFinalizer(() => Effect.sync(() => events.push("shared-released")));

    const connected = yield* options.uri === undefined
      ? makeOfflineScheduler("proof-686")
      : connectScheduler(options.uri);

    const server = yield* NodeHttpServer.make(() => createServer(), {
      host: "127.0.0.1",
      port: 0,
      gracefulShutdownTimeout: 100,
    });

    yield* server.serve(makeApp(connected));

    if (server.address._tag === "UnixPathAddress") {
      throw new Error("Expected TCP");
    }

    return { scheduler: connected, url: `http://127.0.0.1:${server.address.port}` };
  }).pipe(Scope.provide(scope));

  return {
    url,
    scheduler,
    events,
    traces,
    resumedIdentities,
    client: (identity: string): RouterContractClient<ManagementContract> =>
      createORPCClient(
        new RPCLink({ origin: url, url: "/rpc", headers: { "x-identity": identity } }),
      ),
    close: Scope.close(scope, Exit.void),
  };
});

export type ManagementTestHost = Effect.Success<ReturnType<typeof startHost>>;
