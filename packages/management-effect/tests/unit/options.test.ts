// @effect-diagnostics unstableApiUsage:off
import { describe, expect, it } from "@effect/vitest";
import { ConnectionError, JobStateError } from "@monque/core";
import type { Job } from "@monque/core";
import { ManagementError } from "@monque/management";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import { ObjectId } from "mongodb";

import { createManagementEffectHandler } from "../../src/index.js";
import type { ManagementEffectOptions, ManagementEffects } from "../../src/index.js";
import { makeOfflineScheduler } from "../setup/scheduler.js";

const job = fromPartial<Job>({
  _id: new ObjectId(),
  name: "mail",
  data: { secret: "hidden" },
  status: "pending",
  nextRunAt: new Date(0),
  failCount: 0,
  priority: 0,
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
        HttpServerRequest.fromWeb(new Request(new URL(path, "http://localhost"), init)),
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

/** Starts a request whose `authorize` hook ends 20 ms after its interruption. */
const startSlowRequest = (init: RequestInit = {}) =>
  Effect.gen(function* startRequest() {
    const events: string[] = [];
    const record = (event: string) => Effect.sync(() => events.push(event));
    const started = yield* Deferred.make<string>();
    const finishHook = Effect.sleep("20 millis").pipe(Effect.andThen(record("hook finished")));

    const options = yield* makeOptions({
      authorize: () =>
        Deferred.succeed(started, "started").pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => finishHook),
        ),
    });

    const request = yield* Effect.addFinalizer(() => record("scope closed")).pipe(
      Effect.andThen(makeClient(options)(jobPath, init)),
      Effect.scoped,
      Effect.forkChild({ startImmediately: true }),
    );

    yield* Deferred.await(started);

    return { events, request };
  });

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

  // `{}` inherits a `constructor`, which is not a serializer.
  it.effect.each(["constructor", "mail"])(
    "uses the default serializer when the job name %s has none of its own",
    (name) =>
      Effect.gen(function* missingSerializer() {
        const options = yield* makeOptions({
          serializePayload: () => Effect.succeed("default"),
          serializePayloadByJobName: fromAny({ mail: undefined }),
        });

        options.monque = { ...options.monque, getJob: () => Effect.succeed({ ...job, name }) };

        expect(yield* readPayload(makeClient(options))).toBe("default");
      }),
  );
});

describe("options", () => {
  it.effect.each([
    ["https://ops.example.com:3000", undefined, 200],
    ["https://evil.example", undefined, 403],
    ["https://ops.example.com", "evil.example", 403],
  ] as const)("can limit the hosts for %s with the header %s", ([origin, host, status]) =>
    Effect.gen(function* limitHosts() {
      const options = yield* makeOptions({ allowedHosts: ["ops.example.com"] });

      const response = yield* makeClient(options)(`${origin}/api/v1/health`, {
        headers: host === undefined ? {} : { host },
      });

      expect(response.status).toBe(status);
    }),
  );

  it.effect("can have a serializer that is not enumerable", () =>
    Effect.gen(function* hiddenSerializer() {
      const serializers: NonNullable<ManagementEffectOptions["serializePayloadByJobName"]> = {};
      Object.defineProperty(serializers, "hidden", { value: "redacted" });
      Object.defineProperty(serializers, "mail", {
        value(this: { hidden: string }) {
          return Effect.succeed(this.hidden);
        },
      });

      const options = yield* makeOptions({
        serializePayloadByJobName: serializers,
      });

      expect(yield* readPayload(makeClient(options))).toBe("redacted");
    }),
  );

  it.effect("can be a class with getters", () =>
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

      const untrusted = yield* send(retry, {
        method: "POST",
        headers: { origin: "https://evil.example" },
      });

      const oversized = yield* send(`${jobPath}/actions/reschedule`, {
        body: JSON.stringify({ nextRunAt: "2026-06-01T08:00:00.000Z" }),
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
      });

      expect([trusted.status, untrusted.status, oversized.status]).toStrictEqual([200, 403, 413]);
    }),
  );
});

const defect = new ManagementError(403, "secret policy");

