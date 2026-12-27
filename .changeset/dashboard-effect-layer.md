---
"@monque/dashboard-effect": major
---

`dashboardEffectLayer` is now `createDashboardEffectLayer`. The options are the same.

- You need Effect 4.2.1 or a later 4.2 release. With `@effect/opentelemetry`, you also need OpenTelemetry SDK 3.
- If the server cannot read an asset, the request gets status `500`, and the error appears in the log. Before, it got `404`. A missing asset still gets `404`.
- Options can be getters of a class instance. The layer ignores options that it does not know. Before, it threw an error for them.
