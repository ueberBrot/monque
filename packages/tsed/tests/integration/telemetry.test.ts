import { openTelemetry } from "@monque/core/opentelemetry";
import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { PlatformTest } from "@tsed/platform-http/testing";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { JobController, Job as MonqueJob } from "@/decorators";
import { MonqueService } from "@/services";

import { waitFor } from "../test-utils.js";
import { bootstrapMonque, resetMonque } from "./helpers/bootstrap.js";

const exporter = new InMemorySpanExporter();

const tracerProvider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});

const find = (name: string) => exporter.getFinishedSpans().find((span) => span.name === name);

@JobController("telemetry")
class TelemetryController {
  @MonqueJob("trace")
  // oxlint-disable-next-line eslint/class-methods-use-this -- Decorated TsED handlers must remain prototype methods for discovery.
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

    await waitFor(() => find("monque.worker") !== undefined);
    expect(find("send mail")?.parentSpanContext?.spanId).toBe(
      find("monque.worker")?.spanContext().spanId,
    );
  });
});
