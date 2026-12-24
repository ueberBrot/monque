import { strict as assert } from "node:assert";
import { Monque } from "@monque/core";
import { openTelemetry } from "@monque/core/opentelemetry";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONQUE_VERIFY_URI ?? "", { directConnection: true });
const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);

const meterProvider = new MeterProvider({
  readers: [new PeriodicExportingMetricReader({ exporter })],
});

const scheduler = new Monque(client.db("telemetry"), {
  instrumentation: openTelemetry({ meterProvider }),
});

try {
  await scheduler.initialize();
  await scheduler.enqueue("email", {});
  await meterProvider.forceFlush();

  const names = exporter
    .getMetrics()
    .flatMap((resource) => resource.scopeMetrics)
    .flatMap((scope) => scope.metrics)
    .map(({ descriptor }) => descriptor.name);

  assert.ok(names.includes("monque.operations"));
} finally {
  await scheduler.dispose();
  await client.close();
  await meterProvider.shutdown();
}
