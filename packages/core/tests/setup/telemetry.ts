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
import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { Db } from "mongodb";

import { Monque } from "@/scheduler/monque.js";
import type {
  MonqueInstrumentation,
  MonqueOperation,
  MonqueOperationResult,
} from "@/scheduler/types.js";
import { createMockContext } from "@tests/factories";

interface RecordedOperation {
  readonly operation: MonqueOperation;
  readonly background: boolean;
  readonly parent: string | undefined;
  result?: MonqueOperationResult;
}

/** A scheduler on a mocked collection that reports its operations. */
export const makeScheduler = (instrumentation: MonqueInstrumentation) => {
  const { collection, mockCollection } = createMockContext();
  mockCollection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });

  const scheduler = new Monque(fromPartial<Db>({ collection: () => collection }), {
    skipIndexCreation: true,
    instrumentation,
  });

  return { scheduler, mockCollection };
};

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
