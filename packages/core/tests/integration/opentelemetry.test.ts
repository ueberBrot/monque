import { context, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { Monque, MonqueError, NonRetryableError } from "@/index";
import { JobStatus } from "@/jobs";
import { openTelemetry } from "@/opentelemetry.js";
import { makeTelemetryHost } from "@test-utils/telemetry";
import {
  cleanupTestDb,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitForStatus,
} from "@test-utils/test-utils";

describe("OpenTelemetry", () => {
  let db: Db;
  const instances: Monque[] = [];

  beforeAll(async () => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    db = await getTestDb("opentelemetry");
  });

  afterAll(async () => {
    context.disable();
    await cleanupTestDb(db);
  });

  it("traces a failed job of one scheduler and keeps the providers of the application alive", async () => {
    const host = makeTelemetryHost();
    const { tracerProvider, spanExporter } = host;
    const instrumentation = openTelemetry(host);

    const [first, second] = ["first", "second"].map(
      (name) =>
        new Monque(db, {
          instrumentation,
          collectionName: uniqueCollectionName(name),
          pollInterval: 10,
        }),
    );

    if (!first || !second) {
      throw new Error("Expected two schedulers");
    }

    instances.push(first, second);
    await first.initialize();
    await second.initialize();
    first.register("work", async () => {
      await Promise.resolve();
      tracerProvider.getTracer("application").startSpan("downstream").end();
      throw new NonRetryableError("worker failed");
    });
    const { _id } = await first.enqueue("work", { secret: "excluded" });
    first.start();
    await waitForStatus(first, _id, JobStatus.FAILED);
    await first.dispose();
    await second.enqueue("other", {});

    await expect(host.readCounts()).resolves.toStrictEqual(
      expect.arrayContaining([
        { operation: "worker", outcome: "failure", value: 1 },
        { operation: "execution", outcome: "failure", value: 1 },
        { operation: "result.fail", outcome: "success", value: 1 },
        { operation: "intake.enqueue", outcome: "success", value: 2 },
      ]),
    );
    const spans = spanExporter.getFinishedSpans();
    const worker = spans.find(({ name }) => name === "monque.worker");
    const downstream = spans.find(({ name }) => name === "downstream");
    expect(downstream?.parentSpanContext?.spanId).toBe(worker?.spanContext().spanId);
    expect(worker?.status).toStrictEqual({ code: SpanStatusCode.ERROR, message: "worker failed" });
    expect(JSON.stringify(spans.map(({ attributes }) => attributes))).not.toContain("excluded");
    await stopMonqueInstances(instances);
    await host.shutdown();
  });

  it("runs listeners synchronously inside the operation that emits their event", async () => {
    const host = makeTelemetryHost();
    const failure = new MonqueError("listener failed");
    const order: string[] = [];

    const scheduler = new Monque(db, {
      collectionName: uniqueCollectionName("listeners"),
      instrumentation: openTelemetry(host),
      pollInterval: 10,
      maxAttempts: 1,
    });

    instances.push(scheduler);
    const completed: PromiseWithResolvers<void> = Promise.withResolvers();
    scheduler.on("job:start", () => {
      order.push(trace.getActiveSpan() ? "traced start" : "start");
      scheduler.pause();
      scheduler.resume();
      order.push("reentered");
      throw failure;
    });
    scheduler.on("scheduler:error", ({ error }) => {
      order.push(error === failure ? "reported" : "other error");
    });
    scheduler.on("job:complete", () => {
      completed.resolve();
    });
    scheduler.register("work", () => {
      order.push("worker");
    });
    await scheduler.initialize();
    await scheduler.enqueue("work", {});
    scheduler.start();
    await completed.promise;
    expect(order).toStrictEqual(["traced start", "reentered", "reported", "worker"]);
    await stopMonqueInstances(instances);
    await host.shutdown();
  });
});
