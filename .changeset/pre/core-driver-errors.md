---
"@monque/core": patch
---

Unique keys, `enqueueMany()`, and `retryJobs()` now handle write conflicts on a connection from another installed copy of the `mongodb` package, for example that of Mongoose. Before, a conflict rejected the call.
