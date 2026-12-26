import { openTelemetry } from "@monque/core/opentelemetry";
import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { PlatformTest } from "@tsed/platform-http/testing";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JobController, Job as MonqueJob } from "@/decorators";
import { MonqueService } from "@/services";

import { bootstrapMonque, resetMonque } from "./helpers/bootstrap.js";

const exporter = new InMemorySpanExporter();

const tracerProvider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});

const find = (name: string) => exporter.getFinishedSpans().find((span) => span.name === name);

@JobController("telemetry")
class TelemetryController {
  @MonqueJob("trace")
  async trace() {
    await Promise.resolve();
    tracerProvider.getTracer("application").startSpan("send mail").end();
  }
}

describe("OpenTelemetry", () => {
  afterEach(async () => {
    await resetMonque();
    context.disable();
    await tracerProvider.shutdown();
  });

  it("makes spans of a job method children of its worker span", async () => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    await bootstrapMonque({
      imports: [TelemetryController],
      monqueConfig: { instrumentation: openTelemetry({ tracerProvider }) },
    });
    await PlatformTest.get<MonqueService>(MonqueService).enqueue("telemetry.trace", {});

    await vi.waitUntil(() => find("monque.worker") !== undefined, 5000);
    expect(find("send mail")?.parentSpanContext?.spanId).toBe(
      find("monque.worker")?.spanContext().spanId,
    );
  });
});
