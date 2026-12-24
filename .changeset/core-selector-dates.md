---
"@monque/core": major
"@monque/management": major
---

Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. An unknown filter key now throws an `InvalidJobQueryError` instead of matching every job.
