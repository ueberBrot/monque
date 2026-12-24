// @effect-diagnostics unstableApiUsage:off
import * as NodeSdk from "@effect/opentelemetry/NodeSdk";
import { describe, expect, it } from "@effect/vitest";
import { context, trace, TraceFlags } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import type { ReadableSpan, SpanProcessor } from "@opentelemetry/sdk-trace";
import { fromPartial } from "@total-typescript/shoehorn";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Tracer from "effect/Tracer";
import { ObjectId } from "mongodb";
import type { Collection } from "mongodb";

import { MonqueScheduler } from "@/index.js";
import { makeTelemetry } from "@/telemetry.js";
import { claimOnce, fakeDb, processingJob } from "@tests/setup/fake-db.js";

type InsertResult = Awaited<ReturnType<Collection["insertOne"]>>;

const parentName = ({ parent }: Tracer.NativeSpan) =>
  Option.isSome(parent) && parent.value._tag === "Span" ? parent.value.name : undefined;

const recordSpans = () => {
  const spans: Tracer.NativeSpan[] = [];

  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);

      return span;
    },
  });

  return {
    spans,
    tracer,
    find: (name: string) => spans.find((span) => span.name === name),
    parentsOf: (name: string) =>
      spans.flatMap((span) => (span.name === name ? [parentName(span)] : [])),
  };
};

/** A scheduler that finds one job. */
const acquireWithJob = Effect.suspend(() =>
  MonqueScheduler.make(
    fakeDb({
      findOneAndUpdate: claimOnce(processingJob("mail")),
      insertOne: async () =>
        await Promise.resolve(fromPartial<InsertResult>({ insertedId: new ObjectId() })),
    }),
    { skipIndexCreation: true, defaultWorkerConcurrency: 1 },
  ),
);

/** Run the job until its result is stored. */
const finishJob = Effect.fnUntraced(function* finishJob<E>(
  worker: Effect.Effect<void, E>,
  beforeRegister: <A, E2, R>(effect: Effect.Effect<A, E2, R>) => Effect.Effect<A, E2, R> = (
    effect,
  ) => effect,
) {
  const finished = yield* Deferred.make<undefined>();
  const scheduler = yield* acquireWithJob;
  yield* scheduler
    .register("mail", () => worker.pipe(Effect.ensuring(Deferred.succeed(finished, undefined))))
    .pipe(beforeRegister);
  yield* scheduler.start;
  yield* Deferred.await(finished);
  yield* scheduler.dispose;

  return scheduler;
});

/** The OpenTelemetry setup of an application, with the spans that finished. */
const openTelemetryBridge = Effect.gen(function* installOpenTelemetry() {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      context.disable();
    }),
  );

  const finished: ReadableSpan[] = [];

  const spanProcessor: SpanProcessor = {
    onStart: () => {},
    onEnd: (span) => {
      finished.push(span);
    },
    forceFlush: async () => {
      await Promise.resolve();
    },
    shutdown: async () => {
      await Promise.resolve();
    },
  };

  return { finished, layer: NodeSdk.layer(() => ({ spanProcessor })) };
});

