---
"@monque/core": major
"@monque/management": major
---

`paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` are now required in `QueueViewWorkerSummary` and in the queue views of the Management API. A `Monque` instance always returns them. If you pass your own scheduler object to the Management API, return all five fields for each worker. Otherwise the request for the queue views fails with status 500.
