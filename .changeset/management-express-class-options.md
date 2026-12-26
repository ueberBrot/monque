---
"@monque/management-express": patch
---

`createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` method of a class was never called and every request was allowed.
