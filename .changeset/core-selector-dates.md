---
"@monque/core": major
"@monque/tsed": major
"@monque/management": major
---

Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. A bulk action with an unknown key or a key without a value now throws an `InvalidJobQueryError` instead of matching every job.
