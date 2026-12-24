---
"@monque/core": minor
---

Telemetry reports a worker that rejects with an `AbortError` as `interrupted` instead of `failure`. The job is retried as before.
