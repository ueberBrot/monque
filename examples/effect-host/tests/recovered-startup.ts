// @effect-diagnostics unstableApiUsage:off
import { BunRuntime } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { host } from "../src/host.js";
import { configuration } from "../src/options.js";

BunRuntime.runMain(
  Effect.scoped(
    Effect.gen(function* recoverStartup() {
      const options = yield* configuration;
      const result = yield* Effect.exit(host(options));

      if (Exit.isSuccess(result)) {
        return yield* Effect.die(new Error("Expected occupied-listener startup failure"));
      }

      yield* Effect.log("Startup recovered; parent scope remains open");

      return yield* Effect.never;
    }),
  ),
);
