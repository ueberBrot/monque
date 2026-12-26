---
"@monque/management-express": patch
---

`createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` or `serializePayload` method of a class was never called.
