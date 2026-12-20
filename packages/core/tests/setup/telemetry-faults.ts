import type { Tracer, TracerProvider as ApiTracerProvider } from "@opentelemetry/api";
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace";
import { fromPartial } from "@total-typescript/shoehorn";
import { vi } from "vite-plus/test";

import { openTelemetry } from "@/opentelemetry.js";
import type { MonqueOptions } from "@/scheduler/types.js";

export const makeTestTracer = () => {
  const exporter = new InMemorySpanExporter();

  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });

  return { exporter, provider };
};

type TelemetryFault = "absent" | "observer" | "exporter";

export const telemetryFaults: readonly TelemetryFault[] = ["absent", "observer", "exporter"];

export const failureInstrumentation = (fault: TelemetryFault) => {
  const { exporter, provider } = makeTestTracer();
  const exporting = vi.spyOn(exporter, "export");

  if (fault === "exporter") {
    exporting.mockImplementation(() => {
      throw new Error("export unavailable");
    });
  }

  const observing = vi.fn<Tracer["startSpan"]>(() => {
    throw new Error("observer unavailable");
  });

  const observer = fromPartial<ApiTracerProvider>({
    getTracer: () => fromPartial<Tracer>({ startSpan: observing }),
  });

  const options: MonqueOptions = {};

  if (fault !== "absent") {
    options.instrumentation = openTelemetry(fault === "observer" ? observer : provider);
  }

  const reporting = fault === "observer" ? observing : exporting;

  return {
    provider,
    options,
    reportingCalls: () => reporting.mock.calls.length,
  };
};
