---
"@monque/core": major
"@monque/tsed": major
"@monque/management": major
---

Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. All methods with a filter now throw an `InvalidJobQueryError` for an unknown key or a filter that is not a plain object, and bulk actions also for a key without a value, instead of matching every job.
