---
"@monque/management-effect": major
---

The handler and the routes keep the error type of your `context` Effect, instead of `unknown`. If your `context` can fail and you write the type arguments of `createManagementEffectHandler`, `createManagementEffectRoutes` or `ManagementEffectOptions` yourself, pass the error type as the third one.
