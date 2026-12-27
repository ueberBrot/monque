---
"@monque/management-effect": major
---

The `context` option is gone, because the hooks can use the services of the request. Get the user from the service that your middleware provides. `ManagementEffectOptions`, `createManagementEffectHandler` and `createManagementEffectLayer` have one type parameter, the services of the hooks. A `POST` request to the OpenAPI document gets `404` instead of `405`.
