// @effect-diagnostics unstableApiUsage:off
import { describe, expect, it } from "@effect/vitest";
import type { PersistedJob } from "@monque/core";
import { ORPCError } from "@orpc/client";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Schema from "effect/Schema";
import { ObjectId } from "mongodb";

import { createManagementEffectHandler } from "../../src/index.js";
import type { ManagementEffectOptions } from "../../src/index.js";
import { makeOfflineScheduler } from "../setup/scheduler.js";

const job = fromPartial<PersistedJob>({
  _id: new ObjectId(),
  name: "mail",
  data: { secret: "hidden" },
  status: "pending",
  nextRunAt: new Date(0),
  failCount: 0,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

const jobPath = `/api/v1/jobs/${job._id.toHexString()}`;
const decodePayload = Schema.decodeUnknownEffect(Schema.Struct({ payload: Schema.Unknown }));

const makeOptions = (overrides: Partial<ManagementEffectOptions> = {}) =>
  makeOfflineScheduler("options").pipe(
    Effect.map((scheduler): ManagementEffectOptions => ({
      monque: { ...scheduler, getJob: () => Effect.succeed(job) },
      ...overrides,
    })),
  );

const makeClient = (options: ManagementEffectOptions) => {
  const handler = createManagementEffectHandler(options);

  return (path: string, init: RequestInit = {}) =>
    handler.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(new Request(`http://localhost${path}`, init)),
      ),
      Effect.map((response) => HttpServerResponse.toWeb(response)),
    );
};

const readText = (response: Response) => Effect.promise(async () => await response.text());

const readPayload = (send: ReturnType<typeof makeClient>) =>
  send(jobPath).pipe(
    Effect.flatMap((response) => Effect.promise(async () => await response.json())),
    Effect.flatMap(decodePayload),
    Effect.map(({ payload }) => payload),
  );

describe("options that change while the handler runs", () => {
  it.effect("rejects mutations as soon as the application becomes read-only", () =>
    Effect.gen(function* toggleReadOnly() {
      const options = yield* makeOptions();
      options.monque = { ...options.monque, retryJob: () => Effect.succeed(job) };
      const send = makeClient(options);
      const before = yield* send(`${jobPath}/actions/retry`, { method: "POST" });
      options.readOnly = true;
      const after = yield* send(`${jobPath}/actions/retry`, { method: "POST" });

      expect([before.status, after.status]).toStrictEqual([200, 403]);
    }),
  );

  it.effect("uses serializers and authorization that the application adds later", () =>
    Effect.gen(function* addHooks() {
      const options = yield* makeOptions({ serializePayloadByJobName: {} });
      const send = makeClient(options);
      const plain = yield* readPayload(send);
      options.serializePayload = () => Effect.succeed("default");
      const byDefault = yield* readPayload(send);
      options.serializePayloadByJobName = { mail: () => Effect.succeed("mail") };
      const byName = yield* readPayload(send);
      options.authorize = () => Effect.succeed(false);
      const denied = yield* send(jobPath);

      expect([plain, byDefault, byName]).toStrictEqual([{ secret: "hidden" }, "default", "mail"]);
      expect(denied.status).toBe(403);
    }),
  );

  it.effect("checks capabilities in parallel as soon as the application allows it", () =>
    Effect.gen(function* parallelChecks() {
      let open = 0;
      let mostOpen = 0;

      const options = yield* makeOptions({
        context: () => Effect.succeed("operator"),
        authorize: () =>
          Effect.gen(function* countOpenChecks() {
            open += 1;
            mostOpen = Math.max(mostOpen, open);
            yield* Effect.yieldNow;
            open -= 1;

            return true;
          }),
      });

      const send = makeClient(options);
      yield* send("/api/v1/capabilities");
      const sequential = mostOpen;
      options.parallelCapabilityChecks = true;
      yield* send("/api/v1/capabilities");

      expect(sequential).toBe(1);
      expect(mostOpen).toBeGreaterThan(1);
    }),
  );

  it.effect("uses the default serializer for a job name without a value", () =>
    Effect.gen(function* emptySerializer() {
      const options = yield* makeOptions({
        serializePayload: () => Effect.succeed("default"),
        serializePayloadByJobName: fromAny({ mail: undefined }),
        context: () => Effect.succeed("operator"),
      });

      expect(yield* readPayload(makeClient(options))).toBe("default");
    }),
  );

  it.effect("does not read the default serializer of a job that has its own", () =>
    Effect.gen(function* unusedDefault() {
      const options = yield* makeOptions({
        serializePayloadByJobName: { mail: () => Effect.succeed("mail") },
        context: () => Effect.succeed("operator"),
      });

      Object.defineProperty(options, "serializePayload", {
        get: () => {
          throw new Error("No default serializer");
        },
      });

      expect(yield* readPayload(makeClient(options))).toBe("mail");
    }),
  );

  it.effect("uses a serializer that is not enumerable", () =>
    Effect.gen(function* hiddenSerializer() {
      const serializers: NonNullable<ManagementEffectOptions["serializePayloadByJobName"]> = {};
      Object.defineProperty(serializers, "mail", { value: () => Effect.succeed("redacted") });

      const options = yield* makeOptions({
        serializePayloadByJobName: serializers,
        context: () => Effect.succeed("operator"),
      });

      expect(yield* readPayload(makeClient(options))).toBe("redacted");
    }),
  );
});

