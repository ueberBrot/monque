---
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
---

Throw a `ManagementError` in `authorize` or a serializer to choose the status and the message for the client, for example `new ManagementError(401, "Sign in first")`. The client now receives `500` for an `ORPCError`. In an Effect hook, use `Effect.fail(new ManagementError(401, "Sign in first"))`.

- If a hook or the scheduler fails, `@monque/management` and `@monque/management-express` write the error to the console. Before, the cause was lost. Use their new option `onError` for your own logger. `@monque/management-effect` logs the error with `Effect.logError`.
- The contract and the OpenAPI document list the errors of every route. `isDefinedError()` and `safe()` of oRPC recognize the errors of the contract. An error that is not a `ManagementError`, for example a database error, arrives as an `INTERNAL_SERVER_ERROR` that is not defined.
- The contract no longer gives errors a `data` type, because the API never sent this data. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.
