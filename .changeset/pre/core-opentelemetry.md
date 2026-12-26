---
"@monque/core": major
---

`openTelemetry()` takes `{ tracerProvider, meterProvider }`, uses the global providers by default, and only needs `@opentelemetry/api`. Remove `@effect/opentelemetry`, the `metrics` option and `metricProducer`: metrics now reach your meter provider directly, under the scope `@monque/core` for all schedulers.
