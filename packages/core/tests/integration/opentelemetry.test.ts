import { context, SpanStatusCode } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { NonRetryableError } from "@/index";
import { JobStatus } from "@/jobs";
import { openTelemetry } from "@/opentelemetry.js";
import { makeTelemetryHost } from "@test-utils/telemetry";
import { useSchedulers, waitForStatus } from "@test-utils/test-utils";

describe("OpenTelemetry", () => {
  const suite = useSchedulers("opentelemetry");

  beforeAll(() => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  });

  afterAll(() => {
    context.disable();
  });

  it("traces a failed job of one scheduler and keeps the providers of the application alive", async () => {
    const host = makeTelemetryHost();
    const { tracerProvider, spanExporter } = host;
    const instrumentation = openTelemetry(host);
    const { monque: first } = await suite.create({ instrumentation });
    const { monque: second } = await suite.create({ instrumentation });
    first.register("work", async () => {
      await Promise.resolve();
      tracerProvider.getTracer("application").startSpan("downstream").end();
      throw new NonRetryableError("worker failed");
    });
    const { _id } = await first.enqueue("work", { secret: "excluded" });
    await first.start();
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
    await host.shutdown();
  });
});
