---
"@monque/dashboard-effect": patch
---

`createDashboardEffectLayer()` reads options that a class instance has as getters. Before, it ignored them without a warning. It now ignores an option that it does not know, as `createDashboardExpressRouter()` does. Before, it threw an error.
