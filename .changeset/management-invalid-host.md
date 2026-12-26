---
"@monque/management-express": patch
"@monque/management-effect": patch
---

A request with an invalid `Host` header, for example `a b`, gets `400`. Before, the Express router passed an error to your error handler, and the Effect handler failed with a `ManagementTransportError`.
