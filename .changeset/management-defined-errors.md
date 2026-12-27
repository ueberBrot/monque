---
"@monque/management": minor
---

`isDefinedError()` and `safe()` of oRPC recognize an error of the API if `managementContract` declares its code. An error that is not a `ManagementError`, for example a database error, arrives as an `INTERNAL_SERVER_ERROR` that is not defined.

The contract no longer gives these errors a `data` type of `{ error: string }`, because the API itself never sent it. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.