describe("defects", () => {
  it.effect("log the cause of a 500 with the logger of the request", () => {
    const messages: unknown[] = [];

    const logger = Logger.make(({ message }) => {
      messages.push(message);
    });

    return Effect.gen(function* logFailure() {
      const failure = new Error("Policy failed");
      const send = makeClient(yield* makeOptions({ authorize: () => Effect.fail(failure) }));
      const response = yield* send(jobPath);
      expect(response.status).toBe(500);
      expect(messages).toStrictEqual([["The Management API failed", failure]]);
    }).pipe(Effect.provide(Logger.layer([logger])));
  });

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
    [
      "the scheduler throws",
      {
        monque: fromPartial({
          getJob: () => {
            throw defect;
          },
        }),
      },
    ],
  ])("stay internal when %s", ([, overrides]) =>
    Effect.gen(function* hostDefect() {
      const options = yield* makeOptions({
        ...overrides,
      });

      const response = yield* makeClient(options)(jobPath);

      expect(response.status).toBe(500);
      expect(yield* readText(response)).not.toContain("secret");
    }),
  );

  it.effect("of the getter of an action stay internal and do not affect other endpoints", () =>
    Effect.gen(function* methodGetterDefect() {
      const options = yield* makeOptions();
      Object.defineProperty(options.monque, "retryJob", {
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

  it.effect.each(["monque", "readOnly", "authorize", "serializePayload", "serializeText"] as const)(
    "stay internal when the getter of %s throws",
    (name) =>
      Effect.gen(function* getterDefect() {
        const options = yield* makeOptions();
        options.monque = {
          ...options.monque,
          retryJob: () => Effect.succeed({ ...job, uniqueKey: "key" }),
        };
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

it.effect.each([
  "allowedHosts",
  "authorize",
  "readOnly",
  "serializePayload",
  "serializePayloadByJobName",
  "serializeText",
])("does not treat null as a missing %s", (name) =>
  Effect.gen(function* nullOption() {
    const options = yield* makeOptions();
    Object.defineProperty(options, name, { value: null });

    expect(() => createManagementEffectHandler(options)).toThrow(
      new TypeError(`${name} must not be null`),
    );
  }),
);

it.effect.each([
  { name: "prefix", value: "/monque", advice: "Use basePath instead" },
  { name: "context", value: () => Effect.void, advice: "services of the request" },
])("rejects the $name option of 0.x", ({ name, value, advice }) =>
  Effect.gen(function* removedOption() {
    const options = { ...(yield* makeOptions()), [name]: value };

    expect(() => createManagementEffectHandler(options)).toThrow(advice);
  }),
);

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

describe("a request that ends early", () => {
  it.live("waits for its hook after an interruption", () =>
    Effect.gen(function* interruptRequest() {
      const { events, request } = yield* startSlowRequest();
      yield* Fiber.interrupt(request);

      expect(events).toStrictEqual(["hook finished", "scope closed"]);
    }),
  );

  it.live("stops its hook when the signal of the web request aborts", () =>
    Effect.gen(function* abortRequest() {
      const { events, request } = yield* Effect.scoped(
        Effect.abortSignal.pipe(Effect.flatMap((signal) => startSlowRequest({ signal }))),
      );

      yield* Fiber.await(request);

      expect(events).toStrictEqual(["hook finished", "scope closed"]);
    }),
  );
});

describe("scheduler facade", () => {
  it.effect.each<[string, ManagementEffects["cancelJob"], number, string]>([
    [
      "rejects the action",
      () => Effect.fail(new JobStateError("Job was claimed", "", "processing", "cancel")),
      409,
      "Job was claimed",
    ],
    [
      "is offline",
      () => Effect.fail(new ConnectionError("Database unavailable")),
      500,
      "Internal server error",
    ],
    ["does not have the action", undefined, 403, "Unsupported action"],
  ])("answers with its error when it %s", ([, cancelJob, status, error]) =>
    Effect.gen(function* facadeFailure() {
      const options = yield* makeOptions();
      options.monque = { ...options.monque, cancelJob };
      const response = yield* makeClient(options)(`${jobPath}/actions/cancel`, { method: "POST" });

      expect(response.status).toBe(status);
      expect(yield* readText(response)).toBe(JSON.stringify({ error }));
    }),
  );

  it.effect("keeps the object that owns a method", () =>
    Effect.gen(function* facadeOwner() {
      const options = yield* makeOptions();
      const owner = { allowed: true, found: job, payload: "redacted" };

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
        serializePayload(this: typeof owner) {
          return Effect.succeed(this.payload);
        },
      };

      expect(yield* readPayload(makeClient(host))).toBe("redacted");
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
