import { context, metrics, ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import type { MeterProvider, Span, TracerProvider } from "@opentelemetry/api";

import { toError } from "@/shared";

import type {
  MonqueInstrumentation,
  MonqueOperation,
  MonqueOperationResult,
} from "./scheduler/types.js";

export interface OpenTelemetryOptions {
  /** @default the global tracer provider */
  tracerProvider?: TracerProvider;
  /** @default the global meter provider */
  meterProvider?: MeterProvider;
}

const SCOPE = "@monque/core";

/** Milliseconds. Workers can run for minutes, and SDK defaults end at 10 seconds. */
const DURATION_BUCKETS = [
  1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000, 60_000, 300_000, 900_000,
];

const makeInstruments = (provider: MeterProvider) => {
  const meter = provider.getMeter(SCOPE);

  return {
    operations: meter.createCounter("monque.operations", {
      description: "Finished scheduler operations",
      unit: "1",
    }),
    duration: meter.createHistogram("monque.operation.duration", {
      description: "Duration of scheduler operations",
      unit: "ms",
      advice: { explicitBucketBoundaries: DURATION_BUCKETS },
    }),
  };
};

const endSpan = (span: Span, { outcome, error }: MonqueOperationResult) => {
  try {
    span.setAttribute("outcome", outcome);

    if (error !== undefined) {
      const exception = toError(error);
      span.recordException(exception);

      if (outcome === "failure") {
        span.setStatus({ code: SpanStatusCode.ERROR, message: exception.message });
      }
    }
  } finally {
    span.end();
  }
};

/**
 * Report spans and metrics to OpenTelemetry. The application owns the providers: this registers
 * nothing globally and shuts nothing down.
 */
export const openTelemetry = ({
  tracerProvider = trace,
  meterProvider,
}: OpenTelemetryOptions = {}): MonqueInstrumentation => {
  const tracer = tracerProvider.getTracer(SCOPE);
  let instruments: ReturnType<typeof makeInstruments> | undefined;

  const measure = (operation: MonqueOperation, { outcome, durationMs }: MonqueOperationResult) => {
    // The application can register its global meter provider after it creates the scheduler.
    instruments ??= makeInstruments(meterProvider ?? metrics.getMeterProvider());
    const attributes = { operation, outcome };
    instruments.operations.add(1, attributes);
    instruments.duration.record(durationMs, attributes);
  };

  return {
    start: (operation, { background }) => {
      const parent = background ? ROOT_CONTEXT : context.active();
      const span = tracer.startSpan(`monque.${operation}`, {}, parent);

      return {
        run: (body) => context.with(trace.setSpan(parent, span), body),
        end: (result) => {
          try {
            endSpan(span, result);
          } finally {
            measure(operation, result);
          }
        },
      };
    },
  };
};
