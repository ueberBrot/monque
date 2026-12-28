---
"@monque/core": major
---

`openTelemetry()` takes `{ tracerProvider, meterProvider }`, uses the global providers by default, and only needs `@opentelemetry/api`. Remove `@effect/opentelemetry`, the `metrics` option and `metricProducer`.

- Metrics go directly to your meter provider. Their scope is `@monque/core` for all schedulers.
- The `instrumentation` option is a plain hook without Effect types: `start(operation, { background })`. You can connect it to any tracing or metrics library.
- The scheduler starts its own traces when it dispatches and recovers jobs. Before, they joined the trace of the request that started the scheduler.
- A worker that rejects with an `AbortError` appears as `interrupted` instead of `failure`. The scheduler retries the job as before.
