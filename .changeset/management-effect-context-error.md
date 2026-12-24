---
"@monque/management-effect": major
---

The handler and the routes keep the error type of your `context` Effect, instead of `unknown`. If you write the type arguments of `createManagementEffectHandler` or `createManagementEffectRoutes` yourself, pass the error type as the third one.
