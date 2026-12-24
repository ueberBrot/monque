import { AsyncLocalStorage } from "node:async_hooks";
import type { MonqueInstrumentation, MonqueOperation, MonqueOperationResult } from "@monque/core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Metric from "effect/Metric";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";

const operations = Metric.counter("monque.operations", {
  description: "Finished scheduler operations",
  incremental: true,
});

const operationDuration = Metric.timer("monque.operation.duration", {
  description: "Duration of scheduler operations",
});

const toExit = ({ outcome, error }: MonqueOperationResult) => {
  if (outcome === "success") {
    return Exit.void;
  }

  return outcome === "interrupted" ? Exit.interrupt() : Exit.fail(error);
};

/** Report to the `Tracer` and the metric registry of the fiber that makes the scheduler. */
export const makeTelemetry = (context: Context.Context<never>) => {
  // The span around the making of the scheduler ends long before its operations.
  const services = Context.omit(Tracer.ParentSpan)(context);
  // Core runs promises between a caller, its operations and a worker. This carries the span there.
  const spans = new AsyncLocalStorage<Tracer.AnySpan | undefined>();
  const clock = Context.get(services, Clock.Clock);

  const within = (span: Tracer.AnySpan | undefined) =>
    span ? Context.add(services, Tracer.ParentSpan, span) : services;

  const endSpan = (span: Tracer.Span, result: MonqueOperationResult) => {
    span.attribute("outcome", result.outcome);
    const timed = Context.get(services, References.TracerTimingEnabled);
    span.end(timed ? clock.currentTimeNanosUnsafe() : 0n, toExit(result));
  };

  const measure = (operation: MonqueOperation, { outcome, durationMs }: MonqueOperationResult) => {
    const attributes = Context.get(services, Metric.CurrentMetricAttributes);

    const series = Context.add(services, Metric.CurrentMetricAttributes, {
      ...attributes,
      operation,
      outcome,
    });

    operations.updateUnsafe(1, series);
    operationDuration.updateUnsafe(Duration.millis(durationMs), series);
  };

  const instrumentation: MonqueInstrumentation = {
    start: (operation, { background }) => {
      const parent = background ? undefined : spans.getStore();

      const span = Effect.runSyncWith(within(parent))(
        Effect.makeSpan(`monque.${operation}`, { root: background }),
      );

      return {
        // A tracer that bridges to OpenTelemetry activates the span for the code that a fiber runs.
        run: (body) => spans.run(span, () => Effect.runSyncWith(within(span))(Effect.sync(body))),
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

  return {
    instrumentation,
    /** Run a scheduler call as a child of the span in `caller`. */
    runCall: <A>(caller: Context.Context<never>, operation: () => A): A =>
      spans.run(Context.getOrUndefined(caller, Tracer.ParentSpan), operation),
    /** The span of the operation that runs this code. */
    currentSpan: () => spans.getStore(),
  };
};
