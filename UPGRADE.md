# Upgrade to Core 2

## 1. Rename scheduler options in `@monque/core`

Search for both old names in application code, tests and configuration files.
Include the `monque` configuration in Ts.ED applications.

| Core 1 option        | Core 2 option         | What it limits                                                     |
| -------------------- | --------------------- | ------------------------------------------------------------------ |
| `defaultConcurrency` | `workerConcurrency`   | Jobs that each worker can run at once unless it sets its own limit |
| `maxConcurrency`     | `instanceConcurrency` | Jobs that all workers in one scheduler instance can run at once    |

Keep each value when you rename the option. If both names have a value, keep
the value under the new name. Leave each worker's `concurrency` setting unchanged.

Remove the old keys even if their values are `undefined`. Core 2 rejects either
key when you create a scheduler.

## 2. Update the packages your application uses

For each application, select only the packages it uses. Install them together
after you review the optional OpenTelemetry changes in step 3.

| Package                      | Target version | What to do                                                                          |
| ---------------------------- | -------------- | ----------------------------------------------------------------------------------- |
| `@monque/core`               | 2.0.0          | Keep your MongoDB driver if it satisfies `^6.22.0` or `^7.8.0`.                     |
| `@monque/tsed`               | 1.20.0         | Use the new scheduler options from step 1.                                          |
| `@monque/management`         | 0.13.0         | Management 0.12.x requires Core 1.                                                  |
| `@monque/management-express` | 0.9.0          | Use Management 0.13.x with Core 2.                                                  |
| `@monque/management-effect`  | 0.2.0          | Use Management 0.13.x and the Effect version below.                                 |
| `@monque/dashboard-effect`   | 0.2.0          | Upgrade if the host moves to Effect 4.2.x. This adapter also supports Effect 4.1.4. |

If you use `@monque/core/effect` or `@monque/management-effect`, use Effect 4.2.1
or a later 4.2.x release. Use the matching version of `@effect/platform-node`
or `@effect/platform-bun` if your host uses one. `@effect/platform-node` 4.2.1
requires Node.js 22.19.0 or later.

You can keep your current `@monque/dashboard` and `@monque/dashboard-express`
versions when you upgrade Core. For the updated Dashboard bundle, use
`@monque/dashboard` 0.9.x with `@monque/dashboard-express` 0.6.x or
`@monque/dashboard-effect` 0.2.x.

## 3. Migrate `@monque/core/opentelemetry` if you use it

If you do not use this integration, skip to [Test the upgrade](#4-test-the-upgrade).

Core 2 drops support for OpenTelemetry SDK 2. On Node.js, upgrade to 22.19.0
or later before installing `@effect/opentelemetry` 4.2.1. Include these packages
in the upgrade.

| Package                                                  | Compatible version             |
| -------------------------------------------------------- | ------------------------------ |
| `@effect/opentelemetry`                                  | 4.2.1 or a later 4.2.x release |
| `@opentelemetry/api`                                     | 1.10.x                         |
| `@opentelemetry/resources`, `@opentelemetry/sdk-metrics` | 3.x                            |

If your application creates a trace provider, update its setup.

1. Replace `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace` 3.x.
2. Import `TracerProvider` and the span processors from the new package.
3. Replace `new BasicTracerProvider(...)` with `new TracerProvider(...)`.
4. Pass `{ exporter }` instead of `exporter` to `SimpleSpanProcessor` or `BatchSpanProcessor`.

If you use `@opentelemetry/context-async-hooks`, upgrade it to 3.x.
See the [OpenTelemetry setup example](https://ueberBrot.github.io/monque/integrations/opentelemetry/#promise-application-setup).

## 4. Test the upgrade

1. Install the selected versions together. Resolve any peer dependency conflicts and save the updated lockfile.
2. Run the application's type checks and tests. Fix any failures before you deploy.
3. Start a scheduler with the configuration that you plan to deploy. Run a test job to completion.
4. If you set concurrency limits, queue enough jobs to reach each limit. Confirm that the running job counts stay within both limits.
5. If you use tracing or metrics, confirm that your exporter receives the expected spans or measurements.
