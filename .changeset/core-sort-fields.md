---
"@monque/core": patch
---

`getJobsWithCursor()` and `getJobSummariesWithCursor()` throw an `InvalidJobQueryError` for an unknown sort field or direction. Before, an application that passed a sort from a request could reveal the order of payload values.
