import { AsyncLocalStorage } from "node:async_hooks";
import {
  AggregationTemporality,
  DataPointType,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";

import type {
  MonqueInstrumentation,
  MonqueOperation,
  MonqueOperationResult,
} from "@/scheduler/types.js";

interface RecordedOperation {
  readonly operation: MonqueOperation;
  readonly background: boolean;
  readonly parent: string | undefined;
  result?: MonqueOperationResult;
}

/** Record every operation, and the operation or caller that surrounds it. */
export const recordOperations = () => {
  const operations: RecordedOperation[] = [];
  const surrounding = new AsyncLocalStorage<string>();

  const instrumentation: MonqueInstrumentation = {
    start: (operation, { background }) => {
      const recorded: RecordedOperation = {
        operation,
        background,
        parent: surrounding.getStore(),
      };

      operations.push(recorded);

      return {
        run: (body) => {
          surrounding.run(operation, body);
        },
        end: (result) => {
          recorded.result = result;
        },
      };
    },
  };

  return {
    operations,
    instrumentation,
    surrounding,
    find: (operation: MonqueOperation) => operations.find((item) => item.operation === operation),
  };
};

/** Providers of a host application that keep what they export. */
export const makeTelemetryHost = () => {
  const spanExporter = new InMemorySpanExporter();
  const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);

  const tracerProvider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
  });

  const meterProvider = new MeterProvider({
    readers: [
      new PeriodicExportingMetricReader({ exporter: metricExporter, exportIntervalMillis: 60_000 }),
    ],
  });

  const readMetrics = async () => {
    metricExporter.reset();
    await meterProvider.forceFlush();

    return metricExporter
      .getMetrics()
      .flatMap((resource) => resource.scopeMetrics)
      .flatMap((scope) => scope.metrics);
  };

  return {
    tracerProvider,
    meterProvider,
    spanExporter,
    metricExporter,
    /** Finished operations by `operation` and `outcome`. */
    readCounts: async () => {
      const metrics = await readMetrics();

      const points =
        metrics.find(({ descriptor }) => descriptor.name === "monque.operations")?.dataPoints ?? [];

      return points.map(({ attributes, value }) => ({ ...attributes, value }));
    },
    readDurations: async () => {
      const metrics = await readMetrics();

      const metric = metrics.find(
        ({ descriptor }) => descriptor.name === "monque.operation.duration",
      );

      return metric?.dataPointType === DataPointType.HISTOGRAM
        ? metric.dataPoints.map(({ attributes, value }) => ({
            ...attributes,
            unit: metric.descriptor.unit,
            count: value.count,
            sum: value.sum,
          }))
        : [];
    },
    shutdown: async () => {
      await meterProvider.shutdown();
      await tracerProvider.shutdown();
    },
  };
};
