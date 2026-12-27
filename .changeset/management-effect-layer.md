---
"@monque/management-effect": major
---

`createManagementEffectLayer` replaces `createManagementEffectRoutes`. The `prefix` option is now `basePath`. An old `prefix` is ignored, and the API is then at the root, where a rule for the old path does not protect it.

- Install `effect` 4.2.1 or a later 4.2 release in your application. It is now a peer dependency, so the package uses the same copy as your application. With `@effect/opentelemetry`, you also need OpenTelemetry SDK 3.
- The hooks can use the services of the request, so the `context` option is gone. Get the user from the service that your middleware provides.
- The Effects of your own scheduler object cannot use services of the request. Provide its services when you create it.
- Import `ManagementEffects` and `ManagementEffectOptions` from this package instead of `@monque/management`.
- `ManagementEffectOptions`, `createManagementEffectHandler` and `createManagementEffectLayer` have one type parameter, the services of the hooks.
- A `POST` request to the OpenAPI document gets `404` instead of `405`.
