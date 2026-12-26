---
"@monque/management": minor
---

`isDefinedError()` and `safe()` of oRPC recognize the errors that `managementContract` declares. The contract no longer gives these errors a `data` type of `{ error: string }`, because the API never sent it. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.
