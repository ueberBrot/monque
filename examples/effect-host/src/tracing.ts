// @effect-diagnostics unstableApiUsage:off
import * as NodeSdk from "@effect/opentelemetry/NodeSdk";
import { ConsoleSpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const released = Layer.effectDiscard(Effect.addFinalizer(() => Effect.log("Released telemetry")));

/** Exports the spans of the whole host. Monque uses the same tracer. */
export const tracing = NodeSdk.layer(() => ({
  resource: { serviceName: "monque-effect-host" },
  spanProcessor: new SimpleSpanProcessor({ exporter: new ConsoleSpanExporter() }),
})).pipe(Layer.provide(released));
