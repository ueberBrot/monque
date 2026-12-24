---
"@monque/management": major
---

A custom scheduler facade must implement `getJobSummariesWithCursor()`, and its `getQueueViewSummaries()` must apply the `name` filter. A `Monque` instance needs no change.
