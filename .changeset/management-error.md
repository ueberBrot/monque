---
"@monque/management": major
"@monque/management-express": major
"@monque/management-effect": major
---

Throw a `ManagementError` in `authorize` or a serializer to choose the status and the message for the client, for example `new ManagementError(401, "Sign in first")`. It replaces `ORPCError`, which the client now receives as `500`. With `@monque/management-effect`, use `Effect.fail(new ManagementError(401, "Sign in first"))`.