describe("telemetry", () => {
  it.effect("makes the span of the caller the parent, not the span that made the scheduler", () =>
    Effect.gen(function* callerParents() {
      const { tracer, parentsOf } = recordSpans();
      yield* Effect.gen(function* enqueueJobs() {
        const scheduler = yield* acquireWithJob.pipe(Effect.withSpan("startup"));
        yield* scheduler.enqueue("mail", {}).pipe(Effect.withSpan("request"));
        yield* scheduler.enqueue("mail", {});
      }).pipe(Effect.withTracer(tracer));
      expect(parentsOf("monque.intake.enqueue")).toStrictEqual(["request", undefined]);
    }),
  );

  it.effect("carries spans through a job to its worker, but not from the caller of start", () =>
    Effect.gen(function* workerParents() {
      const { tracer, parentsOf } = recordSpans();
      yield* finishJob(
        Effect.yieldNow.pipe(Effect.withSpan("send mail")),
        Effect.withSpan("registration"),
      ).pipe(Effect.withSpan("startup"), Effect.withTracer(tracer));
      expect(
        [
          "monque.dispatch",
          "monque.claim.acquire",
          "monque.execution",
          "monque.worker",
          "send mail",
        ].map((name) => parentsOf(name)[0]),
      ).toStrictEqual([
        undefined,
        "monque.dispatch",
        "monque.dispatch",
        "monque.execution",
        "monque.worker",
      ]);
    }),
  );

  it.effect("starts a new trace for background work that a caller triggers", () =>
    Effect.gen(function* triggeredBackgroundWork() {
      const { tracer, parentsOf } = recordSpans();

      yield* Effect.contextWith((caller: Context.Context<never>) =>
        Effect.sync(() => {
          const { instrumentation, runCall } = makeTelemetry(caller);
          runCall(caller, () => {
            instrumentation.start("dispatch", { background: true });
            instrumentation.start("intake.enqueue", { background: false });
          });
        }),
      ).pipe(Effect.withSpan("request"), Effect.withTracer(tracer));

      expect(parentsOf("monque.dispatch")).toStrictEqual([undefined]);
      expect(parentsOf("monque.intake.enqueue")).toStrictEqual(["request"]);
    }),
  );

  it.effect("makes an enqueue inside a worker a child of the span around it", () =>
    Effect.gen(function* nestedEnqueue() {
      const { tracer, parentsOf } = recordSpans();
      const finished = yield* Deferred.make<undefined>();
      yield* Effect.gen(function* chainJobs() {
        const scheduler = yield* acquireWithJob;
        yield* scheduler.register("mail", () =>
          scheduler
            .enqueue("receipt", {})
            .pipe(
              Effect.andThen(scheduler.enqueue("receipt", {}).pipe(Effect.withSpan("follow up"))),
              Effect.ensuring(Deferred.succeed(finished, undefined)),
            ),
        );
        yield* scheduler.start;
        yield* Deferred.await(finished);
        yield* scheduler.dispose;
      }).pipe(Effect.withTracer(tracer));
      expect(parentsOf("monque.intake.enqueue")).toStrictEqual(["monque.worker", "follow up"]);
    }),
  );

  it.effect("counts operations in the registry of the application, with its attributes", () =>
    Effect.gen(function* applicationMetrics() {
      const registry: Metric.MetricRegistry = new Map();
      const { tracer, find } = recordSpans();
      yield* finishJob(Effect.fail("offline")).pipe(
        Effect.provideService(Metric.MetricRegistry, registry),
        Effect.provideService(Metric.CurrentMetricAttributes, { region: "eu" }),
        Effect.withTracer(tracer),
      );

      const metrics = yield* Metric.snapshot.pipe(
        Effect.provideService(Metric.MetricRegistry, registry),
      );

      const attributes = { region: "eu", operation: "worker", outcome: "failure" };
      expect(metrics).toContainEqual(
        expect.objectContaining({
          attributes,
          id: "monque.operations",
          state: { count: 1, incremental: true },
        }),
      );
      expect(metrics).toContainEqual(
        expect.objectContaining({
          id: "monque.operation.duration",
          attributes: { ...attributes, time_unit: "milliseconds" },
        }),
      );
      expect(find("monque.worker")?.status).toMatchObject({ exit: Exit.fail("offline") });
      expect(find("monque.worker")?.attributes.get("outcome")).toBe("failure");
    }),
  );

  it.effect("ends the span of an interrupted worker as interrupted", () =>
    Effect.gen(function* interruptedWorker() {
      const { tracer, find } = recordSpans();
      yield* finishJob(Effect.interrupt).pipe(Effect.withTracer(tracer));
      const status = find("monque.worker")?.status;
      expect(find("monque.worker")?.attributes.get("outcome")).toBe("interrupted");
      expect(status?._tag === "Ended" && Exit.hasInterrupts(status.exit)).toBe(true);
    }),
  );

  it.effect("keeps the error of a worker that fails with an AbortError", () =>
    Effect.gen(function* abortedWorker() {
      const { tracer, find } = recordSpans();
      yield* finishJob(Effect.fail(new DOMException("Stopped", "AbortError"))).pipe(
        Effect.withTracer(tracer),
      );
      expect(find("monque.worker")?.attributes.get("outcome")).toBe("interrupted");
      expect(find("monque.worker")?.events).toStrictEqual([
        [
          "exception",
          expect.any(BigInt),
          expect.objectContaining({
            "exception.type": "AbortError",
            "exception.message": "Stopped",
          }),
        ],
      ]);
    }),
  );

  it.effect("still counts an operation when its span cannot end", () =>
    Effect.gen(function* failingSpan() {
      const registry: Metric.MetricRegistry = new Map();

      const tracer = Tracer.make({
        span: (options) =>
          Object.assign(new Tracer.NativeSpan(options), {
            end: () => {
              throw new Error("processor failed");
            },
          }),
      });

      yield* finishJob(Effect.void).pipe(
        Effect.provideService(Metric.MetricRegistry, registry),
        Effect.withTracer(tracer),
      );

      const metrics = yield* Metric.snapshot.pipe(
        Effect.provideService(Metric.MetricRegistry, registry),
      );

      expect(metrics).toContainEqual(
        expect.objectContaining({
          id: "monque.operations",
          attributes: { operation: "worker", outcome: "success" },
        }),
      );
    }),
  );

  it.live("activates its spans for OpenTelemetry code in workers and database drivers", () =>
    Effect.gen(function* activeSpans() {
      const { finished, layer } = yield* openTelemetryBridge;
      const active: (string | undefined)[] = [];

      const recordActive = () => {
        active.push(trace.getActiveSpan()?.spanContext().spanId);
      };

      yield* Effect.gen(function* tracedJobs() {
        const scheduler = yield* MonqueScheduler.make(
          fakeDb({
            insertOne: async () => {
              await Promise.resolve();
              recordActive();

              return fromPartial<InsertResult>({ insertedId: new ObjectId() });
            },
          }),
          { skipIndexCreation: true },
        );

        yield* scheduler.enqueue("mail", {}).pipe(Effect.withSpan("request"));
        yield* finishJob(Effect.sync(recordActive));
      }).pipe(Effect.scoped, Effect.provide(layer));

      const find = (name: string) => finished.find((span) => span.name === name);
      const idOf = (name: string) => find(name)?.spanContext().spanId;
      expect(idOf("monque.intake.enqueue")).toBeDefined();
      expect(active).toStrictEqual([idOf("monque.intake.enqueue"), idOf("monque.worker")]);
      expect(find("monque.intake.enqueue")?.parentSpanContext?.spanId).toBe(idOf("request"));
    }),
  );

  it.effect("joins an active OpenTelemetry span, except for background work", () =>
    Effect.gen(function* activeRequest() {
      const { finished, layer } = yield* openTelemetryBridge;

      const request = trace.wrapSpanContext({
        traceId: "0af7651916cd43dd8448eb211c80319c",
        spanId: "b7ad6b7169203331",
        traceFlags: TraceFlags.SAMPLED,
      });

      yield* Effect.contextWith((services: Context.Context<never>) =>
        Effect.promise(async () => {
          const { instrumentation } = makeTelemetry(services);
          await context.with(trace.setSpan(context.active(), request), async () => {
            const background = instrumentation.start("dispatch", { background: true });
            const called = instrumentation.start("intake.enqueue", { background: false });
            await background.end({ outcome: "success", durationMs: 1 });
            await called.end({ outcome: "success", durationMs: 1 });
          });
        }),
      ).pipe(Effect.provide(layer));

      expect(
        finished.map(({ name, parentSpanContext }) => [name, parentSpanContext?.spanId]),
      ).toStrictEqual([
        ["monque.dispatch", undefined],
        ["monque.intake.enqueue", request.spanContext().spanId],
      ]);
    }),
  );
});
