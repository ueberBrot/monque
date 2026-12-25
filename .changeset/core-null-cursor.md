---
"@monque/core": minor
---

`getJobsWithCursor()` and `getJobSummariesWithCursor()` accept `null` as `cursor`, so you can pass on the `cursor` of any page. An empty page has `null`, and the next call then starts at the first page.
