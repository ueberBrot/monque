# Upgrade to Core 1.22

Install `@monque/core@^1.22.0`. Keep your MongoDB driver if it matches
`^6.22.0` or `^7.8.0`. Core requires Node.js 22.12 or later.

## Scheduler options

Your current limits still work. To stop deprecation warnings, rename the options
in your scheduler configuration or in the Ts.ED `monque` settings.

| Deprecated option    | Use instead           | What it limits                                       |
| -------------------- | --------------------- | ---------------------------------------------------- |
| `defaultConcurrency` | `workerConcurrency`   | Jobs per worker unless the worker sets its own limit |
| `maxConcurrency`     | `instanceConcurrency` | Jobs across all workers in one scheduler instance    |

If you set both names, the new name takes precedence. Keep each worker’s
`concurrency` setting unchanged.

## Other Monque packages

Monque packages have independent version numbers. You can keep Ts.ED 1.19.x
and Management 0.12.x with Core 1.22.

If you upgrade to Management 0.13.x, use Management Express 0.9.x or Management
Effect 0.2.x. Both adapters also work with Management 0.12.x.

If you import `@monque/core/effect` or use Management Effect 0.2.x, install
Effect 4.2.1 or a later 4.2.x release. If you use Dashboard Effect with
Effect 4.2.x, upgrade `@monque/dashboard-effect` to 0.2.x.

## OpenTelemetry

If you use `@monque/core/opentelemetry`, choose the row for your SDK.
You can keep SDK 2 and your existing trace provider.

| OpenTelemetry SDK | `@effect/opentelemetry` | `@opentelemetry/api` | `@opentelemetry/resources` and `@opentelemetry/sdk-metrics` |
| ----------------- | ----------------------- | -------------------- | ----------------------------------------------------------- |
| 2                 | `~4.1.2`                | `1.9.0`              | `^2.0.0`                                                    |
| 3                 | `~4.2.1`                | `~1.10.0`            | `^3.0.0`                                                    |

For SDK 2, keep the bridge on 4.1.x. A range such as `^4.1.2` also allows
4.2.x, which requires SDK 3.

### Switch to SDK 3

On Node.js, use 22.19 or later for `@effect/opentelemetry` 4.2.1.
Install the packages in the SDK 3 row together.

If your application creates a trace provider, update its setup.

1. Replace `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace` 3.x.
2. Import `TracerProvider` and your span processors from the new package.
3. Replace `new BasicTracerProvider(...)` with `new TracerProvider(...)`.
4. Pass `{ exporter }` to `SimpleSpanProcessor` or `BatchSpanProcessor`.

If you use `@opentelemetry/context-async-hooks`, upgrade it to 3.x.
Run a job and check that your exporter receives the expected spans and metrics.
See the [OpenTelemetry example](https://ueberBrot.github.io/monque/integrations/opentelemetry/#promise-application-setup).
