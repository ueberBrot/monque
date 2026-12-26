---
"@monque/management": patch
"@monque/management-express": patch
"@monque/management-effect": patch
---

`createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` method of a class was never called, and in all adapters a serializer that is a method lost its `this`. The same applied to a `serverUrl` method of `openApi`.
