---
"@monque/core": patch
---

`cancelJobs()`, `retryJobs()` and `deleteJobs()` change only the jobs with the exact `name`, also in a collection with a collation that ignores case.