describe("options of a class", () => {
  it.effect("reads the getters of its prototype", () =>
    Effect.gen(function* inheritedOptions() {
      const { monque } = yield* makeOptions();

      class Options implements ManagementEffectOptions {
        public readonly monque = { ...monque, retryJob: () => Effect.succeed(job) };

        private readonly origin = "https://ops.example.com";

        get trustedOrigins(): string[] {
          return [this.origin];
        }

        get maxBodySize(): number {
          return this.trustedOrigins.length;
        }
      }

      const send = makeClient(new Options());
      const retry = `${jobPath}/actions/retry`;
      const headers = { origin: "https://ops.example.com" };
      const trusted = yield* send(retry, { method: "POST", headers });

      const oversized = yield* send(`${jobPath}/actions/reschedule`, {
        body: JSON.stringify({ nextRunAt: "2026-06-01T08:00:00.000Z" }),
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
      });

      expect([trusted.status, oversized.status]).toStrictEqual([200, 413]);
    }),
  );
});

const defect = new ORPCError("FORBIDDEN", { message: "secret policy" });

describe("defects", () => {
  it.effect.each<[string, Partial<ManagementEffectOptions>]>([
    ["authorize returns a defect", { authorize: () => Effect.die(defect) }],
    [
      "authorize throws",
      {
        authorize: () => {
          throw defect;
        },
      },
    ],
    [
      "serializePayload throws",
      {
        serializePayload: () => {
          throw defect;
        },
      },
    ],
  ])("stay internal when %s", ([, hooks]) =>
    Effect.gen(function* hookDefect() {
      const options = yield* makeOptions({ ...hooks, context: () => Effect.succeed("operator") });
      const response = yield* makeClient(options)(jobPath);

      expect(response.status).toBe(500);
      expect(yield* readText(response)).not.toContain("secret");
    }),
  );

  it.effect.each(["getJob", "retryJob"] as const)(
    "of the getter of %s stay internal and do not affect other endpoints",
    (method) =>
      Effect.gen(function* methodGetterDefect() {
        const options = yield* makeOptions();
        options.monque = { ...options.monque, retryJob: () => Effect.succeed(job) };
        Object.defineProperty(options.monque, method, {
          get: () => {
            throw defect;
          },
        });
        const send = makeClient(options);
        const response = yield* send(`${jobPath}/actions/retry`, { method: "POST" });
        const health = yield* send("/api/v1/health");

        expect([response.status, health.status]).toStrictEqual([500, 200]);
        expect(yield* readText(response)).not.toContain("secret");
      }),
  );

  it.effect("stay internal when the scheduler throws", () =>
    Effect.gen(function* facadeDefect() {
      const options = yield* makeOptions();
      options.monque = {
        ...options.monque,
        getJob: () => {
          throw defect;
        },
      };

      const response = yield* makeClient(options)(jobPath);

      expect(response.status).toBe(500);
      expect(yield* readText(response)).not.toContain("secret");
    }),
  );

  it.effect.each(["monque", "readOnly", "authorize", "serializePayload"] as const)(
    "stay internal when the getter of %s throws",
    (name) =>
      Effect.gen(function* getterDefect() {
        const options = yield* makeOptions({ context: () => Effect.succeed("operator") });
        options.monque = { ...options.monque, retryJob: () => Effect.succeed(job) };
        const send = makeClient(options);
        Object.defineProperty(options, name, {
          get: () => {
            throw defect;
          },
        });

        const response = yield* send(`${jobPath}/actions/retry`, { method: "POST" });

        expect(response.status).toBe(500);
        expect(yield* readText(response)).not.toContain("secret");
      }),
  );
});

