---
"@monque/core": patch
---

Retrying a job whose unique key is in use by another pending or processing job now fails with a `JobStateError`. `retryJobs()` retries all other jobs and reports such jobs in `errors`.
