---
"@monque/core": patch
---

`getJobsWithCursor()` and `getJobSummariesWithCursor()` read on past stored jobs whose sort date is missing, null, or outside the range of a JavaScript `Date`. Before, the cursor of such a job threw an `InvalidCursorError`, and a descending listing left out jobs without a date.