describe("parallel hooks", () => {
  it.live.each(["interrupted", "failed"] as const)(
    "finish before the request scope closes when the request is %s",
    (end) =>
      Effect.gen(function* joinHooks() {
        const events: string[] = [];
        const started = yield* Deferred.make<string>();
        const finishHook = Effect.sync(() => events.push("hook finished"));
        let checks = 0;

        const options = yield* makeOptions({
          parallelCapabilityChecks: true,
          context: () => Effect.succeed("operator"),
          authorize: ({ action }) =>
            Effect.gen(function* authorizeAction() {
              checks += 1;

              if (action === "cancel") {
                yield* Deferred.succeed(started, "started");

                return yield* end === "failed" ? Effect.fail("policy offline") : Effect.never;
              }

              return yield* Effect.never;
            }).pipe(
              Effect.onInterrupt(() =>
                Effect.sleep(action === "read" ? "20 millis" : 0).pipe(Effect.andThen(finishHook)),
              ),
            ),
        });

        options.monque = { ...options.monque, cancelJob: () => Effect.succeed(job) };

        const request = yield* Effect.addFinalizer(() =>
          Effect.sync(() => events.push("scope closed")),
        ).pipe(
          Effect.andThen(makeClient(options)("/api/v1/capabilities")),
          Effect.scoped,
          Effect.forkChild({ startImmediately: true }),
        );

        yield* Deferred.await(started);
        yield* end === "failed" ? Fiber.await(request) : Fiber.interrupt(request);

        expect(checks).toBeGreaterThan(1);
        expect(events).toStrictEqual([
          ...Array.from({ length: end === "failed" ? checks - 1 : checks }, () => "hook finished"),
          "scope closed",
        ]);
      }),
  );
});

describe("interrupted request", () => {
  it.live("waits for its hooks before it closes the request scope", () =>
    Effect.gen(function* interruptRequest() {
      const events: string[] = [];
      const started = yield* Deferred.make<string>();

      const options = yield* makeOptions({
        context: () => Effect.succeed("operator"),
        authorize: () =>
          Deferred.succeed(started, "started").pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() =>
              Effect.sleep("20 millis").pipe(
                Effect.andThen(Effect.sync(() => events.push("hook finished"))),
              ),
            ),
          ),
      });

      const request = yield* Effect.addFinalizer(() =>
        Effect.sync(() => events.push("scope closed")),
      ).pipe(
        Effect.andThen(makeClient(options)(jobPath)),
        Effect.scoped,
        Effect.forkChild({ startImmediately: true }),
      );

      yield* Deferred.await(started);
      yield* Fiber.interrupt(request);

      expect(events).toStrictEqual(["hook finished", "scope closed"]);
    }),
  );
});

describe("scheduler facade", () => {
  it.effect("keeps the object that owns a method", () =>
    Effect.gen(function* facadeOwner() {
      const options = yield* makeOptions({ context: () => Effect.succeed("operator") });
      const owner = { allowed: true, found: job };

      const host: ManagementEffectOptions & typeof owner = {
        ...owner,
        ...options,
        monque: Object.assign(options.monque, {
          ...owner,
          getJob(this: typeof owner) {
            return Effect.succeed(this.found);
          },
        }),
        authorize(this: typeof owner) {
          return Effect.succeed(this.allowed);
        },
      };

      const response = yield* makeClient(host)(jobPath);

      expect(response.status).toBe(200);
    }),
  );

  it.effect("runs in the span of the request", () =>
    Effect.gen(function* facadeSpan() {
      const spans: string[] = [];
      const options = yield* makeOptions();
      options.monque = {
        ...options.monque,
        getJob: () =>
          Effect.gen(function* recordSpan() {
            spans.push((yield* Effect.currentSpan).name);

            return job;
          }).pipe(Effect.orDie),
      };

      yield* makeClient(options)(jobPath).pipe(Effect.withSpan("host.request"));

      expect(spans).toStrictEqual(["host.request"]);
    }),
  );
});
