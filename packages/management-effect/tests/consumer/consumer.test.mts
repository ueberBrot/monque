import { createRequire } from "node:module";
import { createManagementEffectLayer } from "@monque/management-effect";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { HttpRouter } from "effect/http";
import * as Scope from "effect/Scope";
// @effect-diagnostics unstableApiUsage:off
/* oxlint-disable eslint/no-await-in-loop -- The portable consumer checks sequential caller contexts. */
/* oxlint-disable anti-slop/no-runtime-typeof, typescript/no-unsafe-member-access -- Verify the packed CommonJS export as well as the typed ESM import. */
import { assert, it, describe } from "vitest";

import { makeOfflineScheduler } from "../setup/scheduler.js";

describe("isolated package consumption", () => {
  it("portable Management exports and routes work in Node", async () => {
    class Identity extends Context.Service<Identity, string>()("consumer/Identity") {}

    const require = createRequire(import.meta.url);

    for (const dependency of ["express", "@effect/platform-bun", "@effect/platform-node"]) {
      assert.throws(() => {
        require.resolve(dependency);
      });
    }

    assert.strictEqual(
      typeof require("@monque/management-effect").createManagementEffectLayer,
      "function",
    );

    const scope = Scope.makeUnsafe();

    const monque = await Effect.runPromise(
      makeOfflineScheduler("portable").pipe(Scope.provide(scope)),
    );

    const { handler, dispose } = HttpRouter.toWebHandler(
      createManagementEffectLayer({
        monque,
        basePath: "/ops",
        authorize: () =>
          Effect.gen(function* authorize() {
            const identity = yield* Identity;
            yield* Effect.yieldNow;

            return identity === (yield* Identity);
          }),
      }),
    );

    try {
      for (const identity of ["alice", "bob"]) {
        const response = await handler(
          new Request("http://localhost/ops/api/v1/processing"),
          Context.make(Identity, identity),
        );

        assert.strictEqual(response.status, 200);
        assert.deepEqual(await response.json(), {
          instanceId: "portable",
          paused: false,
          globallyPaused: false,
        });
      }
    } finally {
      await dispose();
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  }, 120_000);
});
