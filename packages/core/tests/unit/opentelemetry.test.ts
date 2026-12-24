import { context, metrics, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { AlwaysOffSampler, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openTelemetry } from "@/opentelemetry.js";
import { Monque } from "@/scheduler/monque.js";
import type { MonqueInstrumentation, MonqueOperationResult } from "@/scheduler/types.js";
import { createMockContext } from "@tests/factories";
import { makeTelemetryHost } from "@tests/setup/telemetry.js";

const insertResult = { acknowledged: true, insertedId: new ObjectId() };

const makeScheduler = (instrumentation: MonqueInstrumentation) => {
  const { collection, mockCollection } = createMockContext();
  mockCollection.insertOne.mockResolvedValue(insertResult);

  const scheduler = new Monque(fromPartial<Db>({ collection: () => collection }), {
    instrumentation,
    skipIndexCreation: true,
  });

  return { scheduler, mockCollection };
};

const finishWorker = async (
  instrumentation: MonqueInstrumentation,
  result: MonqueOperationResult,
) => {
  await instrumentation.start("worker", { background: false }).end(result);
};

describe("OpenTelemetry", () => {
  let host: ReturnType<typeof makeTelemetryHost>;

  beforeEach(() => {
    host = makeTelemetryHost();
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  });

  afterEach(async () => {
    context.disable();
    trace.disable();
    metrics.disable();
    await host.shutdown();
  });

  it("makes the request the parent of an operation, and the operation active for its code", async () => {
    const { tracerProvider, spanExporter } = host;
    const { scheduler, mockCollection } = makeScheduler(openTelemetry({ tracerProvider }));
    let activeSpanId: string | undefined;
    mockCollection.insertOne.mockImplementation(async () => {
      await Promise.resolve();
      activeSpanId = trace.getActiveSpan()?.spanContext().spanId;

      return insertResult;
    });
    await scheduler.initialize();
    const request = tracerProvider.getTracer("application").startSpan("request");
    await context.with(trace.setSpan(context.active(), request), async () => {
      await scheduler.enqueue("email", { secret: "never exported" });
    });
    await scheduler.dispose();

    const span = spanExporter
      .getFinishedSpans()
      .find(({ name }) => name === "monque.intake.enqueue");

    expect(span?.parentSpanContext?.spanId).toBe(request.spanContext().spanId);
    expect(span?.spanContext().spanId).toBe(activeSpanId);
    expect(span?.attributes).toStrictEqual({ outcome: "success" });
  });

  it("starts a new trace for background work", async () => {
    const { tracerProvider, spanExporter } = host;
    const instrumentation = openTelemetry({ tracerProvider });
    const request = tracerProvider.getTracer("application").startSpan("request");
    await context.with(trace.setSpan(context.active(), request), async () => {
      await instrumentation
        .start("dispatch", { background: true })
        .end({ outcome: "success", durationMs: 1 });
    });
    const [span] = spanExporter.getFinishedSpans();
    expect(span?.name).toBe("monque.dispatch");
    expect(span?.parentSpanContext).toBeUndefined();
    expect(span?.spanContext().traceId).not.toBe(request.spanContext().traceId);
  });

  it("marks a failure as an error, but not an interruption", async () => {
    const { tracerProvider, spanExporter } = host;
    const instrumentation = openTelemetry({ tracerProvider });
    await finishWorker(instrumentation, { outcome: "failure", error: "offline", durationMs: 1 });
    await finishWorker(instrumentation, {
      outcome: "interrupted",
      error: new DOMException("Stopped", "AbortError"),
      durationMs: 1,
    });
    await finishWorker(instrumentation, { outcome: "interrupted", durationMs: 1 });
    await finishWorker(instrumentation, { outcome: "failure", error: undefined, durationMs: 1 });

    expect(
      spanExporter.getFinishedSpans().map(({ attributes, events, status }) => ({
        ...attributes,
        status,
        exceptions: events.map((event) => event.attributes?.["exception.message"]),
      })),
    ).toStrictEqual([
      {
        outcome: "failure",
        status: { code: SpanStatusCode.ERROR, message: "offline" },
        exceptions: ["offline"],
      },
      { outcome: "interrupted", status: { code: SpanStatusCode.UNSET }, exceptions: ["Stopped"] },
      { outcome: "interrupted", status: { code: SpanStatusCode.UNSET }, exceptions: [] },
      {
        outcome: "failure",
        status: { code: SpanStatusCode.ERROR, message: "undefined" },
        exceptions: ["undefined"],
      },
    ]);
  });

  it("counts and times operations by operation and outcome only", async () => {
    const instrumentation = openTelemetry({ meterProvider: host.meterProvider });
    await finishWorker(instrumentation, { outcome: "success", durationMs: 25 });
    await finishWorker(instrumentation, { outcome: "success", durationMs: 90_000 });
    await finishWorker(instrumentation, {
      outcome: "failure",
      error: new Error("x"),
      durationMs: 3,
    });

    await expect(host.readCounts()).resolves.toStrictEqual([
      { operation: "worker", outcome: "success", value: 2 },
      { operation: "worker", outcome: "failure", value: 1 },
    ]);
    await expect(host.readDurations()).resolves.toStrictEqual([
      { operation: "worker", outcome: "success", unit: "ms", count: 2, sum: 90_025 },
      { operation: "worker", outcome: "failure", unit: "ms", count: 1, sum: 3 },
    ]);
  });

  it("uses global providers that the application registers later", async () => {
    const instrumentation = openTelemetry();
    await finishWorker(instrumentation, { outcome: "success", durationMs: 1 });
    trace.setGlobalTracerProvider(host.tracerProvider);
    metrics.setGlobalMeterProvider(host.meterProvider);
    await finishWorker(instrumentation, { outcome: "success", durationMs: 1 });

    expect(host.spanExporter.getFinishedSpans()).toHaveLength(1);
    await expect(host.readCounts()).resolves.toHaveLength(1);
  });

  it("still counts an operation when a span processor of the application throws", async () => {
    vi.spyOn(SimpleSpanProcessor.prototype, "onEnd").mockImplementationOnce(() => {
      throw new Error("processor failed");
    });
    const instrumentation = openTelemetry(host);

    await expect(
      finishWorker(instrumentation, { outcome: "success", durationMs: 1 }),
    ).rejects.toThrow("processor failed");
    await expect(host.readCounts()).resolves.toHaveLength(1);
  });

  it("keeps the decision of the application not to sample", async () => {
    const tracerProvider = new TracerProvider({ sampler: new AlwaysOffSampler() });
    const { scheduler, mockCollection } = makeScheduler(openTelemetry({ tracerProvider }));
    let flags: number | undefined;
    mockCollection.insertOne.mockImplementation(async () => {
      flags = trace.getActiveSpan()?.spanContext().traceFlags;

      return await Promise.resolve(insertResult);
    });
    await scheduler.initialize();
    await scheduler.enqueue("email", {});
    await scheduler.dispose();
    await tracerProvider.shutdown();
    expect(flags).toBe(0);
  });

  it("still counts an operation when its span cannot be exported", async () => {
    vi.spyOn(host.spanExporter, "export").mockImplementation(() => {
      throw new Error("export unavailable");
    });
    const { scheduler } = makeScheduler(openTelemetry(host));
    await scheduler.initialize();
    await expect(scheduler.enqueue("email", {})).resolves.toHaveProperty("name", "email");
    await scheduler.dispose();
    await expect(host.readCounts()).resolves.toContainEqual({
      operation: "intake.enqueue",
      outcome: "success",
      value: 1,
    });
  });
});
