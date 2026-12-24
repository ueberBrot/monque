---
"@monque/management": major
"@monque/management-effect": major
---

`@monque/management` no longer exports the functions that start with `createNative` or the Effect option types. Use `createManagementEffectHandler` or `createManagementEffectRoutes`, and import `ManagementEffects` and `ManagementEffectOptions` from `@monque/management-effect`.
