---
"@monque/core": patch
---

`cancelJobs()`, `retryJobs()`, `deleteJobs()` and `listJobs()` select only the jobs with the exact `name`, also in a collection with a collation that ignores case.
