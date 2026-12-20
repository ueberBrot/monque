import { strict as assert } from "node:assert";
import { Monque } from "@monque/core";
import { openTelemetry } from "@monque/core/opentelemetry";
import { trace } from "@opentelemetry/api";
import { resourceFromAttributes } from "@opentelemetry/resources";
import type { MetricProducer } from "@opentelemetry/sdk-metrics";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONQUE_VERIFY_URI ?? "", { directConnection: true });

const instrumentation = openTelemetry(trace.getTracerProvider(), {
  metrics: { resource: resourceFromAttributes({}) },
});

const producer: MetricProducer = instrumentation.metricProducer;
const scheduler = new Monque(client.db("telemetry"), { instrumentation });

try {
  await scheduler.initialize();
  await scheduler.enqueue("email", {});
  const result = await producer.collect();
  assert.deepEqual(result.errors, []);
  const metrics = result.resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
  assert.ok(metrics.some((metric) => metric.descriptor.name === "monque.operations"));
} finally {
  await scheduler.dispose();
  await client.close();
}
