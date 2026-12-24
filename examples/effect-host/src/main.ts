// @effect-diagnostics unstableApiUsage:off
import { BunRuntime } from "@effect/platform-bun";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { host } from "./host.js";
import { configuration } from "./options.js";

const program = Effect.scoped(
  Effect.gen(function* runHost() {
    const options = yield* configuration;

    // The tracer outlives the host, so it also exports the spans of the shutdown.
    const telemetry = options.tracing
      ? yield* Effect.promise(async () => await import("./tracing.js")).pipe(
          Effect.flatMap((module) => Layer.build(module.tracing)),
        )
      : Context.empty();

    const app = yield* host(options).pipe(Effect.provideContext(telemetry));
    yield* Effect.log(`Dashboard: ${app.url}${options.dashboardPath}; Job: ${app.jobId}`);

    return yield* Effect.never;
  }),
);

BunRuntime.runMain(program);
